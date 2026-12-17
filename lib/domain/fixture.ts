import { randomUUID } from "node:crypto";
import { getCourseAssessmentPlan, makePlanSlots, planTasksFromSlots, type AssessmentPlan } from "./assessment";
import type { Course, GenerationMetadata, Scene, SceneOutline } from "./schemas";
import { CourseSchema, CURRENT_SCHEMA_VERSION } from "./schemas";
import { createProvisionalCourseBrief, type CourseBriefOverrides } from "./course-brief";

/** 从原始课程描述派生草稿标题；完整描述仍保存在 topic，不能因标题上限丢失。 */
function deriveDraftTitle(topic: string, maxLength: number = 120) {
  let title = "";
  for (const character of topic) {
    if ((title + character).length > maxLength) break;
    title += character;
  }
  return title;
}

/** 创建尚未调用模型的课程草稿，并记录用户显式设置和默认值的来源。 */
export function createCourseDraft(topic: string, requestedSceneCount: number, briefOverrides: CourseBriefOverrides = {}): Course {
  const normalizedTopic = topic.trim();
  const parsedCount = Math.min(8, Math.max(4, Math.trunc(requestedSceneCount)));
  const now = Date.now();
  const { brief, resolution } = createProvisionalCourseBrief(normalizedTopic, briefOverrides);
  return CourseSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: randomUUID(),
    topic: normalizedTopic,
    title: deriveDraftTitle(normalizedTopic),
    requestedSceneCount: parsedCount,
    status: "draft",
    revision: 0,
    brief,
    briefResolution: resolution,
    outlines: [],
    scenes: [],
    sceneProgress: [],
    createdAt: now,
    updatedAt: now,
  });
}

function mockMetadata(now: number): GenerationMetadata {
  return { provider: "mock", model: "fixture-v1", promptVersion: "m1-fixture", requestId: randomUUID(), durationMs: 0, upstreamCalls: 0, repaired: false, generatedAt: now };
}

/** 创建仅包含已确认大纲的固定课程，模拟真实管线进入场景生成前的边界。 */
export function createFixtureCourse(topic: string, requestedSceneCount: number): Course {
  const normalizedTopic = topic.trim();
  const parsedCount = Math.min(8, Math.max(4, Math.trunc(requestedSceneCount)));
  const now = Date.now();
  const titles = ["建立问题地图", "拆解核心机制", "连接工程实践", "分析边界条件", "整合应用路径", "拓展典型案例", "形成复习闭环", "检验关键理解"];
  const teachingCount = parsedCount - 1;
  const teachingOutlines: SceneOutline[] = Array.from({ length: teachingCount }, (_, index) => {
    const role: SceneOutline["role"] =
      index === 0
        ? "hook"
        : index === 1
          ? "mechanism"
          : index === teachingCount - 1 && teachingCount >= 3
            ? "summary"
            : "worked_example";
    return {
      id: randomUUID(),
      type: "slide",
      role,
      title: titles[index],
      order: index + 1,
      estimatedMinutes: 5,
      teachingObjective: `理解“${normalizedTopic}”的第 ${index + 1} 个学习层次，并能说明其作用。`,
      keyPoints: [`${normalizedTopic}的核心概念`, "概念之间的因果关系", "工程中的使用边界"],
    };
  });

  const kcs = [
    { id: randomUUID(), name: `${normalizedTopic}核心概念`, description: "区分核心定义与基本前提", status: "confirmed" as const },
    { id: randomUUID(), name: `${normalizedTopic}运行机制`, description: "掌握关键步骤与状态转换", status: "confirmed" as const },
    { id: randomUUID(), name: `${normalizedTopic}应用边界`, description: "识别适用条件与常见误区", status: "confirmed" as const },
  ];
  const points = [
    { id: randomUUID(), kcId: kcs[0].id, name: "核心概念与前置条件", outlineId: teachingOutlines[0].id },
    { id: randomUUID(), kcId: kcs[1].id, name: "关键机制与因果链条", outlineId: teachingOutlines[1].id },
    { id: randomUUID(), kcId: kcs[2].id, name: "工程使用边界判断", outlineId: teachingOutlines[Math.min(2, teachingCount - 1)].id },
    { id: randomUUID(), kcId: kcs[2].id, name: "常见误区与反例识别", outlineId: teachingOutlines[teachingCount - 1].id },
  ];
  const assessmentPlan: AssessmentPlan = {
    mapVersion: randomUUID(),
    kcs,
    points,
    slots: makePlanSlots(kcs, points, 4),
  };

  const quizOutline: SceneOutline = {
    id: randomUUID(),
    type: "quiz",
    role: "assessment",
    title: "检验关键理解",
    order: parsedCount,
    estimatedMinutes: 3,
    teachingObjective: `通过测验检查对“${normalizedTopic}”核心概念与使用边界的掌握。`,
    keyPoints: ["核心概念辨析", "应用边界判断"],
    assessmentFocus: `检查学习者能否辨析“${normalizedTopic}”的核心概念与常见误区。`,
    assessmentPlan,
  };
  const outlines = [...teachingOutlines, quizOutline];
  const courseId = randomUUID();
  const provisional = createProvisionalCourseBrief(normalizedTopic);
  return CourseSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: courseId,
    topic: normalizedTopic,
    title: `${normalizedTopic}：从概念到实践`,
    requestedSceneCount: parsedCount,
    brief: provisional.brief,
    briefResolution: { ...provisional.resolution, status: "resolved", resolvedAt: new Date(now).toISOString() },
    status: "outline_ready",
    revision: 0,
    outlines,
    scenes: [],
    sceneProgress: outlines.map((outline) => ({ outlineId: outline.id, status: "pending", attempts: 0, updatedAt: now })),
    outlineGeneration: mockMetadata(now),
    createdAt: now,
    updatedAt: now,
  });
}

