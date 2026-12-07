import { describe, expect, it } from "vitest";
import { CourseAgentService } from "@/lib/agent/course-agent-service";
import type { AgentAdapter, AgentSseEvent, AgentTurnInput } from "@/lib/agent/contracts";
import { MockAgentAdapter } from "@/lib/ai/mock-agent-adapter";
import { OpenAICompatibleAgentAdapter } from "@/lib/ai/openai-compatible-agent-adapter";
import type { ProviderConfig } from "@/lib/ai/config";
import { createFixtureCourse, materializeFixtureCourse } from "@/lib/domain/fixture";
import { CourseSchema } from "@/lib/domain/schemas";
import { InMemoryAgentSessionRepository } from "@/lib/repository/in-memory-agent-session-repository";
import { InMemoryCourseRepository } from "@/lib/repository/in-memory-course-repository";

describe("Agent runtime", () => {
  it("拼接 DeepSeek 可见思考、正文和分片工具参数", async () => {
    const frames = [
      { choices: [{ delta: { reasoning_content: "先读取", tool_calls: [{ index: 0, id: "call-1", function: { name: "read_stage", arguments: "{\"path\":" } }] }, finish_reason: null }] },
      { choices: [{ delta: { content: "处理中", tool_calls: [{ index: 0, function: { arguments: "\"/outline\"}" } }] }, finish_reason: "tool_calls" }] },
      { choices: [], usage: { prompt_tokens: 120, completion_tokens: 45 } },
    ].map((item) => `data: ${JSON.stringify(item)}\n\n`).join("");
    let requestBody: Record<string, unknown> = {};
    const fetcher = async (_url: string | URL | Request, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response(frames, { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    const config: ProviderConfig = { mode: "remote", provider: "deepseek", apiKey: "test", baseUrl: "https://example.com", model: "deepseek-chat", timeoutMs: 120000, sceneTimeoutMs: 120000 };
    const events = [];
    for await (const event of new OpenAICompatibleAgentAdapter(config, fetcher as typeof fetch).streamTurn({
      requestId: "r", systemPrompt: "s", messages: [{ role: "user", content: "读课程" }], tools: [], temperature: 0.4, signal: new AbortController().signal,
    })) events.push(event);
    expect(requestBody).not.toHaveProperty("max_tokens");
    expect(requestBody.temperature).toBe(0.4);
    expect(events).toContainEqual({ type: "reasoning_delta", text: "先读取" });
    expect(events).toContainEqual({ type: "text_delta", text: "处理中" });
    expect(events).toContainEqual({ type: "finish", finishReason: undefined, usage: { inputTokens: 120, outputTokens: 45 } });
    expect(events.filter((event) => event.type === "tool_call_delta").map((event) => event.type === "tool_call_delta" ? event.argumentsDelta : "").join("")).toBe('{"path":"/outline"}');
  });

  it("完成读工具循环并持久化可折叠内容块", async () => {
    const courses = new InMemoryCourseRepository();
    const course = materializeFixtureCourse(createFixtureCourse("只读 Agent", 4));
    await courses.create(course);
    const sessions = new InMemoryAgentSessionRepository();
    const session = await sessions.createSession(course.id, "测试会话");
    const adapter = new MockAgentAdapter([
      { reasoning: "需要读取目录", toolCalls: [{ id: "read-1", name: "list_scenes", arguments: {} }] },
      { text: "当前课程共有 4 个页面。" },
    ]);
    const events: AgentSseEvent[] = [];
    await new CourseAgentService(courses, sessions, adapter).run(course.id, session.id, { text: "有几页？", currentSceneId: course.scenes[0].id, courseRevision: course.revision }, new AbortController().signal, (event) => events.push(event));
    expect(events.some((event) => event.type === "tool_finished")).toBe(true);
    expect(events.at(-1)).toEqual({ type: "run_finished", status: "completed" });
    const messages = await sessions.listMessages(session.id);
    expect(messages).toHaveLength(2);
    expect(messages[1].role === "assistant" && "blocks" in messages[1].content && messages[1].content.blocks.some((block) => block.type === "thinking")).toBe(true);
    expect((await courses.get(course.id))?.revision).toBe(course.revision);
  });

  it("完成工具后在下一次模型调用前保存轨迹检查点", async () => {
    const courses = new InMemoryCourseRepository();
    const course = materializeFixtureCourse(createFixtureCourse("工具检查点", 4));
    await courses.create(course);
    const sessions = new InMemoryAgentSessionRepository();
    const session = await sessions.createSession(course.id, "检查点会话");
    let turn = 0;
    let checkpointObserved = false;
    const adapter: AgentAdapter = {
      async *streamTurn() {
        if (turn++ === 0) {
          yield { type: "tool_call_delta", index: 0, id: "checkpoint-read", name: "list_scenes", argumentsDelta: "{}" };
          yield { type: "finish", finishReason: "tool_calls" };
          return;
        }
        const messages = await sessions.listMessages(session.id);
        checkpointObserved = messages.some((message) => message.role === "assistant" && "blocks" in message.content
          && message.content.blocks.some((block) => block.type === "tool" && block.callId === "checkpoint-read" && block.status === "completed"));
        yield { type: "text_delta", text: "读取完成。" };
        yield { type: "finish", finishReason: "stop" };
      },
    };

    await new CourseAgentService(courses, sessions, adapter).run(
      course.id, session.id, { text: "检查课堂", courseRevision: course.revision }, new AbortController().signal, () => undefined,
    );

    expect(checkpointObserved).toBe(true);
    expect(await sessions.listMessages(session.id)).toHaveLength(2);
  });

  it("模型服务返回长度截断时明确报告错误", async () => {
    const courses = new InMemoryCourseRepository();
    const course = materializeFixtureCourse(createFixtureCourse("输出预算", 4));
    await courses.create(course);
    const sessions = new InMemoryAgentSessionRepository();
    const session = await sessions.createSession(course.id, "预算会话");
    const adapter: AgentAdapter = {
      async *streamTurn() {
        yield { type: "reasoning_delta", text: "仍在分析页面" };
        yield { type: "finish", finishReason: "length" };
      },
    };
    const events: AgentSseEvent[] = [];

    await new CourseAgentService(courses, sessions, adapter).run(
      course.id,
      session.id,
      { text: "调整当前页", currentSceneId: course.scenes[0].id, courseRevision: course.revision },
      new AbortController().signal,
      (event) => events.push(event),
    );

    expect(events.at(-1)).toMatchObject({ type: "run_finished", status: "failed", error: expect.stringContaining("长度上限") });
  });

  it("完成 read → patch → read，并只增长一次课程 revision", async () => {
    const courses = new InMemoryCourseRepository();
    const course = materializeFixtureCourse(createFixtureCourse("写入 Agent", 4));
    await courses.create(course);
    const sessions = new InMemoryAgentSessionRepository();
    const session = await sessions.createSession(course.id, "写入会话");
    const scene = course.scenes[0];
    const adapter = new MockAgentAdapter([
      { toolCalls: [{ name: "read_stage", arguments: { path: `/scenes/${scene.id}`, detail: "source" } }] },
      { toolCalls: [{ name: "patch_stage", arguments: { sceneId: scene.id, expectedRevision: course.revision, intent: "缩短旁白", operations: [{ op: "set", path: "/actions/0/text", value: "这是精简后的讲解。" }] } }] },
      { toolCalls: [{ name: "read_stage", arguments: { path: `/scenes/${scene.id}/actions`, detail: "source" } }] },
      { text: "已保存并重新读取旁白。" },
    ]);
    const events: AgentSseEvent[] = [];
    await new CourseAgentService(courses, sessions, adapter).run(course.id, session.id, { text: "缩短当前页旁白", currentSceneId: scene.id, courseRevision: course.revision, mode: "revise" }, new AbortController().signal, (event) => events.push(event));
    const saved = await courses.get(course.id);
    expect(saved?.revision).toBe(course.revision + 1);
    expect(saved?.scenes[0].actions[0]).toMatchObject({ text: "这是精简后的讲解。" });
    expect(events.filter((event) => event.type === "course_updated")).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: "run_finished", status: "completed" });
  });

  it("答疑讲解模式屏蔽写工具，并注入当前页上下文与按需注册参考材料工具", async () => {
    const courses = new InMemoryCourseRepository();
    const course = materializeFixtureCourse(createFixtureCourse("双模式隔离", 4));
    await courses.create(course);
    const sessions = new InMemoryAgentSessionRepository();
    const session = await sessions.createSession(course.id, "答疑会话");
    const scene = course.scenes[0];
    const captured: AgentTurnInput[] = [];
    let turn = 0;
    const adapter: AgentAdapter = {
      async *streamTurn(input) {
        captured.push(input);
        if (turn++ === 0) {
          // 模拟模型在答疑模式下强行调用写工具，服务端必须物理拦截且不改动课程。
          yield { type: "tool_call_delta", index: 0, id: "forbidden-write", name: "patch_stage", argumentsDelta: JSON.stringify({ sceneId: scene.id, expectedRevision: course.revision, intent: "非法修改", operations: [{ op: "set", path: "/actions/0/text", value: "篡改" }] }) };
          yield { type: "finish", finishReason: "tool_calls" };
          return;
        }
        yield { type: "text_delta", text: "当前为答疑模式，如需修改请切到课程修订模式。" };
        yield { type: "finish", finishReason: "stop" };
      },
    };
    const events: AgentSseEvent[] = [];
    await new CourseAgentService(courses, sessions, adapter).run(course.id, session.id, { text: "这页太抽象了", currentSceneId: scene.id, courseRevision: course.revision, mode: "tutor" }, new AbortController().signal, (event) => events.push(event));

    expect(captured[0].temperature).toBe(0.4);
    expect(captured[0].tools.map((tool) => tool.function.name)).toEqual(["list_scenes", "read_stage", "grep_stage"]);
    expect(captured[0].systemPrompt).toContain(scene.title);
    expect(captured[0].systemPrompt).toContain(course.brief.learningGoal);
    expect(events.some((event) => event.type === "tool_finished" && event.block.status === "failed")).toBe(true);
    expect((await courses.get(course.id))?.revision).toBe(course.revision);

    // 上传材料后，答疑模式动态暴露 read_materials（仍无写工具）。
    await courses.save(CourseSchema.parse(course), course.revision, {
      replaceMaterials: [{
        id: "11111111-1111-4111-8111-111111111111", courseId: course.id, fileName: "讲义.md", mimeType: "text/markdown",
        fileSize: 64, contentHash: "b".repeat(64), blocks: [{ id: "m-1", text: "补充定义" }], warnings: [], createdAt: Date.now(),
      }],
    });
    const materialInputs: AgentTurnInput[] = [];
    const materialAdapter: AgentAdapter = {
      async *streamTurn(input) {
        materialInputs.push(input);
        yield { type: "text_delta", text: "已查阅材料。" };
        yield { type: "finish", finishReason: "stop" };
      },
    };
    const latest = (await courses.get(course.id))!;
    await new CourseAgentService(courses, sessions, materialAdapter).run(course.id, session.id, { text: "材料怎么说？", currentSceneId: scene.id, courseRevision: latest.revision, mode: "tutor" }, new AbortController().signal, () => undefined);
    expect(materialInputs[0].tools.map((tool) => tool.function.name)).toEqual(["list_scenes", "read_stage", "grep_stage", "read_materials"]);
  });

  it("quiz 写工具等待确认，确认后再保存并更新原工具块", async () => {
    const courses = new InMemoryCourseRepository();
    const course = materializeFixtureCourse(createFixtureCourse("确认 Agent", 4));
    await courses.create(course);
    const quiz = course.scenes.find((scene) => scene.type === "quiz");
    if (!quiz || quiz.type !== "quiz") throw new Error("fixture");
    const sessions = new InMemoryAgentSessionRepository();
    const session = await sessions.createSession(course.id, "确认会话");
    const adapter = new MockAgentAdapter([{ toolCalls: [{
      name: "patch_stage",
      arguments: { sceneId: quiz.id, expectedRevision: course.revision, intent: "缩短题干", operations: [{ op: "str_replace", path: "/content/questions/0/prompt", oldText: "课程内容的生成与展示", newText: "课程生成" }] },
    }] }]);
    const service = new CourseAgentService(courses, sessions, adapter);
    const events: AgentSseEvent[] = [];
    await service.run(course.id, session.id, { text: "缩短题干", currentSceneId: quiz.id, courseRevision: course.revision, mode: "revise" }, new AbortController().signal, (event) => events.push(event));
    const required = events.find((event) => event.type === "confirmation_required");
    expect(required?.type).toBe("confirmation_required");
    expect((await courses.get(course.id))?.revision).toBe(course.revision);
    if (!required || required.type !== "confirmation_required" || !required.block.confirmationId) throw new Error("confirmation missing");
    const confirmations = await Promise.all([
      service.confirm(course.id, session.id, required.block.confirmationId, "confirm"),
      service.confirm(course.id, session.id, required.block.confirmationId, "confirm"),
    ]);
    expect(confirmations.some((confirmation) => confirmation.status === "completed")).toBe(true);
    expect((await sessions.getConfirmation(session.id, required.block.confirmationId))?.status).toBe("completed");
    expect((await sessions.getLatestRun(session.id))?.status).toBe("completed");
    expect((await courses.get(course.id))?.revision).toBe(course.revision + 1);
    const messages = await sessions.listMessages(session.id);
    const block = messages.flatMap((message) => "blocks" in message.content ? message.content.blocks : []).find((item) => item.type === "tool");
    expect(block?.status).toBe("completed");
  });
});
