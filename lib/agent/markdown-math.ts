function isPrecededByOddBackslashes(source: string, index: number): boolean {
  let count = 0;
  for (let cursor = index - 1; cursor >= 0 && source[cursor] === "\\"; cursor -= 1) count += 1;
  return count % 2 === 1;
}

function findUnescapedClose(source: string, from: number, token: string): number {
  let cursor = from;
  while (cursor < source.length) {
    const found = source.indexOf(token, cursor);
    if (found < 0) return -1;
    if (!isPrecededByOddBackslashes(source, found)) return found;
    cursor = found + 1;
  }
  return -1;
}

function findMatchingInlineCodeClose(source: string, from: number, tickCount: number): number {
  let cursor = from;
  while (cursor < source.length) {
    if (source[cursor] === "`") {
      let run = 0;
      while (source[cursor + run] === "`") run += 1;
      if (run === tickCount) return cursor;
      cursor += run;
      continue;
    }
    cursor += 1;
  }
  return -1;
}

/**
 * 将模型常见的 LaTeX 分隔符 \[...\]、\(...\) 以及独立单行 $$...$$ 归一化为 remark-math 稳定识别的块级/行内语法。
 * 严格跳过围栏代码块与行内代码，未闭合分隔符保持原样以兼容流式输出。
 */
export function normalizeMathMarkdown(markdown: string): string {
  if (!markdown.includes("\\(") && !markdown.includes("\\[") && !markdown.includes("$$")) return markdown;
  const out: string[] = [];
  let index = 0;
  let lineStart = true;

  while (index < markdown.length) {
    if (lineStart) {
      const fenceMatch = markdown.slice(index).match(/^[ \t]{0,3}(`{3,}|~{3,})/);
      if (fenceMatch) {
        const fenceChar = fenceMatch[1][0];
        const fenceLen = fenceMatch[1].length;
        const firstNewline = markdown.indexOf("\n", index);
        if (firstNewline < 0) {
          out.push(markdown.slice(index));
          break;
        }
        let cursor = firstNewline + 1;
        while (cursor < markdown.length) {
          const nextNewline = markdown.indexOf("\n", cursor);
          const lineEnd = nextNewline < 0 ? markdown.length : nextNewline;
          const line = markdown.slice(cursor, lineEnd);
          const closeMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
          cursor = nextNewline < 0 ? markdown.length : nextNewline + 1;
          if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) break;
        }
        out.push(markdown.slice(index, cursor));
        index = cursor;
        lineStart = true;
        continue;
      }
    }

    if (lineStart) {
      const restOfLineEnd = markdown.indexOf("\n", index);
      const rawLine = markdown.slice(index, restOfLineEnd < 0 ? markdown.length : restOfLineEnd);
      const singleLineDisplay = rawLine.match(/^[ \t]{0,3}\$\$(.+?)\$\$[ \t]*$/);
      if (singleLineDisplay && !singleLineDisplay[1].includes("$$")) {
        const inner = singleLineDisplay[1].trim();
        if (inner) {
          const tail = out.slice(-2).join("");
          const prefix = out.length === 0 ? "" : tail.endsWith("\n\n") ? "" : tail.endsWith("\n") ? "\n" : "\n\n";
          const nextCursor = restOfLineEnd < 0 ? markdown.length : restOfLineEnd + 1;
          const suffix = nextCursor < markdown.length ? "\n\n" : "";
          out.push(`${prefix}$$\n${inner}\n$$${suffix}`);
          index = nextCursor;
          lineStart = true;
          continue;
        }
      }
    }

    const ch = markdown[index];
    if (ch === "`") {
      let tickCount = 0;
      while (markdown[index + tickCount] === "`") tickCount += 1;
      const closeIndex = findMatchingInlineCodeClose(markdown, index + tickCount, tickCount);
      if (closeIndex >= 0) {
        const segment = markdown.slice(index, closeIndex + tickCount);
        out.push(segment);
        index = closeIndex + tickCount;
        lineStart = segment.endsWith("\n");
        continue;
      }
      out.push("`".repeat(tickCount));
      index += tickCount;
      lineStart = false;
      continue;
    }

    if (ch === "\\" && markdown[index + 1] === "[" && !isPrecededByOddBackslashes(markdown, index)) {
      const closeIndex = findUnescapedClose(markdown, index + 2, "\\]");
      if (closeIndex >= 0) {
        const inner = markdown.slice(index + 2, closeIndex).trim();
        if (inner) {
          const tail = out.slice(-2).join("");
          const prefix = out.length === 0 ? "" : tail.endsWith("\n\n") ? "" : tail.endsWith("\n") ? "\n" : "\n\n";
          const nextChar = markdown[closeIndex + 2];
          const suffix = nextChar ? (nextChar === "\n" ? "\n" : "\n\n") : "";
          out.push(`${prefix}$$\n${inner}\n$$${suffix}`);
          index = closeIndex + 2;
          lineStart = suffix.endsWith("\n");
          continue;
        }
      }
    }

    if (ch === "\\" && markdown[index + 1] === "(" && !isPrecededByOddBackslashes(markdown, index)) {
      const closeIndex = findUnescapedClose(markdown, index + 2, "\\)");
      if (closeIndex >= 0) {
        const rawInner = markdown.slice(index + 2, closeIndex);
        if (!rawInner.includes("\n\n")) {
          const inner = rawInner.trim();
          if (inner) {
            out.push(`$${inner}$`);
            index = closeIndex + 2;
            lineStart = false;
            continue;
          }
        }
      }
    }

    out.push(ch);
    lineStart = ch === "\n";
    index += 1;
  }

  return out.join("");
}
