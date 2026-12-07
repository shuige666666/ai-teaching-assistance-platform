import { AgentApplicationError } from "@/lib/agent/contracts";
import type { Course, Scene } from "@/lib/domain/schemas";
import { extractInteractiveAuthorHtml } from "@/lib/interactive/html-policy";
import type { CourseMaterial } from "@/lib/materials/types";
import type { CourseRepository } from "@/lib/repository/course-repository";

const SOURCE_PAGE_SIZE = 12_000;
const MATERIAL_RESULT_MAX_BLOCKS = 10;
const MATERIAL_RESULT_MAX_CHARS = 10_000;
const CURRENT_SCENE_SNAPSHOT_MAX_CHARS = 3_000;

function requireCourse(course: Course | null): Course {
  if (!course) throw new AgentApplicationError("NOT_FOUND", "课程不存在", 404);
  return course;
}

/** 将幻灯片富文本清理为纯文本，避免 HTML 标签破坏关键词搜索或污染答疑上下文。 */
export function stripSlideRichText(raw: string): string {
  return raw
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(?:p|div|li|h[1-6]|tr)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function visibleSceneBody(scene: Scene): string[] {
  if (scene.type === "slide") {
    return scene.content.canvas.elements.flatMap((element) => {
      if (element.type === "text") {
        const plain = stripSlideRichText(element.content);
        return plain ? [plain] : [];
      }
      if (element.type === "code") return element.lines.map((line) => line.content);
      if (element.type === "chart") return [...element.data.labels, ...element.data.series.flatMap((series) => [series.name, ...series.values.map(String)])];
      if (element.type === "table") return element.rows.flat();
      return [];
    });
  }
  if (scene.type === "quiz") {
    return scene.content.questions.flatMap((question, qIndex) => {
      const typeLabel = question.type === "multiple_choice" ? "多选" : "单选";
      const options = question.options.map((option, optIndex) => `${String.fromCharCode(65 + optIndex)}. ${option.label}`);
      return [`第 ${qIndex + 1} 题（${typeLabel}）：${question.prompt}`, ...options, `解析：${question.explanation}`];
    });
  }
  return [
    `互动类型：${scene.content.widgetType}`,
    scene.content.fallback.title,
    scene.content.fallback.description,
    ...scene.content.fallback.steps,
  ];
}

function visibleSceneText(scene: Scene): string {
  const actions = scene.actions.flatMap((action) => action.type === "speech" ? [action.text] : []);
  return [scene.title, scene.summary, ...visibleSceneBody(scene), ...actions].filter(Boolean).join("\n");
}

export type CurrentSceneSnapshot = {
  sceneId: string;
  order: number;
  title: string;
  type: Scene["type"];
  hasMaterialSources: boolean;
  contentSummary: string;
  narration: string;
  truncated: boolean;
};

/** 构造注入本轮上下文的当前页轻量快照，始终基于服务端最新 Course 并在固定字符预算内截断。 */
export function buildCurrentSceneSnapshot(course: Course, sceneId?: string): CurrentSceneSnapshot | undefined {
  if (!sceneId) return undefined;
  const scene = course.scenes.find((item) => item.id === sceneId);
  if (!scene) return undefined;
  const speeches = scene.actions.flatMap((action) => action.type === "speech" ? [action.text] : []);
  const narrationFull = speeches.length > 1
    ? speeches.map((text, index) => `[${index + 1}] ${text}`).join("\n")
    : (speeches[0] ?? "");
  const bodyFull = visibleSceneBody(scene).join("\n");
  const narrationBudget = Math.floor(CURRENT_SCENE_SNAPSHOT_MAX_CHARS * 0.55);
  const bodyBudget = CURRENT_SCENE_SNAPSHOT_MAX_CHARS - Math.min(narrationFull.length, narrationBudget);
  const bodyTruncated = bodyFull.length > bodyBudget;
  const narrationTruncated = narrationFull.length > narrationBudget;
  const contentSummary = bodyTruncated ? `${bodyFull.slice(0, bodyBudget).trimEnd()}…` : bodyFull;
  const narration = narrationTruncated ? `${narrationFull.slice(0, narrationBudget).trimEnd()}…` : narrationFull;
  return {
    sceneId: scene.id,
    order: scene.order,
    title: scene.title,
    type: scene.type,
    hasMaterialSources: Boolean(scene.sourceBlockIds?.length),
    contentSummary,
    narration,
    truncated: bodyTruncated || narrationTruncated,
  };
}

function editableScene(scene: Scene): unknown {
  return scene.type === "interactive" ? { ...scene, content: { ...scene.content, html: extractInteractiveAuthorHtml(scene.content.html) } } : scene;
}

const structureGuides = {
  slide: "可编辑 content.canvas.theme/background/elements 与 actions。已有元素 id/type 必须保留；新增或删除元素使用 add_element/delete_element。每个 speech 对应一段讲稿，focusElementIds 可引用本页最多 4 个元素 ID；修改讲稿时保留或同步调整聚焦。新增可选字段可整体 set 对应 action 或 actions；不要把生成期 ref 写入课程。删除目标后需复查讲稿。",
  quiz: "questions 为 1～3 题。选项 ID 与 correctOptionIds 必须对应；题目实际变化需要用户确认并清理旧作答。",
  interactive: "html 为作者源码，保存时平台会重新注入 CSP 与运行时。可编辑 fallback、html 与 actions，不能改变 widgetType/runtimeContractVersion。",
};

const schemaExamples: Record<string, unknown> = {
  text: { type: "text", left: 80, top: 80, width: 420, height: 120, rotate: 0, content: "正文", defaultFontName: "Microsoft YaHei", defaultColor: "#143f59", textType: "content" },
  chart: { type: "chart", left: 500, top: 120, width: 400, height: 260, rotate: 0, chartType: "column", data: { labels: ["A", "B"], series: [{ name: "系列", values: [1, 2] }] } },
  table: { type: "table", left: 100, top: 140, width: 800, height: 260, rotate: 0, colWidths: [1, 2], rows: [["字段", "说明"], ["A", "示例"]], header: true },
  code: { type: "code", left: 80, top: 140, width: 460, height: 220, rotate: 0, language: "python", lines: ["def greet(name):", "    return f'hi {name}'"], showLineNumbers: true, fontSize: 14 },
  shape: { type: "shape", left: 80, top: 140, width: 260, height: 120, rotate: 0, path: "M 0 12 Q 0 0 12 0 L 248 0 Q 260 0 260 12 L 260 108 Q 260 120 248 120 L 12 120 Q 0 120 0 108 Z", viewBox: [260, 120], pathFormula: "roundRect", fill: "#eef6fb", fixedRatio: false },
  line: { type: "line", left: 360, top: 200, width: 2, start: [0, 0], end: [120, 0], style: "solid", color: "#2b6cb0", points: ["", "arrow"] },
  actions: [{ type: "speech", text: "当前段讲解文本", focusElementIds: [] }],
};

type FlattenedMaterialBlock = {
  materialId: string;
  fileName: string;
  blockId: string;
  pageNumber?: number;
  heading?: string;
  text: string;
};

function flattenMaterials(materials: CourseMaterial[]): FlattenedMaterialBlock[] {
  return materials.flatMap((material) =>
    material.blocks.map((block) => ({
      materialId: material.id,
      fileName: material.fileName,
      blockId: block.id,
      ...(block.pageNumber !== undefined ? { pageNumber: block.pageNumber } : {}),
      ...(block.heading ? { heading: block.heading } : {}),
      text: block.text,
    })),
  );
}

function capMaterialBlocks(blocks: FlattenedMaterialBlock[]) {
  const selected: FlattenedMaterialBlock[] = [];
  let usedChars = 0;
  let truncated = false;
  for (const block of blocks) {
    if (selected.length >= MATERIAL_RESULT_MAX_BLOCKS) {
      truncated = true;
      break;
    }
    if (selected.length > 0 && usedChars + block.text.length > MATERIAL_RESULT_MAX_CHARS) {
      truncated = true;
      break;
    }
    const text = block.text.length > MATERIAL_RESULT_MAX_CHARS ? `${block.text.slice(0, MATERIAL_RESULT_MAX_CHARS)}…` : block.text;
    if (text.length !== block.text.length) truncated = true;
    selected.push({ ...block, text });
    usedChars += text.length;
  }
  return { blocks: selected, truncated };
}

export class CourseAgentQueryService {
  constructor(private readonly repository: CourseRepository) {}

  /** 返回页面清单；它只描述结构，不对内容质量作判断。 */
  async listScenes(courseId: string) {
    const course = requireCourse(await this.repository.get(courseId));
    return { courseId, courseRevision: course.revision, scenes: course.scenes.slice().sort((a, b) => a.order - b.order).map((scene) => ({
      sceneId: scene.id, outlineId: scene.outlineId, order: scene.order, title: scene.title, type: scene.type,
      elementCount: scene.type === "slide" ? scene.content.canvas.elements.length : undefined,
      sourceBlockCount: scene.sourceBlockIds?.length ?? 0,
    })) };
  }

  /** 按 tree/text/source 投影读取课程；source 使用字符游标分页。 */
  async readStage(courseId: string, input: { path?: string; detail?: "tree" | "text" | "source"; offset?: number; schemaFor?: string }) {
    const course = requireCourse(await this.repository.get(courseId));
    const detail = input.detail ?? "tree";
    const path = input.path ?? "";
    if (input.schemaFor) return { courseRevision: course.revision, schemaFor: input.schemaFor, schema: schemaExamples[input.schemaFor] ?? null };
    if (path === "" || path === "/outline") {
      if (detail === "source") {
        const source = JSON.stringify(path === "/outline" ? course.outlines : { id: course.id, title: course.title, topic: course.topic, brief: course.brief, outlines: course.outlines }, null, 2);
        return this.pageSource(course.revision, path, source, input.offset);
      }
      return detail === "text"
        ? { courseRevision: course.revision, path, title: course.title, topic: course.topic, outlines: course.outlines.map(({ id, order, title, teachingObjective, keyPoints, type }) => ({ id, order, title, teachingObjective, keyPoints, type })) }
        : { ...(await this.listScenes(courseId)), title: course.title, requestedSceneCount: course.requestedSceneCount };
    }
    const match = path.match(/^\/scenes\/([^/]+)(?:\/(actions))?$/);
    if (!match) throw new AgentApplicationError("INVALID_ARGUMENT", "read_stage path 只支持课程、/outline、/scenes/{sceneId} 或其 /actions");
    const scene = course.scenes.find((item) => item.id === match[1]);
    if (!scene) throw new AgentApplicationError("NOT_FOUND", "目标页面不属于当前课程", 404);
    if (match[2]) return { courseRevision: course.revision, path, actions: scene.actions };
    if (detail === "tree") return { courseRevision: course.revision, path, scene: { sceneId: scene.id, order: scene.order, title: scene.title, type: scene.type, actionCount: scene.actions.length, elementCount: scene.type === "slide" ? scene.content.canvas.elements.length : undefined } };
    if (detail === "text") return { courseRevision: course.revision, path, sceneId: scene.id, order: scene.order, title: scene.title, type: scene.type, text: visibleSceneText(scene) };
    return { ...this.pageSource(course.revision, path, JSON.stringify(editableScene(scene), null, 2), input.offset), sceneId: scene.id, structureGuide: structureGuides[scene.type] };
  }

  /** 在所有可见文本中做不区分大小写的字面量搜索，并限制总命中数。 */
  async grepStage(courseId: string, query: string) {
    const course = requireCourse(await this.repository.get(courseId));
    const needle = query.normalize("NFKC").trim().toLocaleLowerCase();
    if (!needle) throw new AgentApplicationError("INVALID_ARGUMENT", "搜索关键词不能为空");
    const matches: Array<{ sceneId: string; order: number; title: string; snippet: string }> = [];
    for (const scene of course.scenes.slice().sort((a, b) => a.order - b.order)) {
      const text = visibleSceneText(scene).normalize("NFKC");
      const lowered = text.toLocaleLowerCase();
      let from = 0;
      for (let perScene = 0; perScene < 10 && matches.length < 30; perScene += 1) {
        const index = lowered.indexOf(needle, from);
        if (index < 0) break;
        matches.push({ sceneId: scene.id, order: scene.order, title: scene.title, snippet: text.slice(Math.max(0, index - 60), Math.min(text.length, index + needle.length + 100)).replace(/\s+/g, " ") });
        from = index + Math.max(1, needle.length);
      }
      if (matches.length >= 30) break;
    }
    return { courseRevision: course.revision, query, matches, truncated: matches.length >= 30 };
  }

  /** 按当前页来源或关键词查阅本课程已上传的教学材料原文片段，始终只读。 */
  async readMaterials(courseId: string, input: { sceneId?: string; query?: string } = {}) {
    const course = requireCourse(await this.repository.get(courseId));
    const materials = await this.repository.listMaterials(courseId);
    if (materials.length === 0) {
      return { courseRevision: course.revision, hasMaterials: false, materials: [], blocks: [], truncated: false };
    }
    const overview = materials.map((material) => ({
      materialId: material.id,
      fileName: material.fileName,
      mimeType: material.mimeType,
      selectedPages: material.selectedPages,
      blockCount: material.blocks.length,
    }));
    const allBlocks = flattenMaterials(materials);
    const byId = new Map(allBlocks.map((block) => [block.blockId, block]));
    const needle = input.query?.normalize("NFKC").trim().toLocaleLowerCase();

    if (input.sceneId) {
      const scene = course.scenes.find((item) => item.id === input.sceneId);
      if (!scene) throw new AgentApplicationError("NOT_FOUND", "目标页面不属于当前课程", 404);
      const sourceIds = scene.sourceBlockIds ?? [];
      let matched = sourceIds.map((id) => byId.get(id)).filter((item): item is FlattenedMaterialBlock => Boolean(item));
      if (needle) {
        matched = matched.filter((block) =>
          `${block.fileName}\n${block.heading ?? ""}\n${block.text}`.normalize("NFKC").toLocaleLowerCase().includes(needle),
        );
      }
      const capped = capMaterialBlocks(matched);
      return {
        courseRevision: course.revision,
        hasMaterials: true,
        sceneId: scene.id,
        sceneOrder: scene.order,
        sceneTitle: scene.title,
        materials: overview,
        blocks: capped.blocks,
        truncated: capped.truncated,
        ...(sourceIds.length === 0 ? { message: "该页面未关联特定参考材料片段，可传 query 在整课材料中搜索。" } : {}),
      };
    }

    if (needle) {
      const matched = allBlocks.filter((block) =>
        `${block.fileName}\n${block.heading ?? ""}\n${block.text}`.normalize("NFKC").toLocaleLowerCase().includes(needle),
      );
      const capped = capMaterialBlocks(matched);
      return {
        courseRevision: course.revision,
        hasMaterials: true,
        query: input.query?.trim(),
        materials: overview,
        blocks: capped.blocks,
        truncated: capped.truncated,
      };
    }

    return {
      courseRevision: course.revision,
      hasMaterials: true,
      materials: overview,
      blocks: [],
      truncated: false,
    };
  }

  private pageSource(courseRevision: number, path: string, source: string, rawOffset = 0) {
    const offset = Math.max(0, rawOffset);
    const content = source.slice(offset, offset + SOURCE_PAGE_SIZE);
    const nextOffset = offset + content.length < source.length ? offset + content.length : undefined;
    return { courseRevision, path, content, offset, totalChars: source.length, nextOffset };
  }
}
