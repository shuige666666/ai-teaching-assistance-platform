import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  allocatePracticeTasks,
  getCourseAssessmentPlan,
  makePlanSlots,
  planTasksFromSlots,
  resolveEditedAssessmentPlan,
} from "@/lib/domain/assessment";
import { MockAIAdapter } from "@/lib/ai/mock-adapter";
import { createCourseDraft, createFixtureCourse, materializeFixtureCourse } from "@/lib/domain/fixture";
import { generateQuestionBatch, generateQuestions, rotateOptions, unsupportedGeneralization } from "@/lib/generation/question-batch";
import { AIAdapterError, type AIAdapter } from "@/lib/ai/contracts";
import { lengthCue, reasoningTarget, sameTemplate, toneCue } from "@/lib/generation/question-quality";
import { getCourseRepository, getQuizSessionRepository } from "@/lib/repository";
import { InMemoryCourseRepository } from "@/lib/repository/in-memory-course-repository";
import { OutlineGenerationService } from "@/lib/application/outline-generation-service";
import { SceneGenerationService } from "@/lib/application/scene-generation-service";
import { SessionAction, SheetError, studentSheet, updateSheet } from "@/lib/domain/quiz-session";
import { runAction, startSheet } from "@/lib/application/quiz-session-service";
import { learnerCourse } from "@/lib/domain/learner-course";