function createSlideScene(course: Course, outline: SceneOutline, now: number): Scene {
  const isCodeScene = outline.order === 2;
  return {
    id: randomUUID(), courseId: course.id, outlineId: outline.id, type: "slide", title: outline.title,
    summary: `本场景围绕${outline.title}组织“${course.topic}”的固定教学内容。`, order: outline.order,
    content: {
      type: "slide",
      canvas: {
        id: randomUUID(),
        viewportSize: 1000,
        viewportRatio: 0.5625,
        theme: {
          backgroundColor: "#ffffff",
          themeColors: ["#BF545D", "#143F59", "#498BA6", "#5CE3F2", "#14D9C5"],
          fontColor: "#143F59",
          fontName: "Microsoft YaHei",
          outline: { color: "#BF545D", width: 2, style: "solid" },
        },
        background: { type: "solid", color: "#F3FAFB" },
        elements: [
          { id: randomUUID(), type: "shape", left: 56, top: 48, width: 10, height: 72, rotate: 0, path: "M 0 0 L 1 0 L 1 1 L 0 1 Z", viewBox: [1, 1], fill: "#BF545D", fixedRatio: false },
          { id: randomUUID(), type: "text", left: 82, top: 48, width: 850, height: 72, rotate: 0, content: `<p style="font-size:34px;font-weight:bold;color:#143F59">${outline.title}</p>`, defaultFontName: "Microsoft YaHei", defaultColor: "#143F59", textType: "title", vAlign: "middle" },
          { id: randomUUID(), type: "text", left: 82, top: 122, width: 820, height: 48, rotate: 0, content: `<p style="font-size:17px;color:#498BA6">第 ${String(outline.order).padStart(2, "0")} 场 · ${course.topic}</p>`, defaultFontName: "Microsoft YaHei", defaultColor: "#498BA6", textType: "subtitle" },
          { id: randomUUID(), type: "shape", left: 64, top: 192, width: 388, height: 222, rotate: 0, path: "M 0 0 L 1 0 L 1 1 L 0 1 Z", viewBox: [1, 1], fill: "#ffffff", fixedRatio: false, outline: { color: "#B7D0D7", width: 1, style: "solid" } },
          { id: randomUUID(), type: "text", left: 88, top: 214, width: 340, height: 170, rotate: 0, content: `<p style="font-size:18px;font-weight:bold;color:#BF545D">核心关系</p><p style="font-size:20px;color:#143F59">${outline.keyPoints.slice(0, 2).join(" · ")}</p>`, defaultFontName: "Microsoft YaHei", defaultColor: "#143F59", textType: "content", lineHeight: 1.5 },
          { id: randomUUID(), type: "line", left: 452, top: 304, width: 3, start: [0, 0], end: [64, 0], style: "solid", color: "#498BA6", points: ["", "arrow"] },
          ...(isCodeScene ? [{
            id: randomUUID(), type: "code" as const, left: 516, top: 192, width: 420, height: 222, rotate: 0,
            language: "typescript", fileName: "schema-boundary.ts", showLineNumbers: true, fontSize: 14,
            lines: [
              { id: randomUUID(), content: "const result = CourseSchema.safeParse(modelOutput);" },
              { id: randomUUID(), content: "if (!result.success) return { code: \"INVALID\" };" },
              { id: randomUUID(), content: "return render(result.data);" },
            ],
          }] : [
            { id: randomUUID(), type: "shape" as const, left: 516, top: 192, width: 420, height: 222, rotate: 0, path: "M 0 0 L 1 0 L 1 1 L 0 1 Z", viewBox: [1, 1] as [number, number], fill: "#E4FAF7", fixedRatio: false, outline: { color: "#B7D0D7", width: 1, style: "solid" as const } },
            { id: randomUUID(), type: "text" as const, left: 540, top: 214, width: 372, height: 170, rotate: 0, content: `<p style="font-size:18px;font-weight:bold;color:#498BA6">实践边界</p><p style="font-size:20px;color:#143F59">${outline.keyPoints.at(-1)}</p>`, defaultFontName: "Microsoft YaHei", defaultColor: "#143F59", textType: "content" as const, lineHeight: 1.5 },
          ]),
          { id: randomUUID(), type: "text", left: 82, top: 452, width: 850, height: 54, rotate: 0, content: "<p style=\"font-size:18px;color:#143F59\"><strong>学习提示：</strong>先解释问题，再追踪机制，最后确认使用边界。</p>", defaultFontName: "Microsoft YaHei", defaultColor: "#143F59", textType: "notes", vAlign: "middle" },
        ],
      },
    },
    actions: [
      { id: randomUUID(), type: "speech", text: `现在进入${outline.title}。这一场将帮助你理解：${outline.teachingObjective}` },
      { id: randomUUID(), type: "pause", reason: "timed", durationMs: 1200 },
    ],
    generation: mockMetadata(now), createdAt: now, updatedAt: now,
  };
}

