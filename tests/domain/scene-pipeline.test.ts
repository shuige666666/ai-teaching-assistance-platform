import { describe, expect, it } from "vitest";
import { MockAIAdapter } from "@/lib/ai/mock-adapter";
import { AIAdapterError, type AIAdapter } from "@/lib/ai/contracts";
import { SceneGenerationService } from "@/lib/application/scene-generation-service";
import { getCourseAssessmentPlan, makePlanSlots } from "@/lib/domain/assessment";
import { createFixtureCourse } from "@/lib/domain/fixture";
import { InMemoryCourseRepository } from "@/lib/repository/in-memory-course-repository";
import { generateScene, SLIDE_MAX_OUTPUT_TOKENS } from "@/lib/generation/scene-pipeline";
import { assembleScene, InvalidSceneError, validateSceneOutput } from "@/lib/generation/scene-schema";

const validSlide = {
  type: "slide" as const,
  content: {
    background: { type: "solid" as const, color: "#ffffff" },
    elements: [
      { type: "text" as const, left: 60, top: 50, width: 880, height: 76, content: "<p style=\"font-size:32px;font-weight:bold\">可靠的场景边界</p>", textType: "title" as const },
      { type: "shape" as const, left: 60, top: 160, width: 360, height: 180, path: "M 0 0 L 1 0 L 1 1 L 0 1 Z", viewBox: [1, 1] as [number, number], fill: "#eaf1f8" },
      { type: "line" as const, left: 420, top: 250, width: 3, start: [0, 0] as [number, number], end: [100, 0] as [number, number], curve: [50, 40] as [number, number], points: ["", "arrow"] as ["", "arrow"] },
      { type: "code" as const, left: 540, top: 160, width: 400, height: 250, language: "typescript", lines: ["const safe = schema.parse(output);"], fileName: "boundary.ts" },
    ],
  },
  narration: "这一场解释模型输出如何经过契约后进入固定渲染器。",
  summary: "场景内容通过契约后再由程序装配领域实体。",
};

const validQuiz = {
  type: "quiz" as const,
  title: "场景生成理解检查",
  content: { questions: [{
    type: "single_choice" as const,
    prompt: "模型应该直接返回哪个答案字段？",
    options: [{ label: "correctOptionIndexes" }, { label: "correctOptionIds" }, { label: "任意 HTML" }],
    correctOptionIndexes: [0],
    explanation: "模型只返回索引，答案 ID 由装配器生成。",
  }] },
  narration: "请完成这道单选题。",
  summary: "检查模型 DTO 与领域实体的责任边界。",
};

