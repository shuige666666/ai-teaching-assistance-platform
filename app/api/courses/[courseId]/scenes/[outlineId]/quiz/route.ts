import { generateSubset } from "@/lib/application/quiz-session-service";
import { toEditableQuizQuestions } from "@/lib/domain/quiz-question-builder";
import { NextResponse } from "next/server";
import { mapOutlineError, readLimitedJson } from "@/lib/application/outline-api";
import { QuizEditingService } from "@/lib/application/quiz-editing-service";
import { EditQuizSceneInputSchema } from "@/lib/domain/quiz-edit";
import { resolveRequestId, startServerOperation } from "@/lib/observability/server-log";
import { getCourseRepository } from "@/lib/repository";

/** 单题换题仅返回草稿，教师确认后再整卷保存。 */
export async function POST(
  request: Request,
  context: { params: Promise<{ courseId: string; outlineId: string }> },
) {
  const { courseId, outlineId } = await context.params;
  const course = await getCourseRepository().get(courseId);
  const body = await request.json().catch(() => null);
  const scene = course?.scenes.find((s) => s.outlineId === outlineId);
  if (
    !course ||
    course.schemaVersion !== 6 ||
    scene?.type !== "quiz" ||
    body?.revision !== course.revision ||
    !Number.isInteger(body.index)
  )
    return NextResponse.json({ error: "请刷新课程" }, { status: 409 });
  const task = scene.content.questions[body.index]?.task;
  if (!task) return NextResponse.json({ error: "题目不存在" }, { status: 404 });
  try {
    const { questions } = await generateSubset(
      course,
      [task],
      scene.content.questions.map((q) => q.prompt),
      false,
      request.signal,
      false,
    );
    return NextResponse.json({ question: toEditableQuizQuestions({ type: "quiz", questions })[0] });
  } catch {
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
    const course = await new QuizEditingService(getCourseRepository()).edit(courseId, outlineId, input);
    const scene = course.scenes.find((item) => item.outlineId === outlineId)!;
    operation.success({ questionCount: scene.type === "quiz" ? scene.content.questions.length : 0 });
    return NextResponse.json({ success: true, data: { course, scene } });
  } catch (error) {
    operation.failure(error);
    const mapped = mapOutlineError(error, requestId);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