function createQuizScene(course: Course, outline: SceneOutline, now: number): Scene {
  const plan = getCourseAssessmentPlan(course);
  if (!plan) throw new Error("v7 fixture quiz outline missing assessmentPlan");
  const tasks = planTasksFromSlots(plan, plan.slots);
  const questions = tasks.map((task, index) => {
    const id = randomUUID();
    const multi = index === 1;
    const o1 = { id: randomUUID(), label: multi ? "校验模型输出的数据结构" : `第 ${index + 1} 题正确结论：紧扣“${task.point.name}”` };
    const o2 = { id: randomUUID(), label: multi ? "保存前检查领域与知识点约束" : "脱离前置条件直接套用" };
    const o3 = { id: randomUUID(), label: multi ? "接口成功后跳过任何验证" : "忽略实际适用边界" };
    return {
      id,
      itemId: id,
      type: multi ? ("multiple_choice" as const) : ("single_choice" as const),
      prompt: `【${task.action}】关于“${course.topic}”中的“${task.point.name}”（第 ${index + 1} 题），下列判断正确的是？`,
      options: [o1, o2, o3],
      correctOptionIds: multi ? [o1.id, o2.id] : [o1.id],
      explanation: `围绕“${task.kc.name}”下的“${task.point.name}”核对条件，才能得到准确结论。`,
      task: {
        ...task,
        hint: `先回忆“${task.point.name}”的适用条件。`,
        reasons: [
          multi ? "结构校验保障数据合法" : "符合前提条件与因果关系",
          multi ? "领域约束确保归属一致" : "未核对前置条件容易出错",
          multi ? "跳过验证会引入错误数据" : "忽略边界会导致误判",
        ],
      },
    };
  });
  return {
    id: randomUUID(),
    courseId: course.id,
    outlineId: outline.id,
    type: "quiz",
    title: outline.title,
    summary: `课程测验，共 ${questions.length} 题`,
    order: outline.order,
    content: { type: "quiz", questions },
    actions: [
      { id: randomUUID(), type: "speech", text: `共 ${questions.length} 道题，交卷前可修改答案，交卷后查看解析。` },
      { id: randomUUID(), type: "pause", reason: "learner" },
    ],
    generation: mockMetadata(now),
    createdAt: now,
    updatedAt: now,
  };
}

/** 将合法大纲装配成完整固定课程；模型接入前用它保持正式契约和数据库链路可运行。 */
export function materializeFixtureCourse(course: Course): Course {
  const now = Date.now();
  const scenes = course.outlines.map((outline) => outline.type === "quiz" ? createQuizScene(course, outline, now) : createSlideScene(course, outline, now));
  return CourseSchema.parse({
    ...course, status: "ready", scenes,
    sceneProgress: course.outlines.map((outline) => ({ outlineId: outline.id, status: "ready", attempts: 1, updatedAt: now })), updatedAt: now,
  });
}