/** 通过真实服务装配新版课程，覆盖布局约束与手工题数调整。 */
async function ready(n: number, count: number) {
  const repo = new InMemoryCourseRepository();
  const ai = new MockAIAdapter();
  const draft = await repo.create(createCourseDraft("栈与队列", n, { interactionMode: "required" }));
  const outlines = new OutlineGenerationService(repo, ai);
  let c = await outlines.generate(draft.id, 0, "outline");
  expect(c.outlines.filter((o) => o.type === "quiz")).toHaveLength(1);
  const last = c.outlines.at(-1)!;
  expect(last.type).toBe("quiz");
  const plan = getCourseAssessmentPlan(c)!;
  last.assessmentPlan = { ...plan, slots: makePlanSlots(plan.kcs, plan.points, count) };
  c = await outlines.edit(c.id, c.revision, c.title, c.outlines);
  for (const o of c.outlines)
    c = await new SceneGenerationService(repo, ai).generate(c.id, o.id, c.revision, "scene");
  return c;
}
describe("Stage 4.5 & 4.6 答卷", () => {
  const prevRepoType = process.env.COURSE_REPOSITORY;

  beforeEach(() => {
    process.env.COURSE_REPOSITORY = "memory";
    const g = globalThis as Record<string, unknown>;
    delete g.__aiTeachingCourseRepository;
    delete g.__aiTeachingQuizSessionRepository;
  });

  afterAll(() => {
    if (prevRepoType === undefined) delete process.env.COURSE_REPOSITORY;
    else process.env.COURSE_REPOSITORY = prevRepoType;
  });
  it("识别换数字的同模板题，保留待求量改变的题", () => {
    const prior = ["缓存有效期为 600 秒，第 200 秒请求时会怎样？"];
    expect(sameTemplate("缓存有效期为900秒，第300秒请求时会怎样?", prior)).toBe(true);
    expect(sameTemplate("请求命中缓存时，如何反推有效期的下限？", prior)).toBe(false);
  });

  it("只标记显著的单选长度暗示", () => {
    expect(lengthCue(["因为请求超时所以需要重新建立连接并再发一次请求", "直接读取", "删除缓存"], [0])).toBe(true);
    expect(lengthCue(["0", "100", "2000"], [2])).toBe(false);
    expect(lengthCue(["正确选项很长并且包含了许多解释性文字", "对", "错"], [0,1])).toBe(false);
  });
  it("避免三个错误项都用绝对语气暗示正确答案", () => {
    expect(toneCue(["一定重新下载","可能复用缓存","永久保存","必然删除"],[1])).toBe(true);
    expect(toneCue(["重新下载","复用缓存","验证缓存","删除缓存"],[1])).toBe(false);
    expect(toneCue(["一定重新下载","一定复用缓存","永久保存"],[1])).toBe(false);
  });

  it("语义重复只重出对应一题，三档任务分别约束推理要求", async () => {
    const c = createFixtureCourse("缓存", 4);
    const plan = getCourseAssessmentPlan(c)!;
    const tasks = planTasksFromSlots(plan, makePlanSlots(plan.kcs, plan.points, 3));
    expect(tasks.map(reasoningTarget)).toEqual([
      expect.stringContaining("一步"),expect.stringContaining("中间状态"),expect.stringContaining("对照"),
    ]);
    const question = (prompt: string) => ({
      type:"single_choice",prompt,options:["甲","乙","丙"],correctOptionIndexes:[0],
      explanation:"依据",hint:"提示",reasons:["理由甲","理由乙","理由丙"],
    });
    const outputs = [
      {questions:["辨析","命中缓存","方案对照"].map(question)},
      {answers:[[0],[0],[0]],issues:["","重复：与历史题都问缓存是否命中",""]},
      {questions:[question("反推有效期")]},
      {answers:[[0]],issues:[""]},
    ];
    const batch=await generateQuestions(c,tasks,async(system,user,repair)=>{
      if (system.includes("独立解答")) {
        expect(user).not.toContain("理由甲");
        expect(user).toContain("先前的题");
      } else if (repair) {
        expect(user).toContain("改变解题路径");
        expect(user).toContain("方案对照");
      }
      return {provider:"deepseek",model:"fixture",text:JSON.stringify(outputs.shift())};
    },{avoid:["先前的题"]});
    expect(batch.map(q=>q.prompt)).toEqual(["辨析","反推有效期","方案对照"]);
  });
  it.each([true, false])("润色失败只能回退到答案通过复核的原题，复核状态 %s", async (valid) => {
    const c=createFixtureCourse("缓存",4);
    const plan=getCourseAssessmentPlan(c)!;
    const task=planTasksFromSlots(plan,makePlanSlots(plan.kcs,plan.points,3))[0];
    const question={
      type:"single_choice",prompt:"请求是否需要验证？",options:["先验证","直接使用","删除"],
      correctOptionIndexes:[0],explanation:"依据",hint:"提示",reasons:["理由甲","理由乙","理由丙"],
    };
    const outputs=[
      {questions:[question]},
      {answers:[valid?[0]:[1]],issues:["干扰：两个选项可以直接排除"]},
      {questions:[]},
    ];
    const result=generateQuestions(c,[task],async()=>({
      provider:"deepseek",model:"fixture",text:JSON.stringify(outputs.shift()),
    }));
    if(valid) await expect(result).resolves.toMatchObject([{prompt:question.prompt}]);
    else await expect(result).rejects.toThrow("复核未通过");
  });

  it("流向相同不能推出共同发源地，保留有明确依据的关系", () => {
    const claim = "三条大河都发源于青藏高原，说明西部海拔高";
    expect(unsupportedGeneralization(claim, "三条大河自西向东流，西部有青藏高原")).toBe(true);
    expect(unsupportedGeneralization("两地均位于华北平原", "两地位于华北平原")).toBe(false);
  });
  it.each([4, 5, 6, 7, 8])("共 %i 个场景，末测按计划生成且交卷前隐藏答案", async (n) => {
    const count = (n % 3) + 3;
    const c = await ready(n, count);
    const safe = learnerCourse(c);
    expect(JSON.stringify(safe)).not.toContain("correctOptionIds");
    expect(JSON.stringify(safe)).not.toContain("misconceptions");
    const safeQuizOutline = safe.outlines.find((o) => o.type === "quiz");
    expect(safeQuizOutline?.assessmentPlan).toEqual({ questionCount: count });
    const s = startSheet(
      c,
      SessionAction.parse({ kind: "start", mode: "final", requestId: randomUUID() }) as Extract<
        ReturnType<typeof SessionAction.parse>,
        { kind: "start" }
      >,
    );
    expect(s.questions).toHaveLength(count);
    expect(s.questions.every((q) => q.task?.point.name)).toBe(true);
    const q = s.questions[0];
    const save = {
      kind: "save" as const,
      id: s.id,
      version: 0,
      index: 1,
      marked: [1],
      answers: { [q.id]: q.correctOptionIds },
      submit: false,
    };
    expect(updateSheet(s, save)).toHaveLength(0);
    expect(JSON.stringify(studentSheet(s))).not.toContain("explanation");
    expect(updateSheet(s, { ...save, submit: true })).toEqual([q]);
    expect(s.results).toEqual({ [q.id]: true });
    expect(studentSheet(s).questions[1].feedback).toBeDefined();
  });
  it.each([5, 6, 7, 8])("每次完成 %i 道练习，提示和反馈按题隔离", async (count) => {
    const c = materializeFixtureCourse(createFixtureCourse("课程", 4));
    const sheet = startSheet(c, {
      kind: "start",
      mode: "practice",
      requestId: randomUUID(),
      count,
      single: true,
      scope: { kind: "all" },
    });
    const ai = new MockAIAdapter();
    for (let i = 0; i < count; i += 4) {
      sheet.questions.push(
        ...(await generateQuestions(
          c,
          sheet.tasks.slice(i, i + 4),
          (systemPrompt, userPrompt) =>
            ai.generateText({
              systemPrompt,
              userPrompt,
              stage: "scene",
              maxOutputTokens: 3500,
              requestId: "test",
              signal: new AbortController().signal,
            }),
          { practice: true, single: true },
        )),
      );
    }
    updateSheet(sheet, { kind: "hint", id: sheet.id, version: 0 });
    expect(studentSheet(sheet).questions[0].hint).toBeTruthy();
    for (let i = 0; i < count; i++) {
      const q = sheet.questions[i];
      expect(q.type).toBe("single_choice");
      expect(studentSheet(sheet).questions[i].feedback).toBeUndefined();
      expect(
        updateSheet(sheet, {
          kind: "save",
          id: sheet.id,
          version: i,
          index: i,
          marked: [],
          answers: { [q.id]: q.correctOptionIds },
          submit: true,
        }),
      ).toHaveLength(1);
    }
    expect(sheet.finished).toBe(true);
    expect(sheet.hints).toHaveLength(1);
  });
  it("后续练习避开最近一轮题面，保留相同考点", async () => {
    const c = materializeFixtureCourse(createFixtureCourse("地形", 4));
    const plan = getCourseAssessmentPlan(c)!;
    const tasks = planTasksFromSlots(plan, makePlanSlots(plan.kcs, plan.points, 3));
    const ai = new MockAIAdapter();
    const create = (avoid: string[]) => generateQuestions(c, tasks, (systemPrompt, userPrompt) =>
      ai.generateText({
        systemPrompt, userPrompt, stage: "scene", maxOutputTokens: 6000,
        requestId: "repeat", signal: new AbortController().signal,
      }), { practice: true, avoid });
    const first = await create([]);
    const prompts = first.map((q) => q.prompt);
    const next = await create(prompts);
    expect(next.every((q) => !prompts.includes(q.prompt))).toBe(true);
    expect(next.map((q) => q.task?.point)).toEqual(first.map((q) => q.task?.point));
  });

  it("发布前移动选项时保留答案引用，理由随对应选项一起移动", async () => {
    const c = await ready(4, 3);
    const scene = c.scenes.at(-1)!;
    if (scene.type !== "quiz") throw Error("缺少末测");
    const q = scene.content.questions[1];
    const next = rotateOptions(q, 1);
    expect(next.options[0]).toEqual(q.options[1]);
    expect(next.task?.reasons?.[0]).toEqual(q.task?.reasons?.[1]);
    expect(next.correctOptionIds).toEqual(q.correctOptionIds);
    const labeled = { ...q, explanation: "A项满足条件" };
    expect(rotateOptions(labeled, 1)).toBe(labeled);
  });
  it("盲解发现单选两项成立，只修复有歧义的位置", async () => {
    const c = createFixtureCourse("地形", 4);
    const plan = getCourseAssessmentPlan(c)!;
    const tasks = planTasksFromSlots(plan, makePlanSlots(plan.kcs, plan.points, 3));
    const question = (prompt: string) => ({
      prompt,
      options: ["甲", "乙", "丙"],
      type: "single_choice",
      correctOptionIndexes: [0],
      hint: "回忆位置",
      reasons: ["对", "错", "错"],
      explanation: "模拟解析",
    });
    const outputs = [
      { questions: ["题1", "有歧义", "题3"].map(question) },
      { answers: [[0], [0, 1], [0]] },
      { questions: [question("修正题")] },
      { answers: [[0]] },
    ];
    const batch = await generateQuestions(c, tasks, async (system, user) => {
      expect(system).toContain("JSON");
      if (system.includes("独立解答")) expect(user).not.toContain("correctOptionIndexes");
      return { provider: "deepseek", model: "fixture", text: JSON.stringify(outputs.shift()) };
    });
    expect(batch.map((q) => q.prompt)).toEqual(["题1", "修正题", "题3"]);
  });

  it("练习任务支持 all / kcs+preferPointIds / points，并校验越界与归属", () => {
    const c = createFixtureCourse("图谱练习", 4);
    const plan = getCourseAssessmentPlan(c)!;
    const targetKc = plan.kcs[2];
    const kcPts = plan.points.filter((pt) => pt.kcId === targetKc.id);
    expect(kcPts).toHaveLength(2);
    expect(allocatePracticeTasks(plan, { kind: "all" }, 6).map((t) => t.kc.id)).toContain(plan.kcs[0].id);
    const kcTasks = allocatePracticeTasks(plan, { kind: "kcs", ids: [targetKc.id], preferPointIds: [kcPts[1].id] }, 5);
    expect(kcTasks[0].point.id).toBe(kcPts[1].id);
    expect(allocatePracticeTasks(plan, { kind: "points", ids: [kcPts[0].id] }, 5).every((t) => t.point.id === kcPts[0].id)).toBe(true);
    expect(() => allocatePracticeTasks(plan, { kind: "kcs", ids: [targetKc.id], preferPointIds: [plan.points[0].id] }, 5)).toThrow("优先考点必须属于所选知识点");
    expect(() => allocatePracticeTasks(plan, { kind: "points", ids: plan.points.map((p) => p.id) }, 3)).toThrow("不能超过题数");
  });

  it("resolveEditedAssessmentPlan 解析 tmp ID，未改结构时保持 mapVersion 不变", () => {
    const c = createFixtureCourse("编辑图谱", 4);
    const plan = getCourseAssessmentPlan(c)!;
    const validIds = new Set(c.outlines.filter((o) => o.type !== "quiz").map((o) => o.id));
    expect(resolveEditedAssessmentPlan(plan, plan, validIds).mapVersion).toBe(plan.mapVersion);

    const edited = resolveEditedAssessmentPlan(
      {
        ...plan,
        kcs: [...plan.kcs, { id: "tmp:kc-new", name: "新知识点", status: "confirmed" }],
        points: [...plan.points, { id: "tmp:pt-new", kcId: "tmp:kc-new", name: "新考点", outlineId: c.outlines[0].id }],
        slots: [plan.slots[0], "tmp:pt-new", plan.slots[2], plan.slots[3]],
      },
      plan,
      validIds,
    );
    expect(edited.mapVersion).not.toBe(plan.mapVersion);
    expect(edited.kcs.at(-1)?.id).not.toContain("tmp:");
    expect(edited.points.at(-1)?.kcId).toBe(edited.kcs.at(-1)?.id);
    expect(edited.slots[1]).toBe(edited.points.at(-1)?.id);
  });

  it("runAction 严格校验幂等重放并在撤回旧题时拒绝提交", async () => {
    const repo = getCourseRepository();
    const course = await repo.create(materializeFixtureCourse(createFixtureCourse("幂等与撤回", 4)));
    const owner = randomUUID();
    const signal = new AbortController().signal;
    const sheet = await runAction(owner, course.id, { kind: "start", mode: "final", requestId: randomUUID(), count: 6, scope: { kind: "all" }, single: false }, signal);
    const answers = Object.fromEntries(sheet.questions.map((q) => [q.id, q.correctOptionIds]));
    const firstSubmit = { kind: "save" as const, id: sheet.id, version: 0, index: 0, marked: [], answers, submit: true };
    const committed = await runAction(owner, course.id, firstSubmit, signal);
    expect(committed.finished).toBe(true);
    // 相同提交幂等重放成功；不同内容使用过期版本则拒绝
    expect((await runAction(owner, course.id, firstSubmit, signal)).version).toBe(committed.version);
    await expect(
      runAction(owner, course.id, { ...firstSubmit, answers: { [sheet.questions[0].id]: [] } }, signal),
    ).rejects.toThrow("答卷已在其他页面更新");

    const sheet2 = await runAction(owner, course.id, { kind: "start", mode: "final", requestId: randomUUID(), count: 6, scope: { kind: "all" }, single: false }, signal);
    await repo.save(course, course.revision, { withdrawQuestionIds: [sheet2.questions[0].id] });
    await expect(
      runAction(owner, course.id, { kind: "save", id: sheet2.id, version: 0, index: 0, marked: [], answers, submit: true }, signal),
    ).rejects.toThrow(SheetError);
  });

  it("Draft 剥离模型多余字段并保留严格校验与字段路径提示", async () => {
    const c = createFixtureCourse("多余字段测试", 4);
    const plan = getCourseAssessmentPlan(c)!;
    const task = planTasksFromSlots(plan, makePlanSlots(plan.kcs, plan.points, 3))[0];
    const validExtra = {
      type: "single_choice",
      prompt: "为什么要保留边界检查？",
      options: ["防止数组越界", "提升网络带宽"],
      correctOptionIndexes: [0],
      explanation: "索引合法性依赖边界检查。",
      hint: "关注索引范围",
      reasons: ["索引越界会触发异常", "与网络带宽无关"],
      reasonsNote: "见解析",
    };
    const extraOutputs = [
      { questions: [validExtra] },
      { answers: [[0]], issues: [""] },
    ];
    const ok = await generateQuestionBatch(c, [task], async () => ({
      provider: "deepseek",
      model: "fixture",
      text: JSON.stringify(extraOutputs.shift()),
    }));
    expect(ok.questions.size).toBe(1);
    expect("reasonsNote" in ok.questions.get(0)!).toBe(false);

    const repairPrompts: string[] = [];
    const badOutputs = [
      {
        questions: [
          {
            ...validExtra,
            options: ["重复项", "重复项"],
            reasons: ["仅一条理由"],
          },
        ],
      },
      { questions: [validExtra] },
      { answers: [[0]], issues: [""] },
    ];
    const recovered = await generateQuestionBatch(c, [task], async (system, user, repair) => {
      if (repair && !system.includes("独立解答")) repairPrompts.push(user);
      return { provider: "deepseek", model: "fixture", text: JSON.stringify(badOutputs.shift()) };
    });
    expect(recovered.questions.size).toBe(1);
    expect(repairPrompts[0]).toMatch(/options|reasons/);
  });

  it("generateQuestionBatch 保留部分通过题目并在上游中断时保留已过审题", async () => {
    const c = createFixtureCourse("部分通过测试", 4);
    const plan = getCourseAssessmentPlan(c)!;
    const tasks = planTasksFromSlots(plan, makePlanSlots(plan.kcs, plan.points, 3));
    const q = (prompt: string) => ({
      type: "single_choice",
      prompt,
      options: ["甲", "乙", "丙"],
      correctOptionIndexes: [0],
      explanation: "依据",
      hint: "提示",
      reasons: ["理由甲", "理由乙", "理由丙"],
    });
    const partialOutputs = [
      { questions: [q("好题1"), q("好题2"), q("顽固题")] },
      { answers: [[0], [0], [1]], issues: ["", "", ""] },
      { questions: [q("顽固题重出1")] },
      { answers: [[1]], issues: [""] },
      { questions: [q("顽固题重出2")] },
      { answers: [[1]], issues: [""] },
    ];
    const partial = await generateQuestionBatch(c, tasks, async () => ({
      provider: "deepseek",
      model: "fixture",
      text: JSON.stringify(partialOutputs.shift()),
    }));
    expect(partial.questions.size).toBe(2);
    expect(partial.questions.get(0)?.prompt).toBe("好题1");
    expect(partial.questions.get(1)?.prompt).toBe("好题2");
    expect(partial.failed).toEqual([{ index: 2, code: "blind_mismatch", reason: "answer_mismatch" }]);
    expect(partial.upstreamError).toBeUndefined();

    const upstreamOutputs: Array<{ text?: string; throwErr?: boolean }> = [
      { text: JSON.stringify({ questions: [q("首轮好题1"), q("首轮好题2"), q("待补题")] }) },
      { text: JSON.stringify({ answers: [[0], [0], [1]], issues: ["", "", ""] }) },
      { throwErr: true },
    ];
    const interrupted = await generateQuestionBatch(c, tasks, async () => {
      const next = upstreamOutputs.shift()!;
      if (next.throwErr) throw new AIAdapterError("AI_UPSTREAM_ERROR", "连接中断", false);
      return { provider: "deepseek", model: "fixture", text: next.text! };
    });
    expect(interrupted.questions.size).toBe(2);
    expect(interrupted.upstreamError).toBeInstanceOf(AIAdapterError);
  });

  it("区分跨会话语义重复与本卷/同模板/答案错误硬底线", async () => {
    const c = createFixtureCourse("跨会话重复分层", 4);
    const plan = getCourseAssessmentPlan(c)!;
    const task = planTasksFromSlots(plan, makePlanSlots(plan.kcs, plan.points, 3))[0];
    const q = (prompt: string) => ({
      type: "single_choice",
      prompt,
      options: ["甲", "乙", "丙"],
      correctOptionIndexes: [0],
      explanation: "依据",
      hint: "提示",
      reasons: ["理由甲", "理由乙", "理由丙"],
    });
    const runWith = async (opts: {
      prompt: string;
      prompts?: [string, string, string];
      issue: string;
      blindAns: number[];
      allowPriorRepeatFallback: boolean;
      avoid?: string[];
      currentPrompts?: string[];
    }) => {
      const p = opts.prompts ?? [opts.prompt, `${opts.prompt} 变体A`, `${opts.prompt} 变体B`];
      const outputs = [
        { questions: [q(p[0])] },
        { answers: [opts.blindAns], issues: [opts.issue] },
        { questions: [q(p[1])] },
        { answers: [opts.blindAns], issues: [opts.issue] },
        { questions: [q(p[2])] },
        { answers: [opts.blindAns], issues: [opts.issue] },
      ];
      return generateQuestionBatch(
        c,
        [task],
        async () => ({ provider: "deepseek", model: "fixture", text: JSON.stringify(outputs.shift()) }),
        {
          practice: true,
          avoid: opts.avoid ?? ["历史题：缓存命中条件"],
          currentPrompts: opts.currentPrompts ?? [],
          maxPasses: 3,
          allowPriorRepeatFallback: opts.allowPriorRepeatFallback,
        },
      );
    };

    const allowed = await runWith({
      prompt: "浏览器何时直接命中强缓存？",
      issue: "重复：与历史题都问缓存是否命中",
      blindAns: [0],
      allowPriorRepeatFallback: true,
    });
    expect(allowed.questions.size).toBe(1);
    expect(allowed.questions.get(0)?.prompt).toBe("浏览器何时直接命中强缓存？");

    const disallowedStrict = await runWith({
      prompt: "浏览器何时直接命中强缓存？",
      issue: "重复：与历史题都问缓存是否命中",
      blindAns: [0],
      allowPriorRepeatFallback: false,
    });
    expect(disallowedStrict.questions.size).toBe(0);
    expect(disallowedStrict.failed[0].code).toBe("duplicate_semantic");

    const disallowedIntra = await runWith({
      prompt: "强缓存未过期如何响应？",
      issue: "本卷重复：与第1题相同路径",
      blindAns: [0],
      allowPriorRepeatFallback: true,
    });
    expect(disallowedIntra.questions.size).toBe(0);
    expect(disallowedIntra.failed[0].code).toBe("duplicate_intra");

    const longPrior = "缓存有效期为 600 秒且第 200 秒收到请求会如何处理？";
    const disallowedTemplate = await runWith({
      prompt: "缓存有效期为 900 秒且第 300 秒收到请求会如何处理？",
      prompts: [
        "缓存有效期为 900 秒且第 300 秒收到请求会如何处理？",
        "缓存有效期为 1200 秒且第 400 秒收到请求会如何处理？",
        "缓存有效期为 1500 秒且第 500 秒收到请求会如何处理？",
      ],
      issue: "",
      blindAns: [0],
      allowPriorRepeatFallback: true,
      avoid: [longPrior],
    });
    expect(disallowedTemplate.questions.size).toBe(0);
    expect(disallowedTemplate.failed[0].code).toBe("duplicate_template");

    const disallowedWrongAnswer = await runWith({
      prompt: "强缓存判断场景",
      issue: "重复：与历史题一致",
      blindAns: [1],
      allowPriorRepeatFallback: true,
    });
    expect(disallowedWrongAnswer.questions.size).toBe(0);
    expect(disallowedWrongAnswer.failed[0].code).toBe("blind_mismatch");
  });

  it("allocatePracticeTasks 优先未覆盖考点与动作偏移，少考点可复用不抛错", () => {
    const c = createFixtureCourse("考点覆盖与复用", 4);
    const basePlan = getCourseAssessmentPlan(c)!;
    const plan = {
      ...basePlan,
      slots: [basePlan.points[0].id, basePlan.points[1].id, basePlan.points[2].id],
    };
    const finalTasks = planTasksFromSlots(plan, plan.slots);
    const allTasks = allocatePracticeTasks(plan, { kind: "all" }, 6);
    expect(allTasks[0].action).not.toBe(finalTasks[0].action);
    const kc3FirstTask = allTasks.find((t) => t.kc.id === plan.kcs[2].id);
    expect(kc3FirstTask?.point.id).toBe(plan.points[3].id);

    const kc2Pts = plan.points.filter((p) => p.kcId === plan.kcs[2].id);
    const fewPlan = {
      ...plan,
      kcs: [plan.kcs[2]],
      points: kc2Pts.slice(0, 2),
      slots: [kc2Pts[0].id, kc2Pts[1].id, kc2Pts[0].id],
    };
    const reused = allocatePracticeTasks(fewPlan, { kind: "all" }, 6);
    expect(reused).toHaveLength(6);
  });

  it("runAction 练习保留部分成功、耗尽重试后自动缩减并支持作答完成，0题不缩减且上游错误保留已过审题", async () => {
    const repo = getCourseRepository();
    const course = await repo.create(materializeFixtureCourse(createFixtureCourse("练习弹性恢复", 4)));
    const owner = randomUUID();
    const signal = new AbortController().signal;
    const qItem = (prompt: string) => ({
      type: "single_choice",
      prompt,
      options: ["对", "错", "无关"],
      correctOptionIndexes: [0],
      explanation: "解析",
      hint: "提示",
      reasons: ["对", "错", "无关"],
    });

    // 1a. all 模式下 1 个考点顽固失败：第 2 次重试触发换考点后全额完成 5/5 题
    const s1 = await runAction(
      owner,
      course.id,
      { kind: "start", mode: "practice", requestId: randomUUID(), count: 5, scope: { kind: "all" }, single: true },
      signal,
    );
    const makeMockAdapter = (handler: (system: string, user: string) => string): AIAdapter => ({
      async generateText(input) {
        return { provider: "deepseek", model: "fixture", text: handler(input.systemPrompt, input.userPrompt) };
      },
    });

    const stubbornPointName = s1.tasks[2].point.name;
    let swapSeq = 0;
    const swapRecoverAdapter = makeMockAdapter((system, user) => {
      if (system.includes("独立解答")) {
        const parsed = JSON.parse(user.slice(user.indexOf("\n题目：") + 4)) as Array<{ prompt: string }>;
        return JSON.stringify({
          answers: parsed.map((item) => (item.prompt.includes("顽固") ? [1] : [0])),
          issues: parsed.map(() => ""),
        });
      }
      const match = user.match(/\n任务 JSON：(\[[\s\S]*?\])\n要求：/);
      const tasks = JSON.parse(match![1]) as Array<{ name: string }>;
      return JSON.stringify({
        questions: tasks.map((t) => {
          swapSeq += 1;
          const bad = t.name === stubbornPointName;
          return qItem(`${bad ? "顽固" : "正常"}-${swapSeq}-${t.name}`);
        }),
      });
    });

    let swapped = s1;
    let swapGuard = 0;
    while (swapped.questions.length < swapped.tasks.length && swapGuard < 10) {
      swapGuard += 1;
      swapped = await runAction(owner, course.id, { kind: "generate", id: swapped.id, version: swapped.version }, signal, {
        adapter: swapRecoverAdapter,
      });
    }
    expect(swapped.questions).toHaveLength(5);
    expect(swapped.requestedCount).toBeUndefined();

    // 1b. 指定考点范围中某考点在全部重试轮次均无法通过：耗尽重试后自动缩减为 4 题并可正常交卷
    const coursePlan = getCourseAssessmentPlan(course)!;
    const pickedPts = coursePlan.points.slice(0, 3);
    const sShrink = await runAction(
      owner,
      course.id,
      {
        kind: "start",
        mode: "practice",
        requestId: randomUUID(),
        count: 5,
        scope: { kind: "points", ids: pickedPts.map((p) => p.id) },
        single: true,
      },
      signal,
    );
    const badOnlyName = sShrink.tasks[2].point.name;
    let shrinkSeq = 0;
    const deterministicShrinkAdapter = makeMockAdapter((system, user) => {
      if (system.includes("独立解答")) {
        const parsed = JSON.parse(user.slice(user.indexOf("\n题目：") + 4)) as Array<{ prompt: string }>;
        return JSON.stringify({
          answers: parsed.map((item) => (item.prompt.includes("顽固") ? [1] : [0])),
          issues: parsed.map(() => ""),
        });
      }
      const match = user.match(/\n任务 JSON：(\[[\s\S]*?\])\n要求：/);
      const tasks = JSON.parse(match![1]) as Array<{ name: string }>;
      return JSON.stringify({
        questions: tasks.map((t) => {
          shrinkSeq += 1;
          const bad = t.name === badOnlyName;
          return qItem(`${bad ? "顽固" : "正常"}-${shrinkSeq}-${t.name}`);
        }),
      });
    });

    let cur = sShrink;
    let loopGuard = 0;
    while (cur.questions.length < cur.tasks.length && loopGuard < 10) {
      loopGuard += 1;
      cur = await runAction(owner, course.id, { kind: "generate", id: cur.id, version: cur.version }, signal, {
        adapter: deterministicShrinkAdapter,
      });
    }
    expect(cur.questions).toHaveLength(cur.tasks.length);
    expect(cur.questions.length).toBeLessThan(5);
    expect(cur.questions.length).toBeGreaterThanOrEqual(1);
    expect(cur.requestedCount).toBe(5);
    expect(cur.adjustedNote).toContain("原计划 5 题");
    const safeView = studentSheet(cur);
    expect(safeView.requestedCount).toBe(5);
    expect(safeView.adjustedNote).toContain("原计划 5 题");
    expect("retryCount" in safeView).toBe(false);

    // 缩减后的答卷可正常逐题提交完成
    for (let i = 0; i < cur.questions.length; i += 1) {
      const q = cur.questions[i];
      cur = await runAction(
        owner,
        course.id,
        { kind: "save", id: cur.id, version: cur.version, index: i, marked: [], answers: { [q.id]: q.correctOptionIds }, submit: true },
        signal,
      );
    }
    expect(cur.finished).toBe(true);

    // 2. 全程 0 题成功：耗尽重试后不缩减到 0，保留原 tasks.length 并抛 SheetError
    const sZero = await runAction(
      owner,
      course.id,
      { kind: "start", mode: "practice", requestId: randomUUID(), count: 5, scope: { kind: "all" }, single: true },
      signal,
    );
    const alwaysMismatchAdapter = makeMockAdapter((system, user) => {
      if (system.includes("独立解答")) {
        const parsed = JSON.parse(user.slice(user.indexOf("\n题目：") + 4)) as Array<unknown>;
        return JSON.stringify({ answers: parsed.map(() => [1]), issues: parsed.map(() => "") });
      }
      const match = user.match(/\n任务 JSON：(\[[\s\S]*?\])\n要求：/);
      const tasks = JSON.parse(match![1]) as Array<unknown>;
      return JSON.stringify({ questions: tasks.map((_, idx) => qItem(`失败-${Date.now()}-${idx}-${Math.random()}`)) });
    });
    let z = sZero;
    z = await runAction(owner, course.id, { kind: "generate", id: z.id, version: z.version }, signal, { adapter: alwaysMismatchAdapter });
    expect(z.retryCount).toBe(1);
    expect(z.questions).toHaveLength(0);
    z = await runAction(owner, course.id, { kind: "generate", id: z.id, version: z.version }, signal, { adapter: alwaysMismatchAdapter });
    expect(z.retryCount).toBe(2);
    await expect(
      runAction(owner, course.id, { kind: "generate", id: z.id, version: z.version }, signal, { adapter: alwaysMismatchAdapter }),
    ).rejects.toThrow("多次生成与复核均未通过");
    const [afterZero] = await getQuizSessionRepository().readSheets(owner, course.id, sZero.id);
    expect(afterZero.tasks).toHaveLength(5);
    expect(afterZero.questions).toHaveLength(0);
    expect(afterZero.generatingUntil).toBeUndefined();

    // 3. 首轮部分通过后在修复轮遇到上游错误：保留已过审题、不缩减 tasks、释放锁并提示已保留题数
    const sUp = await runAction(
      owner,
      course.id,
      { kind: "start", mode: "practice", requestId: randomUUID(), count: 5, scope: { kind: "all" }, single: true },
      signal,
    );
    let upCall = 0;
    const partialUpstreamAdapter: AIAdapter = {
      async generateText() {
        upCall += 1;
        if (upCall === 1) {
          return {
            provider: "deepseek",
            model: "fixture",
            text: JSON.stringify({ questions: [qItem("保留题1"), qItem("坏题2"), qItem("保留题3")] }),
          };
        }
        if (upCall === 2) {
          return {
            provider: "deepseek",
            model: "fixture",
            text: JSON.stringify({ answers: [[0], [1], [0]], issues: ["", "", ""] }),
          };
        }
        throw new AIAdapterError("AI_UPSTREAM_ERROR", "网络波动", false);
      },
    };
    await expect(
      runAction(owner, course.id, { kind: "generate", id: sUp.id, version: sUp.version }, signal, { adapter: partialUpstreamAdapter }),
    ).rejects.toThrow("已保留 2/5 题");
    const [afterUp] = await getQuizSessionRepository().readSheets(owner, course.id, sUp.id);
    expect(afterUp.questions).toHaveLength(2);
    expect(afterUp.tasks).toHaveLength(5);
    expect(afterUp.generatingUntil).toBeUndefined();
  });
});