describe("scene generation boundary", () => {
  it("slide DTO 不含 ID，规范化和装配器补齐 Slide、元素、代码行与 Action ID", () => {
    const course = createFixtureCourse("场景契约测试", 3);
    const outline = course.outlines[0];
    const output = validateSceneOutput(validSlide, outline);
    const scene = assembleScene({
      output,
      courseId: course.id,
      outline,
      metadata: { provider: "mock", model: "test", promptVersion: "test", requestId: "req", durationMs: 1, upstreamCalls: 1, repaired: false, generatedAt: 1 },
      now: 1,
    });
    expect(scene).toMatchObject({ type: "slide", courseId: course.id, outlineId: outline.id, order: 1 });
    if (scene.type !== "slide") throw new Error("slide expected");
    expect(scene.content.canvas.elements.every((element) => Boolean(element.id))).toBe(true);
    expect(scene.content.canvas.elements.find((element) => element.type === "line")).toMatchObject({ curve: [50, 40] });
    const code = scene.content.canvas.elements.find((element) => element.type === "code");
    expect(code?.type === "code" && code.lines.every((line) => Boolean(line.id))).toBe(true);
    expect(scene.actions).toHaveLength(1);
  });

  it("末测通过 question-batch 装配 itemId、task、服务端选项 ID 和固定 learner pause", async () => {
    const repository = new InMemoryCourseRepository();
    let course = await repository.create(createFixtureCourse("测验契约测试", 3));
    const service = new SceneGenerationService(repository, new MockAIAdapter());
    for (const outline of course.outlines) {
      course = await service.generate(course.id, outline.id, course.revision, `quiz-contract-${outline.order}`);
    }
    const outline = course.outlines.at(-1)!;
    const scene = course.scenes.find((item) => item.outlineId === outline.id);
    if (!scene || scene.type !== "quiz") throw new Error("quiz expected");
    expect(scene.content.questions.length).toBeGreaterThanOrEqual(3);
    expect(scene.content.questions.every((q) => Boolean(q.itemId) && Boolean(q.task.kc.id))).toBe(true);
    expect(scene.content.questions.every((q) => q.correctOptionIds.every((id) => q.options.some((o) => o.id === id)))).toBe(true);
    expect(scene.actions.at(-1)).toMatchObject({ type: "pause", reason: "learner" });
  });

  it("忽略模型元素 ID，拒绝越界/旧版 quiz DTO 和讲稿 HTML", () => {
    const course = createFixtureCourse("非法场景测试", 3);
    const output = validateSceneOutput({
      ...validSlide,
      content: { ...validSlide.content, elements: validSlide.content.elements.map((element) => ({ ...element, id: "model-id" })) },
    }, course.outlines[0]);
    expect(output.type === "slide" && output.content.elements.every((element) => element.id !== "model-id")).toBe(true);
    expect(() => validateSceneOutput(validQuiz, course.outlines[2])).toThrow();
    expect(() => validateSceneOutput({ ...validQuiz, content: { questions: [{ ...validQuiz.content.questions[0], options: [{ label: "重复" }, { label: "重复" }], correctOptionIndexes: [3] }] } }, course.outlines[2])).toThrow();
    expect(() => validateSceneOutput({ ...validSlide, narration: "请执行 <script>bad()</script>" }, course.outlines[0])).toThrowError(InvalidSceneError);
  });

  it("multiple_choice 在末测生成链中将多个正确选项装配为选项 ID", async () => {
    const repository = new InMemoryCourseRepository();
    let course = await repository.create(createFixtureCourse("多选契约测试", 4));
    const service = new SceneGenerationService(repository, new MockAIAdapter());
    for (const outline of course.outlines) {
      course = await service.generate(course.id, outline.id, course.revision, `quiz-multi-${outline.order}`);
    }
    const outline = course.outlines.at(-1)!;
    const scene = course.scenes.find((item) => item.outlineId === outline.id);
    if (!scene || scene.type !== "quiz") throw new Error("quiz expected");
    const multi = scene.content.questions.find((q) => q.type === "multiple_choice");
    expect(multi).toBeDefined();
    expect(multi?.correctOptionIds.length).toBeGreaterThanOrEqual(2);
  });

  it("净化 text 富文本并允许 code lines 保存只读 JSX", () => {
    const course = createFixtureCourse("React 场景契约测试", 3);
    const output = validateSceneOutput({
      ...validSlide,
      content: { ...validSlide.content, elements: [
        { ...validSlide.content.elements[0], content: "<p onclick=\"bad()\" style=\"font-size:32px;font-family:Microsoft YaHei;position:fixed\"><strong>安全标题</strong><script>bad()</script></p>" },
        { type: "code", left: 80, top: 170, width: 840, height: 260, language: "tsx", lines: ["export function App() { return <main><h1>Hello</h1></main>; }"] },
      ] },
    }, course.outlines[0]);

    if (output.type !== "slide") throw new Error("slide expected");
    const text = output.content.elements.find((element) => element.type === "text");
    const code = output.content.elements.find((element) => element.type === "code");
    expect(text?.type === "text" && text.content).toContain("<strong>安全标题</strong>");
    expect(text?.type === "text" && text.content).toContain("font-family:Microsoft YaHei");
    expect(text?.type === "text" && text.content).not.toContain("onclick");
    expect(text?.type === "text" && text.content).not.toContain("position");
    expect(code).toMatchObject({ type: "code", language: "tsx" });
    expect(code?.type === "code" && code.lines[0].content).toContain("<main>");
  });

  it("只丢弃损坏或未支持元素，全部无效时才让场景失败", () => {
    const course = createFixtureCourse("元素降级测试", 3);
    const output = validateSceneOutput({
      ...validSlide,
      content: { ...validSlide.content, elements: [
        validSlide.content.elements[0],
        { type: "image", left: 0, top: 0, width: 100, height: 100, src: "bad" },
        { type: "shape", left: 2_000, top: 0, width: 100, height: 100, path: "M 0 0", viewBox: [1, 1] },
      ] },
    }, course.outlines[0]);
    expect(output.type === "slide" && output.content.elements).toHaveLength(1);
    expect(() => validateSceneOutput({
      ...validSlide,
      content: { elements: [{ type: "image", left: 0, top: 0, width: 100, height: 100 }] },
    }, course.outlines[0])).toThrowError(InvalidSceneError);
  });

  it("slide 使用独立的较大输出预算", async () => {
    const course = createFixtureCourse("场景预算测试", 3);
    let capturedBudget = 0;
    const adapter: AIAdapter = {
      async generateText(input) {
        capturedBudget = input.maxOutputTokens;
        return { text: JSON.stringify(validSlide), provider: "mock", model: "budget-test" };
      },
    };
    await generateScene(adapter, {
      course, outline: course.outlines[0], requestId: "slide-budget", signal: new AbortController().signal,
    });
    expect(capturedBudget).toBe(SLIDE_MAX_OUTPUT_TOKENS);
  });

  it("mock 场景也经过解析、校验、装配和一次修复", async () => {
    const course = createFixtureCourse("场景修复测试", 3);
    const scene = await generateScene(new MockAIAdapter(["{}", JSON.stringify(validSlide)]), {
      course,
      outline: course.outlines[0],
      requestId: "scene-repair-request",
      signal: new AbortController().signal,
    });
    expect(scene.generation).toMatchObject({ repaired: true, upstreamCalls: 2, requestId: "scene-repair-request" });
  });

  it.each([
    (json: string) => json.replace(']},"narrationSegments"', '],"narrationSegments"'),
    (json: string) => json.replaceAll('"targetRefs":', 'targetRefs":'),
  ])("修复模型实际出现的幻灯片 JSON 标点错误，保持讲稿和焦点", async (damage) => {
    const course = createFixtureCourse("幻灯片标点恢复", 4);
    const { narration, content, summary } = validSlide;
    const raw = JSON.stringify({
      type: "slide",
      content: { elements: [{ ...content.elements[0], ref: "title" }] },
      narrationSegments: [
        { text: narration, targetRefs: ["title"] },
        { text: "观察标题并回顾本页目标。", targetRefs: ["title"] },
      ],
      summary,
    });
    const broken = damage(raw);
    expect(broken).not.toBe(raw);
    const scene = await generateScene(new MockAIAdapter([broken]), {
      course, outline: course.outlines[0], requestId: "slide-json-recovery", signal: new AbortController().signal,
    });
    expect(scene.generation).toMatchObject({ repaired: false, upstreamCalls: 1 });
    expect(scene.actions).toMatchObject([
      { text: narration, focusElementIds: [expect.any(String)] },
      { text: "观察标题并回顾本页目标。", focusElementIds: [expect.any(String)] },
    ]);
  });

  it("截断正文进入一次精简修复，场景修复沿用关闭思考的配置", async () => {
    const course = createFixtureCourse("截断场景修复", 4);
    const requests: Parameters<AIAdapter["generateText"]>[0][] = [];
    const adapter: AIAdapter = {
      async generateText(input) {
        requests.push(input);
        return input.stage === "scene"
          ? { text: "不应续写的截断正文", finishReason: "length", provider: "deepseek", model: "test" }
          : { text: JSON.stringify(validSlide), finishReason: "stop", provider: "deepseek", model: "test" };
      },
    };
    const scene = await generateScene(adapter, {
      course, outline: course.outlines[0], requestId: "scene-length", signal: new AbortController().signal,
    });
    expect(scene.generation).toMatchObject({ repaired: true, upstreamCalls: 2 });
    expect(requests).toMatchObject([{ stage: "scene", disableThinking: true }, { stage: "repair", disableThinking: true }]);
    expect(requests[1].userPrompt).toContain("重新生成精简的完整页面");
    expect(requests[1].userPrompt).not.toContain("不应续写的截断正文");
  });

  it("场景首次返回空 content 时在预算内恢复", async () => {
    const course = createFixtureCourse("场景远端恢复测试", 3);
    let calls = 0;
    const adapter: AIAdapter = {
      async generateText() {
        calls += 1;
        if (calls === 1) {
          throw new AIAdapterError("AI_UPSTREAM_ERROR", "模型服务本次没有返回可用内容", true, {
            diagnostics: { providerStatus: 200, responseKind: "empty_content", responseBytes: 80 },
          });
        }
        return { text: JSON.stringify(validSlide), provider: "deepseek", model: "test" };
      },
    };

    const scene = await generateScene(adapter, {
      course,
      outline: course.outlines[0],
      requestId: "scene-upstream-retry",
      signal: new AbortController().signal,
    });

    expect(scene.generation).toMatchObject({ provider: "deepseek", upstreamCalls: 2, repaired: false });
  });

  it("末测首次生成 1/4 顽固失败时自动缩减为 3 题并同步 slots，3 题下不再缩减", async () => {
    const repository = new InMemoryCourseRepository();
    const base = createFixtureCourse("末测缩减测试", 4);
    const basePlan = getCourseAssessmentPlan(base)!;
    expect(basePlan.slots).toHaveLength(4);
    let course = await repository.create(base);
    const mockSlides = new MockAIAdapter();
    for (const outline of course.outlines) {
      if (outline.type !== "quiz") {
        course = await new SceneGenerationService(repository, mockSlides).generate(course.id, outline.id, course.revision, `s-${outline.order}`);
      }
    }

    const qItem = (prompt: string) => ({
      type: "single_choice",
      prompt,
      options: ["对", "错", "无关"],
      correctOptionIndexes: [0],
      explanation: "解析",
      hint: "提示",
      reasons: ["对", "错", "无关"],
    });
    const badPointName = basePlan.points.find((p) => p.id === basePlan.slots[3])!.name;
    let seq = 0;
    const shrinkAdapter: AIAdapter = {
      async generateText(input) {
        if (input.systemPrompt.includes("独立解答")) {
          const parsed = JSON.parse(input.userPrompt.slice(input.userPrompt.indexOf("\n题目：") + 4)) as Array<{ prompt: string }>;
          return {
            provider: "deepseek",
            model: "fixture",
            text: JSON.stringify({
              answers: parsed.map((item) => (item.prompt.includes("顽固") ? [1] : [0])),
              issues: parsed.map(() => ""),
            }),
          };
        }
        const match = input.userPrompt.match(/\n任务 JSON：(\[[\s\S]*?\])\n要求：/);
        const tasks = JSON.parse(match![1]) as Array<{ name: string }>;
        return {
          provider: "deepseek",
          model: "fixture",
          text: JSON.stringify({
            questions: tasks.map((t) => {
              seq += 1;
              return qItem(`${t.name === badPointName ? "顽固" : "正常"}-${seq}-${t.name}`);
            }),
          }),
        };
      },
    };

    const quizOutline = course.outlines.find((o) => o.type === "quiz")!;
    const ready = await new SceneGenerationService(repository, shrinkAdapter).generate(
      course.id,
      quizOutline.id,
      course.revision,
      "quiz-shrink",
    );
    expect(ready.status).toBe("ready");
    const savedQuiz = ready.scenes.find((s) => s.type === "quiz");
    if (!savedQuiz || savedQuiz.type !== "quiz") throw new Error("quiz missing");
    expect(savedQuiz.content.questions).toHaveLength(3);
    const updatedPlan = getCourseAssessmentPlan(ready)!;
    expect(updatedPlan.slots).toHaveLength(3);
    expect(updatedPlan.mapVersion).toBe(basePlan.mapVersion);

    // 修订已有末测（replaceReadyScene）不允许缩减，2/3 通过仍报错并保留原 3 题末测
    const nextBadName = updatedPlan.points.find((p) => p.id === updatedPlan.slots[0])!.name;
    const reviseFailAdapter: AIAdapter = {
      async generateText(input) {
        if (input.systemPrompt.includes("独立解答")) {
          const parsed = JSON.parse(input.userPrompt.slice(input.userPrompt.indexOf("\n题目：") + 4)) as Array<{ prompt: string }>;
          return {
            provider: "deepseek",
            model: "fixture",
            text: JSON.stringify({
              answers: parsed.map((item) => (item.prompt.includes("顽固") ? [1] : [0])),
              issues: parsed.map(() => ""),
            }),
          };
        }
        const match = input.userPrompt.match(/\n任务 JSON：(\[[\s\S]*?\])\n要求：/);
        const tasks = JSON.parse(match![1]) as Array<{ name: string }>;
        return {
          provider: "deepseek",
          model: "fixture",
          text: JSON.stringify({
            questions: tasks.map((t, idx) => qItem(`${t.name === nextBadName ? "顽固" : "新题"}-${Date.now()}-${idx}`)),
          }),
        };
      },
    };
    await expect(
      new SceneGenerationService(repository, reviseFailAdapter).revise(ready.id, quizOutline.id, ready.revision, "revise-no-shrink", {
        instruction: "换一套题",
        confirmQuizUpdate: true,
      }),
    ).rejects.toThrow();
    const afterReviseFail = (await repository.get(ready.id))!;
    const keptQuiz = afterReviseFail.scenes.find((s) => s.type === "quiz");
    expect(keptQuiz?.type === "quiz" && keptQuiz.content.questions).toHaveLength(3);

    // 原计划本来就是 3 题时，即使通过 2 题也不能缩减到 2 题
    const threeBase = createFixtureCourse("3题底线", 4);
    const threePlan = getCourseAssessmentPlan(threeBase)!;
    const threeQuizOutline = threeBase.outlines.find((o) => o.type === "quiz")!;
    threeQuizOutline.assessmentPlan = { ...threePlan, slots: makePlanSlots(threePlan.kcs, threePlan.points, 3) };
    let threeCourse = await repository.create(threeBase);
    for (const outline of threeCourse.outlines) {
      if (outline.type !== "quiz") {
        threeCourse = await new SceneGenerationService(repository, mockSlides).generate(threeCourse.id, outline.id, threeCourse.revision, `t-${outline.order}`);
      }
    }
    const threeBadName = threePlan.points.find((p) => p.id === threeQuizOutline.assessmentPlan!.slots[0])!.name;
    await expect(
      new SceneGenerationService(repository, {
        async generateText(input) {
          if (input.systemPrompt.includes("独立解答")) {
            const parsed = JSON.parse(input.userPrompt.slice(input.userPrompt.indexOf("\n题目：") + 4)) as Array<{ prompt: string }>;
            return {
              provider: "deepseek",
              model: "fixture",
              text: JSON.stringify({ answers: parsed.map((item) => (item.prompt.includes("顽固") ? [1] : [0])), issues: parsed.map(() => "") }),
            };
          }
          const match = input.userPrompt.match(/\n任务 JSON：(\[[\s\S]*?\])\n要求：/);
          const tasks = JSON.parse(match![1]) as Array<{ name: string }>;
          return {
            provider: "deepseek",
            model: "fixture",
            text: JSON.stringify({
              questions: tasks.map((t, idx) => qItem(`${t.name === threeBadName ? "顽固" : "正常"}-${Date.now()}-${idx}`)),
            }),
          };
        },
      }).generate(threeCourse.id, threeQuizOutline.id, threeCourse.revision, "three-floor"),
    ).rejects.toThrow();
  });
});
