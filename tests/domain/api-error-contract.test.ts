import { describe, expect, it } from "vitest";
import { POST as createCourse } from "@/app/api/courses/route";
import { POST as generateOutline } from "@/app/api/courses/[courseId]/outline/generate/route";
import { POST as submitQuizSession } from "@/app/api/courses/[courseId]/quiz-sessions/route";
import { mapOutlineError } from "@/lib/application/outline-api";
import { OutlineGenerationError } from "@/lib/generation/outline-pipeline";

async function expectStandardError(response: Response, code: string) {
  const payload = await response.json();
  expect(payload).toMatchObject({
    success: false,
    error: { code, message: expect.any(String), retryable: expect.any(Boolean), requestId: expect.any(String) },
  });
  expect(Object.keys(payload).sort()).toEqual(["error", "success"]);
}

describe("API error contract", () => {
  it("课程输入错误返回统一 envelope", async () => {
    const response = await createCourse(new Request("http://local/api/courses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: "x", requestedSceneCount: 9 }),
    }));
    expect(response.status).toBe(400);
    await expectStandardError(response, "INVALID_INPUT");
  });

  it("生成接口非法 JSON 也返回相同 envelope", async () => {
    const response = await generateOutline(new Request("http://local/api/courses/course-1/outline/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{broken",
    }), { params: Promise.resolve({ courseId: "course-1" }) });
    expect(response.status).toBe(400);
    await expectStandardError(response, "INVALID_REQUEST");
  });

  it("测验答卷参数错误返回 400 且禁止缓存", async () => {
    const response = await submitQuizSession(new Request("http://local/api/courses/course-1/quiz-sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "start", mode: "final" }),
    }), { params: Promise.resolve({ courseId: "course-1" }) });
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toMatchObject({ error: "答卷参数无效" });
  });

  it("大纲失败响应保留调用次数、校验阶段和脱敏问题", () => {
    const mapped = mapOutlineError(new OutlineGenerationError(
      "INVALID_MODEL_OUTPUT",
      "模型输出修复后仍不符合课程大纲契约",
      true,
      2,
      [{ path: "outlines.1.role", message: "无效枚举值" }],
      { validationKind: "schema" },
    ), "outline-error-request");

    expect(mapped).toMatchObject({
      status: 502,
      body: {
        error: {
          requestId: "outline-error-request",
          upstreamCalls: 2,
          validationKind: "schema",
          issues: [{ path: "outlines.1.role", message: "无效枚举值" }],
        },
      },
    });
  });
});
