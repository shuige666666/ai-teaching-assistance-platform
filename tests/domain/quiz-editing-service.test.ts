import { describe, expect, it } from "vitest";
import { QuizEditingService } from "@/lib/application/quiz-editing-service";
import { createFixtureCourse, materializeFixtureCourse } from "@/lib/domain/fixture";
import { EditQuizSceneInputSchema } from "@/lib/domain/quiz-edit";
import { toEditableQuizQuestions } from "@/lib/domain/quiz-question-builder";
import { InMemoryCourseRepository } from "@/lib/repository/in-memory-course-repository";
import { CourseConflictError } from "@/lib/repository/course-repository";

function sampleQuestions() {
  return [
    {
      type: "multiple_choice" as const,
      prompt: "哪些属于 ACID？",
      options: ["原子性", "一致性", "随机性"],
      correctOptionIndexes: [0, 1],
      explanation: "原子性与一致性属于 ACID。",
    },
    {
      type: "single_choice" as const,
      prompt: "提交事务后修改为何不会丢失？",
      options: ["持久性保障", "随机回滚", "忽略日志"],
      correctOptionIndexes: [0],
      explanation: "持久性确保已提交事务写入持久存储。",
    },
    {
      type: "single_choice" as const,
      prompt: "事务执行失败时如何恢复一致状态？",
      options: ["通过回滚恢复", "直接保留半成品", "关闭检查"],
      correctOptionIndexes: [0],
      explanation: "原子性要求失败时回滚到事务前状态。",
    },
    {
      type: "single_choice" as const,
      prompt: "并发事务之间互不干扰由哪项特性保证？",
      options: ["隔离性", "任意覆盖", "延迟丢弃"],
      correctOptionIndexes: [0],
      explanation: "隔离性确保并发事务彼此隔离执行。",
    },
  ];
}

describe("QuizEditingService", () => {
  it("不调用模型即可把人工题目装配为新 Quiz Scene 并支持历史补撤回", async () => {
    const repository = new InMemoryCourseRepository();
    const course = await repository.create(materializeFixtureCourse(createFixtureCourse("人工编辑测验", 4)));
    const oldQuiz = course.scenes.find((scene) => scene.type === "quiz");
    if (!oldQuiz || oldQuiz.type !== "quiz") throw new Error("fixture quiz missing");
    const editable = toEditableQuizQuestions(oldQuiz.content);
    editable[0] = {
      type: "multiple_choice",
      prompt: "哪些属于 ACID？",
      options: ["原子性", "一致性", "随机性"],
      correctOptionIndexes: [0, 1],
      explanation: "原子性与一致性属于 ACID。",
    };
    const next = await new QuizEditingService(repository, () => 987654).edit(course.id, oldQuiz.outlineId, {
      expectedRevision: course.revision,
      confirmQuizUpdate: true,
      questions: editable,
      withdrawQuestionIds: [oldQuiz.content.questions[0].id],
    });
    const quiz = next.scenes.find((scene) => scene.outlineId === oldQuiz.outlineId);
    if (!quiz || quiz.type !== "quiz") throw new Error("edited quiz missing");
    expect(next.revision).toBe(course.revision + 1);
    expect(quiz.id).not.toBe(oldQuiz.id);
    expect(quiz.content.questions[1].id).toBe(oldQuiz.content.questions[1].id);
    expect(quiz.content.questions[0]).toMatchObject({ type: "multiple_choice", prompt: "哪些属于 ACID？" });
    expect(quiz.content.questions[0].correctOptionIds).toEqual(
      quiz.content.questions[0].options.slice(0, 2).map((option) => option.id),
    );
    expect(repository.listWithdrawals(course.id).has(oldQuiz.content.questions[0].id)).toBe(true);
    expect(next.scenes.filter((scene) => scene.outlineId !== oldQuiz.outlineId)).toEqual(
      course.scenes.filter((scene) => scene.outlineId !== oldQuiz.outlineId),
    );
  });

  it("拒绝未确认清理、非法多选答案和过期版本", async () => {
    expect(
      EditQuizSceneInputSchema.safeParse({ expectedRevision: 1, confirmQuizUpdate: false, questions: [] }).success,
    ).toBe(false);
    expect(
      EditQuizSceneInputSchema.safeParse({
        expectedRevision: 1,
        confirmQuizUpdate: true,
        questions: [
          {
            type: "multiple_choice",
            prompt: "题目",
            options: ["A", "B"],
            correctOptionIndexes: [0],
            explanation: "解析",
          },
          ...sampleQuestions().slice(1),
        ],
      }).success,
    ).toBe(false);
    const repository = new InMemoryCourseRepository();
    const course = await repository.create(materializeFixtureCourse(createFixtureCourse("版本冲突", 4)));
    const quiz = course.scenes.find((scene) => scene.type === "quiz")!;
    await expect(
      new QuizEditingService(repository).edit(course.id, quiz.outlineId, {
        expectedRevision: course.revision + 1,
        confirmQuizUpdate: true,
        questions: sampleQuestions(),
      }),
    ).rejects.toBeInstanceOf(CourseConflictError);
  });
});
