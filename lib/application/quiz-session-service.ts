import { randomUUID } from "node:crypto";
import { createAIAdapter } from "@/lib/ai/factory";
import { coursePoints, makePlan, planTasks } from "@/lib/domain/assessment";
import { SheetError, updateSheet, type Sheet, type Action } from "@/lib/domain/quiz-session";
import type { Course } from "@/lib/domain/schemas";
import { generateQuestions, QUESTION_VERSION } from "@/lib/generation/question-batch";
import { buildMaterialContext } from "@/lib/materials/context";
import { getCourseRepository } from "@/lib/repository";
import { readSheets, createSheet, commitSheet } from "@/lib/repository/quiz-sessions";

/** 末测使用教师发布的快照，独立练习只登记待生成任务。 */
export function startSheet(course: Course, input: Extract<Action, { kind: "start" }>): Sheet {
  if (course.status !== "ready") throw new SheetError("请先完成课程制作");
  const scene = course.scenes.at(-1);
  const final = input.mode === "final";
  if (final && (course.schemaVersion !== 6 || scene?.type !== "quiz"))
    throw new SheetError("本课没有新版末测");
  const questions = final && scene?.type === "quiz" ? scene.content.questions : [];
  const points = coursePoints(course.outlines).filter(
    (p) => !input.points.length || input.points.includes(p.id),
  );
  if (!final && input.points.length && (points.length !== input.points.length || points.length > input.count))
    throw new SheetError("请重新选择本课知识点，数量不能超过题数");
  if (!final && !points.length) throw new SheetError("请选择本课知识点");
  return {
    id: randomUUID(),
    courseId: course.id,
    revision: course.revision,
    version: 0,
    updatedAt: Date.now(),
    mode: input.mode,
    sceneId: final ? scene?.id : undefined,
    questions,
    single: input.single,
    tasks: final ? questions.map((q) => q.task!) : planTasks(makePlan(points, input.count)),
    answers: {},
    index: 0,
    finished: false,
    hints: [],
    results: {},
    marked: [],
  };
}

/** 按教学页匹配材料，练习与单题换题共用生成预算。 */
export async function generateSubset(
  course: Course,
  tasks: Sheet["tasks"],
  avoid: string[],
  single: boolean,
  signal: AbortSignal,
  practice = true,
) {
  const started = Date.now();
  const { adapter, sceneTimeoutMs } = createAIAdapter();
  const ids = new Set(tasks.map((t) => t.point.outlineId));
  const blocks = new Set(course.outlines.filter((o) => ids.has(o.id)).flatMap((o) => o.sourceBlockIds ?? []));
  const materials = buildMaterialContext(await getCourseRepository().listMaterials(course.id))
    .filter((b) => blocks.has(b.id))
    .slice(0, 10);
  const requestId = randomUUID();
  const stop = AbortSignal.any([signal, AbortSignal.timeout(sceneTimeoutMs)]);
  let calls = 0,
    tokens = 0,
    repairs = 0,
    model = "",
    completeUsage = true;
  const questions = await generateQuestions(
    course,
    tasks,
    async (systemPrompt, userPrompt, repair) => {
      calls++;
      const result = await adapter.generateText({
        stage: repair ? "repair" : "scene",
        systemPrompt,
        userPrompt,
        requestId,
        signal: stop,
        maxOutputTokens: 6000,
        outputFormat: "json",
        disableThinking: true,
      });
      model = result.model;
      if (repair) repairs++;
      if (result.usage?.inputTokens == null || result.usage.outputTokens == null) completeUsage = false;
      tokens += (result.usage?.inputTokens ?? 0) + (result.usage?.outputTokens ?? 0);
      return result;
    },
    { practice, avoid, single, materials },
  );
  return { questions, usage: { calls, tokens: completeUsage ? tokens : null, ms: Date.now() - started, model, repairs, promptVersion: QUESTION_VERSION } };
}

/** 单次只生成一批，失败时保留已完成批次，长请求不持有数据库事务。 */
async function generateNext(owner: string, s: Sheet, signal: AbortSignal) {
  if (s.mode !== "practice" || s.tasks.length === s.questions.length) return s;
  if ((s.generatingUntil ?? 0) > Date.now()) throw new SheetError("题目仍在生成，请稍后刷新");
  const repo = getCourseRepository();
  const course = await repo.get(s.courseId);
  if (!course || course.revision !== s.revision) throw new SheetError("课程版本已变化，请重新创建练习");
  const locked = await commitSheet(owner, {
    ...s,
    generatingUntil: Date.now() + createAIAdapter().sceneTimeoutMs + 5000,
  });
  if (!locked) throw new SheetError("生成进度已更新，请刷新");
  try {
    const offset = s.questions.length;
    const size = s.tasks.length <= 5 ? 5 : Math.ceil(s.tasks.length / 2);
    // 只用同一学习者近期题干去重，不向模型发送其答案。
    const recent = (await readSheets(owner, s.courseId))
      .filter((row) => row.mode === "practice" && row.id !== s.id)
      .flatMap((row) => row.questions)
      .slice(0, 20);
    const avoid = [
      ...recent,
      ...course.scenes.flatMap((scene) => (scene.type === "quiz" ? scene.content.questions : [])),
      ...s.questions,
    ].map((q) => q.prompt);
    const { questions, usage } = await generateSubset(
      course,
      s.tasks.slice(offset, offset + size),
      avoid,
      s.single,
      signal,
    );
    if ((await repo.get(s.courseId))?.revision !== s.revision)
      throw new SheetError("课程已修改，请重新创建练习");
    const saved = await commitSheet(owner, {
      ...locked,
      generatingUntil: undefined,
      questions: [...s.questions, ...questions],
      usage: {
        ...usage,
        repairs: (s.usage?.repairs ?? 0) + usage.repairs,
        calls: (s.usage?.calls ?? 0) + usage.calls,
        tokens: s.usage?.tokens === null || usage.tokens === null ? null : (s.usage?.tokens ?? 0) + usage.tokens,
        ms: (s.usage?.ms ?? 0) + usage.ms,
      },
    });
    if (!saved) throw new SheetError("进度已变化，请刷新");
    return saved;
  } catch (e) {
    await commitSheet(owner, { ...locked, generatingUntil: undefined });
    throw e instanceof SheetError ? e : new SheetError("本批生成或复核失败，已保留之前的题目，请继续补题");
  }
}

/** 读取浏览器归属后再处理动作，迟到的提交不会重复判分。 */
export async function runAction(owner: string, courseId: string, input: Action, signal: AbortSignal) {
  if (input.kind === "start") {
    const course = await getCourseRepository().get(courseId);
    if (!course) throw new SheetError("课程不存在");
    return createSheet(owner, input.requestId, startSheet(course, input));
  }
  const [sheet] = await readSheets(owner, courseId, input.id);
  if (!sheet) throw new SheetError("没有找到这份答卷");
  if (sheet.version !== input.version) {
    if (sheet.finished || input.kind === "generate") return sheet;
    throw new SheetError("答卷已在其他页面更新，请刷新后继续");
  }
  if (input.kind === "generate") return generateNext(owner, sheet, signal);
  const added = updateSheet(sheet, input);
  const saved = await commitSheet(owner, sheet, added);
  if (!saved) throw new SheetError("答卷已更新，请刷新确认");
  return saved;
}
