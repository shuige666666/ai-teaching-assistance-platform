import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildCurrentSceneSnapshot, CourseAgentQueryService, stripSlideRichText } from "@/lib/application/course-agent-query-service";
import { createFixtureCourse, materializeFixtureCourse } from "@/lib/domain/fixture";
import { CourseSchema } from "@/lib/domain/schemas";
import type { CourseMaterial } from "@/lib/materials/types";
import { InMemoryCourseRepository } from "@/lib/repository/in-memory-course-repository";

async function setup() {
  const repository = new InMemoryCourseRepository();
  const course = materializeFixtureCourse(createFixtureCourse("Agent 工具测试", 4));
  await repository.create(course);
  return { repository, course };
}

function sampleMaterial(courseId: string): CourseMaterial {
  return {
    id: randomUUID(),
    courseId,
    fileName: "网络实验.md",
    mimeType: "text/markdown",
    fileSize: 256,
    contentHash: "a".repeat(64),
    blocks: [
      { id: "blk-1", heading: "慢启动实验", text: "实验中的慢启动门限为 37 MSS，初始拥塞窗口为 3 MSS。" },
      { id: "blk-2", heading: "适用条件", text: "这些数值仅适用于当前模拟实验，不能当成固定协议默认值。" },
    ],
    warnings: [],
    createdAt: Date.now(),
  };
}

describe("CourseAgentQueryService", () => {
  it("列出稳定页面身份且不修改 revision", async () => {
    const { repository, course } = await setup();
    const result = await new CourseAgentQueryService(repository).listScenes(course.id);
    expect(result.courseRevision).toBe(course.revision);
    expect(result.scenes).toHaveLength(4);
    expect(result.scenes[0]).toMatchObject({ sceneId: course.scenes[0].id, order: 1, type: "slide" });
    expect((await repository.get(course.id))?.revision).toBe(course.revision);
  });

  it("source 分页并为当前类型返回结构说明，同时补齐 code/shape/line schema 示例", async () => {
    const { repository, course } = await setup();
    const service = new CourseAgentQueryService(repository);
    const result = await service.readStage(course.id, { path: `/scenes/${course.scenes[0].id}`, detail: "source", offset: 0 });
    expect(result).toMatchObject({ sceneId: course.scenes[0].id, offset: 0 });
    expect("content" in result && result.content).toContain('"canvas"');
    expect("structureGuide" in result && result.structureGuide).toContain("add_element");

    for (const kind of ["code", "shape", "line"] as const) {
      const schemaResult = await service.readStage(course.id, { schemaFor: kind });
      expect("schema" in schemaResult && schemaResult.schema).toMatchObject({ type: kind });
    }
  });

  it("在可见文本中去 HTML 标签并做跨标签字面量搜索", async () => {
    const { repository, course } = await setup();
    const slide = course.scenes[0];
    if (slide.type !== "slide") throw new Error("expected slide");
    const firstText = slide.content.canvas.elements.find((element) => element.type === "text");
    if (!firstText || firstText.type !== "text") throw new Error("expected text element");
    firstText.content = "<p><strong>慢启动</strong>阶段与&nbsp;拥塞避免</p>";
    await repository.save(CourseSchema.parse(course), course.revision);

    expect(stripSlideRichText("<p><strong>慢启动</strong>阶段</p>")).toBe("慢启动阶段");
    const service = new CourseAgentQueryService(repository);
    const result = await service.grepStage(course.id, "慢启动阶段");
    expect(result.matches.length).toBeGreaterThan(0);
    expect(result.matches[0].sceneId).toBe(slide.id);
    expect(result.matches[0].snippet).not.toContain("<strong>");
  });

  it("支持按当前页来源与关键词只读查阅参考材料", async () => {
    const { repository, course } = await setup();
    const service = new CourseAgentQueryService(repository);
    const empty = await service.readMaterials(course.id);
    expect(empty.hasMaterials).toBe(false);

    const material = sampleMaterial(course.id);
    const updated = CourseSchema.parse({
      ...course,
      scenes: course.scenes.map((scene, index) => index === 0 ? { ...scene, sourceBlockIds: ["blk-1"] } : scene),
    });
    await repository.save(updated, course.revision, { replaceMaterials: [material] });

    const overview = await service.readMaterials(course.id);
    expect(overview.hasMaterials).toBe(true);
    expect(overview.materials[0]).toMatchObject({ fileName: "网络实验.md", blockCount: 2 });

    const byScene = await service.readMaterials(course.id, { sceneId: course.scenes[0].id });
    expect(byScene.blocks).toHaveLength(1);
    expect(byScene.blocks[0]).toMatchObject({ blockId: "blk-1", heading: "慢启动实验" });

    const byQuery = await service.readMaterials(course.id, { query: "固定协议默认值" });
    expect(byQuery.blocks).toHaveLength(1);
    expect(byQuery.blocks[0].blockId).toBe("blk-2");
  });

  it("构建当前页精简快照用于直接答疑上下文", async () => {
    const { course } = await setup();
    const snapshot = buildCurrentSceneSnapshot(course, course.scenes[0].id);
    expect(snapshot).toMatchObject({ sceneId: course.scenes[0].id, order: 1, type: "slide" });
    expect(snapshot?.narration.length).toBeGreaterThan(0);
    expect(snapshot?.contentSummary.length).toBeGreaterThan(0);
    const quiz = course.scenes.find((scene) => scene.type === "quiz");
    const quizSnapshot = buildCurrentSceneSnapshot(course, quiz?.id);
    expect(quizSnapshot?.contentSummary).toContain("单选");
    expect(quizSnapshot?.contentSummary).toContain("多选");
  });
});

