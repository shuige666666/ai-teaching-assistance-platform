import { randomUUID } from "node:crypto";
import { nextTaskAction } from "@/lib/domain/assessment";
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

  /** 发布人工调整后的题组（支持 3～5 题增删并同步 slots），保留未改题目版本并支持对旧题及历史版本补做撤回。 */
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
    const plan = outline.assessmentPlan;
    if (!plan) {
      throw new SceneApplicationError("INVALID_COURSE_STATE", "测验大纲缺少知识点与考点计划");
    }
    if (current.activeOperation || !["ready", "partial_failed"].includes(current.status)) {
      throw new SceneApplicationError("INVALID_COURSE_STATE", "课程已有生成操作，请稍后刷新重试");
    }

    const oldById = new Map(oldScene.content.questions.map((q) => [q.id, q]));
    const hasAnySourceId = parsed.questions.some((item) => item.sourceQuestionId !== undefined);
    const usedSourceIds = new Set<string>();
    const pointById = new Map(plan.points.map((pt) => [pt.id, pt]));
    const kcById = new Map(plan.kcs.map((kc) => [kc.id, kc]));

    const nextQuestions = parsed.questions.map((item, i) => {
      const { sourceQuestionId, pointId, ...editable } = item;
      let previous: (typeof oldScene.content.questions)[number] | undefined;
      if (sourceQuestionId !== undefined) {
        if (!oldById.has(sourceQuestionId) || usedSourceIds.has(sourceQuestionId)) {
          throw new SceneApplicationError("INVALID_COURSE_STATE", "题目来源标识无效或重复，请刷新后重试");
        }
        usedSourceIds.add(sourceQuestionId);
        previous = oldById.get(sourceQuestionId);
      } else if (!hasAnySourceId && parsed.questions.length === oldScene.content.questions.length) {
        previous = oldScene.content.questions[i];
      }

      if (previous) {
        return buildQuizQuestions([editable], { type: "quiz", questions: [previous] })[0];
      }

      const point = pointId ? pointById.get(pointId) : undefined;
      const kc = point ? kcById.get(point.kcId) : undefined;
      if (!point || !kc) {
        throw new SceneApplicationError("INVALID_COURSE_STATE", "新增题目必须选择本课有效的考点");
      }
      const [built] = buildQuizQuestions([editable]);
      return {
        ...built,
        itemId: built.id,
        task: {
          mapVersion: plan.mapVersion,
          kc: { id: kc.id, name: kc.name, status: kc.status },
          point,
          action: nextTaskAction("概念辨析", i),
          complexity: (i === 0 ? "基础" : i === parsed.questions.length - 1 ? "挑战" : "进阶") as
            | "基础"
            | "进阶"
            | "挑战",
          ...(editable.hint ? { hint: editable.hint } : {}),
          ...(editable.reasons ? { reasons: editable.reasons } : {}),
        },
      };
    });

    const now = Math.max(this.now(), current.updatedAt);
    const nextActions = oldScene.actions.map((action, idx) =>
      idx === 0 && action.type === "speech"
        ? { ...action, text: `共 ${nextQuestions.length} 道题，交卷前可修改答案，交卷后查看解析。` }
        : action,
    );
    const replacement = SceneSchema.parse({
      ...oldScene,
      id: randomUUID(),
      summary: `课程测验，共 ${nextQuestions.length} 题`,
      actions: nextActions,
      content: { type: "quiz", questions: nextQuestions },
      createdAt: now,
      updatedAt: now,
    });
    const nextOutlines = current.outlines.map((item) =>
      item.id === outlineId && item.assessmentPlan
        ? {
            ...item,
            assessmentPlan: {
              ...item.assessmentPlan,
              slots: nextQuestions.map((q) => q.task.point.id),
            },
          }
        : item,
    );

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
        outlines: nextOutlines,
        scenes: current.scenes.map((scene) => (scene.outlineId === outlineId ? replacement : scene)),
        updatedAt: now,
      }),
      current.revision,
      { withdrawQuestionIds },
    );
  }
}
