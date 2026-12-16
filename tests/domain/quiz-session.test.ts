import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { coursePoints, makePlan, planTasks } from "@/lib/domain/assessment";
import { MockAIAdapter } from "@/lib/ai/mock-adapter";
import { createCourseDraft, createFixtureCourse, materializeFixtureCourse } from "@/lib/domain/fixture";
import { generateQuestions, rotateOptions, unsupportedGeneralization } from "@/lib/generation/question-batch";
import { lengthCue, reasoningTarget, sameTemplate, toneCue } from "@/lib/generation/question-quality";
import { InMemoryCourseRepository } from "@/lib/repository/in-memory-course-repository";
import { OutlineGenerationService } from "@/lib/application/outline-generation-service";
import { SceneGenerationService } from "@/lib/application/scene-generation-service";
import { SessionAction, studentSheet, updateSheet } from "@/lib/domain/quiz-session";
import { startSheet } from "@/lib/application/quiz-session-service";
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
  last.assessmentPlan = makePlan(coursePoints(c.outlines), count);
  c = await outlines.edit(c.id, c.revision, c.title, c.outlines);
  for (const o of c.outlines)
    c = await new SceneGenerationService(repo, ai).generate(c.id, o.id, c.revision, "scene");
  return c;
}
describe("Stage 4.5 答卷", () => {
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
    const tasks = planTasks(makePlan(coursePoints(c.outlines), 3));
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
    const task=planTasks(makePlan(coursePoints(c.outlines),3))[0];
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
    expect(JSON.stringify(learnerCourse(c))).not.toContain("correctOptionIds");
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
      points: [],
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
    const tasks = planTasks(makePlan(coursePoints(c.outlines), 3));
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
    const tasks = planTasks(makePlan(coursePoints(c.outlines), 3));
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
});
