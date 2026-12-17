import type { Scene } from "./schemas";

/** 将幻灯片富文本清理为纯文本，避免 HTML 标签破坏关键词搜索或污染答疑/出题上下文。 */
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

export function visibleSceneBody(scene: Scene): string[] {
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
