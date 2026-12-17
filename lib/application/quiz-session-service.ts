import { randomUUID } from "node:crypto";
import { AIAdapterError, type AIAdapter } from "@/lib/ai/contracts";
import { createAIAdapter } from "@/lib/ai/factory";
import {
  allocatePracticeTasks,
  findQuizOutline,
  findQuizScene,
  getCourseAssessmentPlan,
  nextTaskAction,
  pickSubstitutePoint,
  type AssessmentPlan,
  type PracticeScope,
  type QuestionTask,
} from "@/lib/domain/assessment";
import { SheetError, updateSheet, type Action, type Question, type Sheet, type SheetUsage } from "@/lib/domain/quiz-session";
import type { Course } from "@/lib/domain/schemas";
import { generateQuestionBatch, QUESTION_VERSION, type QuestionBatchResult } from "@/lib/generation/question-batch";
import { logUpstreamFailure, logUpstreamSuccess, retryDelayMs, waitForRetry } from "@/lib/generation/retry-policy";
import { collectQuizMaterialContext } from "@/lib/materials/context";
import { writeServerEvent } from "@/lib/observability/server-log";
import { getCourseRepository, getQuizSessionRepository } from "@/lib/repository";

const MAX_UPSTREAM_ATTEMPTS = 4;
const MAX_PRACTICE_RETRIES = 2;

function buildAdjustedNote(requested: number, actual: number): string {
  return `原计划 ${requested} 题，因部分题目多次复核未通过，已自动调整为 ${actual} 题（均为已通过复核的题目）。`;
}

function rotateFailedTask(
  plan: AssessmentPlan | undefined,
  scope: PracticeScope,
  task: QuestionTask,
  excludePointIds: Set<string>,
  allowPointSwap: boolean,
): QuestionTask {
  if (allowPointSwap && plan) {
    const sub = pickSubstitutePoint(plan, scope, task, excludePointIds);
    if (sub) {
      excludePointIds.add(sub.point.id);
      return {
        ...task,
        kc: sub.kc,
        point: sub.point,
        action: nextTaskAction(task.action),
      };
    }
  }
  return {
    ...task,
    action: nextTaskAction(task.action),
  };
}

