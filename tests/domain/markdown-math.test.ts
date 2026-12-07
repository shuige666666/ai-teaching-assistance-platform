import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { describe, expect, it } from "vitest";
import { normalizeMathMarkdown } from "@/lib/agent/markdown-math";

describe("normalizeMathMarkdown", () => {
  it("将行内 \\(...\\)、块级 \\[...\\] 与独立单行 $$...$$ 转为 remark-math 稳定识别的格式", () => {
    const input = "窗口增长遵循 \\( \\text{cwnd} = \\text{cwnd} + 1 \\)，块级公式：\\[ E = mc^2 \\]结束。";
    expect(normalizeMathMarkdown(input)).toBe("窗口增长遵循 $\\text{cwnd} = \\text{cwnd} + 1$，块级公式：\n\n$$\nE = mc^2\n$$\n\n结束。");

    const deepseekSample = "**慢启动（指数增长）**\n$$cwnd(n) = cwnd_0 \\cdot 2^{\\,n}, \\quad cwnd(n) < ssthresh$$\n**拥塞避免**\n$$cwnd(n) = cwnd(n^*) + (n - n^*) \\cdot \\text{MSS}$$";
    const normalized = normalizeMathMarkdown(deepseekSample);
    const html = renderToStaticMarkup(
      createElement(
        ReactMarkdown,
        { remarkPlugins: [remarkGfm, remarkMath], rehypePlugins: [[rehypeKatex, { strict: false, throwOnError: false }]] },
        normalized,
      ),
    );
    expect(html.match(/class="katex-display"/g)).toHaveLength(2);
  });

  it("跳过围栏代码块与行内代码，避免误改代码与正则", () => {
    const input = [
      "行内代码 `\\(not_math\\)` 与双反引号 `` `\\[raw\\]` ``。",
      "```bash",
      "echo $HOME",
      "$$not_display_in_code$$",
      "grep '\\(foo\\)' file.txt",
      "```",
      "~~~ts",
      "const re = /\\[a-z\\]/;",
      "~~~",
      "正文公式 \\(O(n \\log n)\\)。",
    ].join("\n");
    const output = normalizeMathMarkdown(input);
    expect(output).toContain("`\\(not_math\\)`");
    expect(output).toContain("`` `\\[raw\\]` ``");
    expect(output).toContain("echo $HOME\n$$not_display_in_code$$\ngrep '\\(foo\\)' file.txt");
    expect(output).toContain("const re = /\\[a-z\\]/;");
    expect(output).toContain("正文公式 $O(n \\log n)$。");
  });

  it("保留流式未闭合分隔符与已转义反斜杠", () => {
    expect(normalizeMathMarkdown("半截块级 \\[ a + b")).toBe("半截块级 \\[ a + b");
    expect(normalizeMathMarkdown("半截行内 \\( x + y")).toBe("半截行内 \\( x + y");
    expect(normalizeMathMarkdown("转义字面量 \\\\(x\\\\) 不转换")).toBe("转义字面量 \\\\(x\\\\) 不转换");
  });
});
