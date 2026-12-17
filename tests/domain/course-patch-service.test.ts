import { describe, expect, it } from "vitest";
import { CoursePatchService } from "@/lib/application/course-patch-service";
import { getCourseAssessmentPlan } from "@/lib/domain/assessment";
import { createFixtureCourse, materializeFixtureCourse } from "@/lib/domain/fixture";
import { InMemoryCourseRepository } from "@/lib/repository/in-memory-course-repository";

async function setup() {
  const repository = new InMemoryCourseRepository();
  const course = materializeFixtureCourse(createFixtureCourse("原子补丁测试", 4));
  await repository.create(course);
  return { repository, course, service: new CoursePatchService(repository, () => course.updatedAt + 10) };
}

describe("CoursePatchService", () => {
  it("用最小字符串补丁一次保存并保留场景身份", async () => {
    const { repository, course, service } = await setup();
    const scene = course.scenes[0];
    if (scene.type !== "slide") throw new Error("fixture");
    const index = scene.content.canvas.elements.findIndex((element) => element.type === "text" && element.content.includes("核心关系"));
    const prepared = await service.prepareScenePatch(course.id, {
      sceneId: scene.id,
      expectedRevision: course.revision,
      intent: "突出关键结论",
      operations: [{ op: "str_replace", path: `/content/canvas/elements/${index}/content`, oldText: "核心关系", newText: "关键结论" }],
    });
    expect(prepared.quizQuestionsChanged).toBe(false);
    const result = await service.commitPrepared(prepared);
    const saved = await repository.get(course.id);
    expect(result.afterRevision).toBe(course.revision + 1);
    expect(saved?.scenes[0].id).toBe(scene.id);
    expect(JSON.stringify(saved?.scenes[0].content)).toContain("关键结论");
  });

  it("任一 operation 失败时不留下部分修改", async () => {
    const { repository, course, service } = await setup();
    const scene = course.scenes[0];
    await expect(service.prepareScenePatch(course.id, {
      sceneId: scene.id,
      expectedRevision: course.revision,
      intent: "原子失败",
      operations: [
        { op: "set", path: "/actions/0/text", value: "这一步不应落库" },
        { op: "set", path: "/content/not-found", value: "x" },
      ],
    })).rejects.toThrow("路径不存在");
    expect((await repository.get(course.id))?.revision).toBe(course.revision);
    expect((await repository.get(course.id))?.scenes[0].actions[0]).toEqual(scene.actions[0]);
  });

  it("quiz 题目变化进入确认，提交后 Scene ID 保持且题目 ID 重建", async () => {
    const { repository, course, service } = await setup();
    const scene = course.scenes.find((item) => item.type === "quiz");
    if (!scene || scene.type !== "quiz") throw new Error("fixture");
    const oldQuestionId = scene.content.questions[0].id;
    const prepared = await service.prepareScenePatch(course.id, {
      sceneId: scene.id,
      expectedRevision: course.revision,
      intent: "缩短题干",
      operations: [{ op: "str_replace", path: "/content/questions/0/prompt", oldText: "下列判断正确的是", newText: "说法正确的是" }],
    });
    expect(prepared.quizQuestionsChanged).toBe(true);
    await service.commitPrepared(prepared);
    const savedScene = (await repository.get(course.id))?.scenes.find((item) => item.id === scene.id);
    expect(savedScene?.id).toBe(scene.id);
    expect(savedScene?.type === "quiz" && savedScene.content.questions[0].id).not.toBe(oldQuestionId);
  });

  it("拒绝修改末测固定 actions 与系统字段；仅改解析保留题号，slide 旁白不触发题目确认", async () => {
    const { course, service } = await setup();
    const quizScene = course.scenes.find((item) => item.type === "quiz");
    const slideScene = course.scenes.find((item) => item.type === "slide");
    if (!quizScene || quizScene.type !== "quiz" || !slideScene) throw new Error("fixture");
    await expect(service.prepareScenePatch(course.id, {
      sceneId: quizScene.id,
      expectedRevision: course.revision,
      intent: "调整旁白",
      operations: [{ op: "set", path: "/actions/0/text", value: "请先阅读题干，再选择答案。" }],
    })).rejects.toThrow("末测引导语由系统固定维护");
    await expect(service.prepareScenePatch(course.id, {
      sceneId: quizScene.id,
      expectedRevision: course.revision,
      intent: "越权改知识点",
      operations: [{ op: "set", path: "/content/questions/0/task/kc/name", value: "新名称" }],
    })).rejects.toThrow("题目知识点与版本标识由系统维护");
    const slidePatch = await service.prepareScenePatch(course.id, {
      sceneId: slideScene.id,
      expectedRevision: course.revision,
      intent: "微调讲解旁白",
      operations: [{ op: "set", path: "/actions/0/text", value: "我们先看本页核心定义。" }],
    });
    expect(slidePatch.quizQuestionsChanged).toBe(false);
    const explainPatch = await service.prepareScenePatch(course.id, {
      sceneId: quizScene.id,
      expectedRevision: course.revision,
      intent: "补充解析",
      operations: [{ op: "set", path: "/content/questions/0/explanation", value: "围绕核心前提逐项排除即可。" }],
    });
    expect(explainPatch.candidateScene.type === "quiz" && explainPatch.candidateScene.content.questions[0].id).toBe(quizScene.content.questions[0].id);
  });

  it("patch_stage 支持将 4 题末测减为 3 题并同步 slots、摘要与引导语，低于 3 题仍拒绝", async () => {
    const { repository, course, service } = await setup();
    const quizScene = course.scenes.find((item) => item.type === "quiz");
    if (!quizScene || quizScene.type !== "quiz") throw new Error("fixture");
    const oldPlan = getCourseAssessmentPlan(course)!;
    expect(quizScene.content.questions).toHaveLength(4);

    const prepared = await service.prepareScenePatch(course.id, {
      sceneId: quizScene.id,
      expectedRevision: course.revision,
      intent: "删除第 2 题精简为 3 道末测",
      operations: [{ op: "remove", path: "/content/questions/1" }],
    });
    expect(prepared.quizQuestionsChanged).toBe(true);
    await service.commitPrepared(prepared);

    const saved = (await repository.get(course.id))!;
    const savedQuiz = saved.scenes.find((item) => item.id === quizScene.id);
    if (!savedQuiz || savedQuiz.type !== "quiz") throw new Error("saved quiz missing");
    expect(savedQuiz.content.questions).toHaveLength(3);
    expect(savedQuiz.content.questions.map((q) => q.id)).toEqual([
      quizScene.content.questions[0].id,
      quizScene.content.questions[2].id,
      quizScene.content.questions[3].id,
    ]);
    expect(savedQuiz.content.questions.map((q) => q.itemId)).toEqual([
      quizScene.content.questions[0].itemId,
      quizScene.content.questions[2].itemId,
      quizScene.content.questions[3].itemId,
    ]);
    expect(savedQuiz.summary).toBe("课程测验，共 3 题");
    expect(savedQuiz.actions[0].type === "speech" && savedQuiz.actions[0].text).toContain("共 3 道题");

    const nextPlan = getCourseAssessmentPlan(saved)!;
    expect(nextPlan.mapVersion).toBe(oldPlan.mapVersion);
    expect(nextPlan.slots).toEqual([
      quizScene.content.questions[0].task.point.id,
      quizScene.content.questions[2].task.point.id,
      quizScene.content.questions[3].task.point.id,
    ]);

    await expect(
      service.prepareScenePatch(course.id, {
        sceneId: quizScene.id,
        expectedRevision: saved.revision,
        intent: "尝试删到低于3题",
        operations: [{ op: "remove", path: "/content/questions/0" }],
      }),
    ).rejects.toThrow();
  });
});