class SubsetGenerationError extends Error {
  constructor(
    readonly cause: unknown,
    readonly usage: SheetUsage,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}

function mergeUsage(prev: SheetUsage | undefined, next: SheetUsage): SheetUsage {
  const sumNullable = (a?: number | null, b?: number | null) =>
    a === null || b === null ? null : (a ?? 0) + (b ?? 0);
  return {
    ...next,
    model: next.model || prev?.model || "",
    calls: (prev?.calls ?? 0) + next.calls,
    repairs: (prev?.repairs ?? 0) + next.repairs,
    ms: (prev?.ms ?? 0) + next.ms,
    inputTokens: sumNullable(prev?.inputTokens, next.inputTokens),
    outputTokens: sumNullable(prev?.outputTokens, next.outputTokens),
    tokens: sumNullable(prev?.tokens, next.tokens),
  };
}

function sameStringSet(a: readonly string[] = [], b: readonly string[] = []) {
  const setA = new Set(a);
  const setB = new Set(b);
  return setA.size === setB.size && [...setA].every((id) => setB.has(id));
}

function sameNumberSet(a: readonly number[] = [], b: readonly number[] = []) {
  const setA = new Set(a);
  const setB = new Set(b);
  return setA.size === setB.size && [...setA].every((n) => setB.has(n));
}

/** 仅当线上最新版本已明确包含本次提交或提示解锁的结果时，才按幂等重放返回。 */
function isAlreadyApplied(sheet: Sheet, input: Extract<Action, { kind: "save" | "hint" }>): boolean {
  if (input.kind === "hint") {
    const current = sheet.questions[sheet.index];
    return !sheet.finished && sheet.mode === "practice" && Boolean(current && sheet.hints.includes(current.id));
  }
  if (sheet.mode === "practice") {
    const q = sheet.questions[input.index];
    if (!q) return false;
    const answersMatch = sameStringSet(sheet.answers[q.id], input.answers[q.id]);
    return input.submit
      ? Object.hasOwn(sheet.results, q.id) && answersMatch
      : !Object.hasOwn(sheet.results, q.id) && answersMatch;
  }
  const allAnswersMatch = sheet.questions.every((q) => sameStringSet(sheet.answers[q.id], input.answers[q.id]));
  if (input.submit) return sheet.finished && allAnswersMatch;
  return !sheet.finished && sheet.index === input.index && sameNumberSet(sheet.marked, input.marked) && allAnswersMatch;
}

/** 末测使用教师发布的快照，独立练习按知识点或考点范围登记待生成任务。 */
export function startSheet(course: Course, input: Extract<Action, { kind: "start" }>): Sheet {
  if (course.status !== "ready") throw new SheetError("请先完成课程制作");
  const plan = getCourseAssessmentPlan(course);
  if (!plan) throw new SheetError("本课缺少知识点与命题清单");
  const scene = findQuizScene(course);
  const final = input.mode === "final";
  if (final && !scene) throw new SheetError("本课没有可用的课程末测");

  const scope = final ? ({ kind: "all" } as const) : input.scope;
  const kcSnapshot = plan.kcs.map(({ id, name, status }) => ({ id, name, status }));
  const questions = final && scene ? scene.content.questions : [];
  let tasks: QuestionTask[];
  if (final) {
    tasks = questions.map((q) => q.task);
  } else {
    try {
      tasks = allocatePracticeTasks(plan, scope, input.count);
    } catch (error) {
      throw new SheetError(error instanceof Error ? error.message : "请重新选择练习范围");
    }
  }
  const now = Date.now();
  return {
    id: randomUUID(),
    courseId: course.id,
    revision: course.revision,
    version: 0,
    createdAt: now,
    updatedAt: now,
    mode: input.mode,
    scope,
    kcSnapshot,
    mapVersion: plan.mapVersion,
    sceneId: final ? scene?.id : undefined,
    questions,
    single: input.single,
    tasks,
    answers: {},
    index: 0,
    finished: false,
    hints: [],
    results: {},
    marked: [],
  };
}

/** 按教学页汇总材料，练习与单题换题共用生成预算、上游重试及用量统计，支持返回部分通过结果。 */
export async function generateSubsetBatch(
  course: Course,
  tasks: QuestionTask[],
  avoid: string[],
  single: boolean,
  signal: AbortSignal,
  practice = true,
  options?: {
    currentPrompts?: string[];
    maxPasses?: number;
    allowPriorRepeatFallback?: boolean;
    adapter?: AIAdapter;
    sceneTimeoutMs?: number;
  },
): Promise<QuestionBatchResult & { usage: SheetUsage }> {
  const started = Date.now();
  const { adapter, sceneTimeoutMs } = options?.adapter
    ? { adapter: options.adapter, sceneTimeoutMs: options.sceneTimeoutMs ?? 120_000 }
    : createAIAdapter();
  const quizOutline = findQuizOutline(course.outlines);
  const materials = quizOutline
    ? collectQuizMaterialContext(await getCourseRepository().listMaterials(course.id), course, quizOutline, tasks)
    : [];
  const requestId = randomUUID();
  const stop = AbortSignal.any([signal, AbortSignal.timeout(sceneTimeoutMs)]);
  let calls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let repairs = 0;
  let model = "";
  let completeUsage = true;

  const buildUsage = (): SheetUsage => ({
    calls,
    inputTokens: completeUsage ? inputTokens : null,
    outputTokens: completeUsage ? outputTokens : null,
    tokens: completeUsage ? inputTokens + outputTokens : null,
    ms: Date.now() - started,
    model,
    repairs,
    promptVersion: QUESTION_VERSION,
  });

  try {
    const batch = await generateQuestionBatch(
      course,
      tasks,
      async (systemPrompt, userPrompt, repair) => {
        if (repair) repairs++;
        const stage = repair ? "repair" : "scene";
        for (let attempt = 1; ; attempt++) {
          calls++;
          try {
            const result = await adapter.generateText({
              stage,
              systemPrompt,
              userPrompt,
              requestId,
              signal: stop,
              maxOutputTokens: 6000,
              outputFormat: "json",
              disableThinking: true,
            });
            logUpstreamSuccess(result, { requestId, stage, upstreamAttempt: attempt });
            model = result.model;
            const inTok = result.usage?.inputTokens;
            const outTok = result.usage?.outputTokens;
            if (inTok == null || outTok == null) completeUsage = false;
            inputTokens += inTok ?? 0;
            outputTokens += outTok ?? 0;
            return result;
          } catch (error) {
            if (error instanceof AIAdapterError) {
              const willRetry = error.automaticRetryable && attempt < MAX_UPSTREAM_ATTEMPTS && !stop.aborted;
              const delay = willRetry ? retryDelayMs(requestId, attempt - 1) : undefined;
              logUpstreamFailure(error, {
                requestId,
                stage,
                upstreamAttempt: attempt,
                willRetry,
                retryDelayMs: delay,
              });
              if (willRetry && delay !== undefined) {
                await waitForRetry(delay, stop);
                continue;
              }
            }
            throw error;
          }
        }
      },
      {
        practice,
        avoid,
        single,
        materials,
        currentPrompts: options?.currentPrompts,
        maxPasses: options?.maxPasses ?? 3,
        allowPriorRepeatFallback: options?.allowPriorRepeatFallback ?? false,
        requestId,
      },
    );
    return { ...batch, usage: buildUsage() };
  } catch (error) {
    throw new SubsetGenerationError(error, buildUsage());
  }
}

/** 单题换题或要求全额通过时调用，失败抛出含局部用量的异常。 */
export async function generateSubset(
  course: Course,
  tasks: QuestionTask[],
  avoid: string[],
  single: boolean,
  signal: AbortSignal,
  practice = true,
) {
  const batch = await generateSubsetBatch(course, tasks, avoid, single, signal, practice, {
    maxPasses: 3,
    allowPriorRepeatFallback: false,
  });
  if (batch.questions.size === tasks.length) {
    return { questions: tasks.map((_, i) => batch.questions.get(i)!), usage: batch.usage };
  }
  throw new SubsetGenerationError(
    batch.upstreamError ?? new Error("部分题目的格式、唯一性或答案复核未通过，请重试"),
    batch.usage,
  );
}

/** 单次只生成一批；保留已通过题目，失败题自动换角度/换考点重试，耗尽重试后在有已过审题时自动缩减题数。 */
async function generateNext(
  owner: string,
  s: Sheet,
  signal: AbortSignal,
  deps?: { adapter?: AIAdapter; sceneTimeoutMs?: number },
) {
  if (s.mode !== "practice" || s.tasks.length === s.questions.length) return s;
  if ((s.generatingUntil ?? 0) > Date.now()) throw new SheetError("题目仍在生成，请稍后刷新");
  const repo = getCourseRepository();
  const sessions = getQuizSessionRepository();
  const course = await repo.get(s.courseId);
  if (!course || course.revision !== s.revision) throw new SheetError("课程版本已变化，请重新创建练习");
  const lockMs = deps?.sceneTimeoutMs ?? createAIAdapter().sceneTimeoutMs;
  const locked = await sessions.commitSheet(owner, {
    ...s,
    generatingUntil: Date.now() + lockMs + 5000,
  });
  if (!locked || locked === "withdrawn") throw new SheetError("生成进度已更新，请刷新");
  let lockReleased = false;
  let latestUsage = locked.usage;
  try {
    const offset = s.questions.length;
    const remaining = s.tasks.length - offset;
    const retryRound = s.retryCount ?? 0;
    const size = retryRound > 0 ? Math.min(2, remaining) : remaining <= 3 ? remaining : Math.min(4, Math.ceil(remaining / 2));
    const batchTasks = s.tasks.slice(offset, offset + size);
    const trailingTasks = s.tasks.slice(offset + batchTasks.length);

    // 只用同一学习者近期题干去重，不向模型发送其答案。
    const recent = (await sessions.readSheets(owner, s.courseId))
      .filter((row) => row.mode === "practice" && row.id !== s.id)
      .flatMap((row) => row.questions)
      .slice(0, 20);
    const priorAvoid = [
      ...recent,
      ...course.scenes.flatMap((scene) => (scene.type === "quiz" ? scene.content.questions : [])),
    ].map((q) => q.prompt);
    const currentPrompts = s.questions.map((q) => q.prompt);

    const result = await generateSubsetBatch(
      course,
      batchTasks,
      priorAvoid,
      s.single || retryRound >= 2,
      signal,
      true,
      {
        currentPrompts,
        maxPasses: 3,
        allowPriorRepeatFallback: retryRound >= 1,
        adapter: deps?.adapter,
        sceneTimeoutMs: deps?.sceneTimeoutMs,
      },
    );
    const nextUsage = mergeUsage(locked.usage, result.usage);
    latestUsage = nextUsage;
    if ((await repo.get(s.courseId))?.revision !== s.revision) {
      throw new SheetError("课程已修改，请重新创建练习");
    }

    const keptQuestions: Question[] = [];
    const keptTasks: QuestionTask[] = [];
    const failedTasks: QuestionTask[] = [];
    batchTasks.forEach((task, i) => {
      const q = result.questions.get(i);
      if (q) {
        keptQuestions.push(q);
        keptTasks.push(q.task ? { ...task, action: q.task.action } : task);
      } else {
        failedTasks.push(task);
      }
    });
    const nextQuestions = [...s.questions, ...keptQuestions];
    const plan = getCourseAssessmentPlan(course);

    if (failedTasks.length === 0) {
      const nextTasks = [...s.tasks.slice(0, offset), ...keptTasks, ...trailingTasks];
      const adjustedNote =
        s.requestedCount && nextQuestions.length === nextTasks.length && nextTasks.length < s.requestedCount
          ? buildAdjustedNote(s.requestedCount, nextTasks.length)
          : s.adjustedNote;
      const saved = await sessions.commitSheet(owner, {
        ...locked,
        generatingUntil: undefined,
        questions: nextQuestions,
        tasks: nextTasks,
        retryCount: 0,
        ...(adjustedNote ? { adjustedNote } : {}),
        usage: nextUsage,
      });
      if (!saved || saved === "withdrawn") throw new SheetError("进度已变化或旧题已撤回，请刷新");
      lockReleased = true;
      return saved;
    }

    if (result.upstreamError !== undefined) {
      const nextTasks = [...s.tasks.slice(0, offset), ...keptTasks, ...trailingTasks, ...failedTasks];
      const saved = await sessions.commitSheet(owner, {
        ...locked,
        generatingUntil: undefined,
        questions: nextQuestions,
        tasks: nextTasks,
        usage: nextUsage,
      });
      if (!saved || saved === "withdrawn") throw new SheetError("进度已变化或旧题已撤回，请刷新");
      lockReleased = true;
      throw new SheetError(
        nextQuestions.length > 0
          ? `网络或模型服务暂时异常，已保留 ${nextQuestions.length}/${nextTasks.length} 题，请稍后点击继续补题`
          : "网络或模型服务暂时异常，请稍后重试",
      );
    }

    const excludePointIds = new Set<string>([
      ...nextQuestions.map((q) => q.task.point.id),
      ...trailingTasks.map((t) => t.point.id),
      ...failedTasks.map((t) => t.point.id),
    ]);

    if (keptQuestions.length > 0) {
      const rotatedFailed = failedTasks.map((t) =>
        rotateFailedTask(plan, s.scope, t, excludePointIds, retryRound >= 1),
      );
      const nextTasks = [...s.tasks.slice(0, offset), ...keptTasks, ...trailingTasks, ...rotatedFailed];
      const saved = await sessions.commitSheet(owner, {
        ...locked,
        generatingUntil: undefined,
        questions: nextQuestions,
        tasks: nextTasks,
        retryCount: 0,
        usage: nextUsage,
      });
      if (!saved || saved === "withdrawn") throw new SheetError("进度已变化或旧题已撤回，请刷新");
      lockReleased = true;
      return saved;
    }

    // keptQuestions.length === 0 且无 upstreamError
    const nextRetryCount = retryRound + 1;
    if (nextRetryCount <= MAX_PRACTICE_RETRIES) {
      const rotatedFailed = failedTasks.map((t) =>
        rotateFailedTask(plan, s.scope, t, excludePointIds, nextRetryCount >= 2),
      );
      const nextTasks = [...s.tasks.slice(0, offset), ...trailingTasks, ...rotatedFailed];
      const saved = await sessions.commitSheet(owner, {
        ...locked,
        generatingUntil: undefined,
        tasks: nextTasks,
        retryCount: nextRetryCount,
        usage: nextUsage,
      });
      if (!saved || saved === "withdrawn") throw new SheetError("进度已变化或旧题已撤回，请刷新");
      lockReleased = true;
      return saved;
    }

    if (nextQuestions.length === 0) {
      const saved = await sessions.commitSheet(owner, {
        ...locked,
        generatingUntil: undefined,
        retryCount: 0,
        usage: nextUsage,
      });
      if (!saved || saved === "withdrawn") throw new SheetError("进度已变化或旧题已撤回，请刷新");
      lockReleased = true;
      throw new SheetError("多次生成与复核均未通过，请稍后重试或放宽练习范围");
    }

    const nextTasks = [...s.tasks.slice(0, offset), ...trailingTasks];
    const requestedCount = s.requestedCount ?? s.tasks.length;
    const doneNow = nextQuestions.length === nextTasks.length;
    const adjustedNote = doneNow ? buildAdjustedNote(requestedCount, nextTasks.length) : s.adjustedNote;
    const saved = await sessions.commitSheet(owner, {
      ...locked,
      generatingUntil: undefined,
      tasks: nextTasks,
      requestedCount,
      retryCount: doneNow ? 0 : MAX_PRACTICE_RETRIES,
      ...(adjustedNote ? { adjustedNote } : {}),
      usage: nextUsage,
    });
    if (!saved || saved === "withdrawn") throw new SheetError("进度已变化或旧题已撤回，请刷新");
    lockReleased = true;
    writeServerEvent("info", "quiz.practice.adjusted", {
      courseId: s.courseId,
      sessionId: s.id,
      requestedCount,
      remainingCount: nextTasks.length,
      readyCount: nextQuestions.length,
      droppedCount: failedTasks.length,
    });
    return saved;
  } catch (error) {
    const partialUsage = error instanceof SubsetGenerationError ? mergeUsage(locked.usage, error.usage) : latestUsage;
    if (!lockReleased) {
      await sessions
        .commitSheet(owner, {
          ...locked,
          generatingUntil: undefined,
          ...(partialUsage ? { usage: partialUsage } : {}),
        })
        .catch(() => null);
    }
    const cause = error instanceof SubsetGenerationError ? error.cause : error;
    throw cause instanceof SheetError
      ? cause
      : new SheetError("本批生成或复核失败，已保留之前的题目，请继续补题");
  }
}

/** 读取浏览器归属后再处理动作，支持幂等重放并拦截已撤回题目。 */
export async function runAction(
  owner: string,
  courseId: string,
  input: Action,
  signal: AbortSignal,
  deps?: { adapter?: AIAdapter; sceneTimeoutMs?: number },
) {
  const sessions = getQuizSessionRepository();
  if (input.kind === "start") {
    const course = await getCourseRepository().get(courseId);
    if (!course) throw new SheetError("课程不存在");
    return sessions.createSheet(owner, input.requestId, startSheet(course, input));
  }
  const [sheet] = await sessions.readSheets(owner, courseId, input.id);
  if (!sheet) throw new SheetError("没有找到这份答卷");
  if (sheet.version !== input.version) {
    if (input.kind === "generate") return sheet;
    if (sheet.version > input.version && isAlreadyApplied(sheet, input)) return sheet;
    throw new SheetError("答卷已在其他页面更新，请刷新后继续");
  }
  if (input.kind === "generate") return generateNext(owner, sheet, signal, deps);
  const added = updateSheet(sheet, input);
  const saved = await sessions.commitSheet(owner, sheet, added, { rejectWithdrawn: true });
  if (saved === "withdrawn") throw new SheetError("旧题已撤回，请重新测验");
  if (!saved) {
    const [latest] = await sessions.readSheets(owner, courseId, input.id);
    if (latest && isAlreadyApplied(latest, input)) return latest;
    throw new SheetError("答卷已更新，请刷新确认");
  }
  return saved;
}
