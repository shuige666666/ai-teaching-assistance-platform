import { randomUUID } from "node:crypto";
import { CourseSchema, SceneSchema, type Course } from "@/lib/domain/schemas";
import { EditQuizSceneInputSchema, type EditQuizSceneInput } from "@/lib/domain/quiz-edit";
import { buildQuizQuestions } from "@/lib/domain/quiz-question-builder";
import { CourseConflictError, type CourseRepository } from "@/lib/repository/course-repository";
import type { QuizSessionRepository } from "@/lib/repository/quiz-session-repository";
import { SceneApplicationError } from "./scene-generation-service";

export class QuizEditingService {
  constructor(
    private readonly repository: CourseRepository,
    private readonly now: () => number = Date.now,
    private readonly sessions?: QuizSessionRepository,
  ) {}

  /** 发布人工调整后的题组，保留未改题目版本并支持对旧题及历史版本补做撤回。 */
  async edit(courseId: string, outlineId: string, input: EditQuizSceneInput): Promise<Course> {
    const parsed = EditQuizSceneInputSchema.parse(input);
    const current = await this.repository.get(courseId);
    if (!current) throw new SceneApplicationError("COURSE_NOT_FOUND", "课程不存在");
    if (current.revision !== parsed.expectedRevision) throw new CourseConflictError();
    const outline = current.outlines.find((item) => item.id === outlineId);
    if (!outline) throw new SceneApplicationError("OUTLINE_NOT_FOUND", "场景大纲不存在");
    const oldScene = current.scenes.find((item) => item.outlineId === outlineId);
    const progress = current.sceneProgress.find((item) => item.outlineId === outlineId);
    if (outline.type !== "quiz" || oldScene?.type !== "quiz" || progress?.status !== "ready") {
      throw new SceneApplicationError("INVALID_COURSE_STATE", "只能手动编辑已经保存的 ready 测验场景");
    }
    if (current.activeOperation || !["ready", "partial_failed"].includes(current.status)) {
      throw new SceneApplicationError("INVALID_COURSE_STATE", "课程已有生成操作，请稍后刷新重试");
    }

    if (parsed.questions.length !== oldScene.content.questions.length) {
      throw new SceneApplicationError("INVALID_COURSE_STATE", "末测须保留计划题量");
    }
    const now = Math.max(this.now(), current.updatedAt);
    const replacement = SceneSchema.parse({
      ...oldScene,
      id: randomUUID(),
      content: { type: "quiz", questions: buildQuizQuestions(parsed.questions, oldScene.content) },
      createdAt: now,
      updatedAt: now,
    });

    const withdrawQuestionIds = [...new Set(parsed.withdrawQuestionIds)];
    const activeIds = new Set(replacement.type === "quiz" ? replacement.content.questions.map((q) => q.id) : []);
    const oldIds = new Set(oldScene.content.questions.map((q) => q.id));
    for (const id of withdrawQuestionIds) {
      if (activeIds.has(id)) {
        throw new SceneApplicationError("INVALID_COURSE_STATE", "撤回旧题前，请先修改该题的题干、选项或正确答案");
      }
      if (!oldIds.has(id) && !(await this.sessions?.hasQuestionInHistory(courseId, id))) {
        throw new SceneApplicationError("INVALID_COURSE_STATE", "只能撤回本课测验曾经使用过的题目版本");
      }
    }

    return this.repository.save(
      CourseSchema.parse({
        ...current,
        scenes: current.scenes.map((scene) => (scene.outlineId === outlineId ? replacement : scene)),
        updatedAt: now,
      }),
      current.revision,
      { withdrawQuestionIds },
    );
  }
}
