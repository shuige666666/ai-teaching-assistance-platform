import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { coursePoints, makePlan, planTasks } from "@/lib/domain/assessment";
import { MockAIAdapter } from "@/lib/ai/mock-adapter";
import { createCourseDraft, createFixtureCourse, materializeFixtureCourse } from "@/lib/domain/fixture";
import { generateQuestions } from "@/lib/generation/question-batch";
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
      if (system.includes("独立解答")) expect(user).not.toContain("correctOptionIndexes");
      return { provider: "deepseek", model: "fixture", text: JSON.stringify(outputs.shift()) };
    });
    expect(batch.map((q) => q.prompt)).toEqual(["题1", "修正题", "题3"]);
  });
});
