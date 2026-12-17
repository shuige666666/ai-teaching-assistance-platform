import { NextResponse } from "next/server";
import { z } from "zod";
import { mapOutlineError, readLimitedJson } from "@/lib/application/outline-api";
import { QuizEditingService } from "@/lib/application/quiz-editing-service";
import { generateSubset } from "@/lib/application/quiz-session-service";
import { EditQuizSceneInputSchema } from "@/lib/domain/quiz-edit";
import { toEditableQuizQuestions } from "@/lib/domain/quiz-question-builder";
import { resolveRequestId, startServerOperation } from "@/lib/observability/server-log";
import { getCourseRepository, getQuizSessionRepository } from "@/lib/repository";

const ReplaceQuestionInputSchema = z.object({
  revision: z.number().int().nonnegative(),
  index: z.number().int().nonnegative(),
}).strict();

/** 读取可补撤回的历史末测题目版本。 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ courseId: string; outlineId: string }> },
) {
  const { courseId, outlineId } = await context.params;
  const course = await getCourseRepository().get(courseId);
  const scene = course?.scenes.find((s) => s.outlineId === outlineId);
  if (!course || scene?.type !== "quiz") {
    return NextResponse.json({ error: "测验场景不存在" }, { status: 404 });
  }
  const activeIds = scene.content.questions.map((q) => q.id);
  const retired = await getQuizSessionRepository().listRetiredFinalQuestions(courseId, activeIds);
  return NextResponse.json({ retired }, { headers: { "Cache-Control": "private, no-store" } });
}

/** 单题换题仅返回草稿，教师确认后再整卷保存。 */
export async function POST(
  request: Request,
  context: { params: Promise<{ courseId: string; outlineId: string }> },
) {
  const requestId = resolveRequestId(request);
  const { courseId, outlineId } = await context.params;
  const operation = startServerOperation("quiz.replace", { requestId, courseId, outlineId, stage: "scene" });
  try {
    const body = ReplaceQuestionInputSchema.parse(await readLimitedJson(request));
    const course = await getCourseRepository().get(courseId);
    const scene = course?.scenes.find((s) => s.outlineId === outlineId);
    const progress = course?.sceneProgress.find((p) => p.outlineId === outlineId);
    if (!course || scene?.type !== "quiz" || progress?.status !== "ready") {
      return NextResponse.json({ error: "请刷新课程" }, { status: 409 });
    }
    if (body.revision !== course.revision || course.activeOperation || !["ready", "partial_failed"].includes(course.status)) {
      return NextResponse.json({ error: "课程状态已更新，请刷新后重试" }, { status: 409 });
    }
    const target = scene.content.questions[body.index];
    if (!target) {
      return NextResponse.json({ error: "题目不存在" }, { status: 404 });
    }
    const { questions, usage } = await generateSubset(
      course,
      [target.task],
      scene.content.questions.map((q) => q.prompt),
      false,
      request.signal,
      false,
    );
    operation.success({ model: usage.model, calls: usage.calls, repairs: usage.repairs, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
    return NextResponse.json({ question: toEditableQuizQuestions({ type: "quiz", questions })[0] });
  } catch (error) {
    operation.failure(error);
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return NextResponse.json({ error: "换题参数无效" }, { status: 400 });
    }
    return NextResponse.json({ error: "换题失败" }, { status: 502 });
  }
}

/** 保存人工编辑后的结构化题目；不调用模型，成功后返回新的 Quiz Scene。 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ courseId: string; outlineId: string }> },
) {
  const requestId = resolveRequestId(request);
  const { courseId, outlineId } = await context.params;
  const operation = startServerOperation("quiz.edit", { requestId, courseId, outlineId, stage: "scene" });
  try {
    const input = EditQuizSceneInputSchema.parse(await readLimitedJson(request));
    const course = await new QuizEditingService(
      getCourseRepository(),
      Date.now,
      getQuizSessionRepository(),
    ).edit(courseId, outlineId, input);
    const scene = course.scenes.find((item) => item.outlineId === outlineId)!;
    operation.success({ questionCount: scene.type === "quiz" ? scene.content.questions.length : 0 });
    return NextResponse.json({ success: true, data: { course, scene } });
  } catch (error) {
    operation.failure(error);
    const mapped = mapOutlineError(error, requestId);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
