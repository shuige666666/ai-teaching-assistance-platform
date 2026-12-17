import {runAction} from "@/lib/application/quiz-session-service";
import {MySQLQuizSessionRepository} from "@/lib/repository/quiz-sessions";
import {studentSheet} from "@/lib/domain/quiz-session";
import {toEditableQuizQuestions} from "@/lib/domain/quiz-question-builder";
import mysql, { type RowDataPacket } from "mysql2/promise";
import { afterAll, describe, expect, it } from "vitest";
import { getDatabasePool } from "@/lib/db/pool";
import { createCourseDraft, createFixtureCourse, materializeFixtureCourse } from "@/lib/domain/fixture";
import { MockAIAdapter } from "@/lib/ai/mock-adapter";
import { OutlineGenerationService } from "@/lib/application/outline-generation-service";
import { SceneGenerationService } from "@/lib/application/scene-generation-service";
import { QuizEditingService } from "@/lib/application/quiz-editing-service";
import { courseRepositoryContract } from "@/tests/domain/course-repository-contract";
import { DatabaseUnavailableError, LegacyCourseUnsupportedError, StoredCourseInvalidError } from "@/lib/repository/course-repository";
import { MySQLCourseRepository } from "@/lib/repository/mysql-course-repository";
import { MySQLAgentSessionRepository } from "@/lib/repository/mysql-agent-session-repository";
import { CoursePatchService } from "@/lib/application/course-patch-service";
import { AgentApplicationError } from "@/lib/agent/contracts";
import { MySQLGenerationRunRepository } from "@/lib/repository/mysql-generation-run-repository";
import { MySQLCourseFolderRepository } from "@/lib/repository/mysql-course-folder-repository";
import { CourseMaterialService } from "@/lib/application/course-material-service";
import { textMaterial } from "@/tests/domain/material-fixtures";
import { SLIDE_PROMPT_VERSION } from "@/lib/generation/prompts/scene-slide.v2";
import { QUESTION_VERSION } from "@/lib/generation/question-batch";

const pool = getDatabasePool();
courseRepositoryContract("MySQL", () => new MySQLCourseRepository(pool));

describe("MySQLCourseRepository integration", () => {
  const cleanupIds: string[] = [];
  const cleanupRunIds: string[] = [];

  afterAll(async () => {
    await Promise.all(cleanupRunIds.map((id) => pool.execute("DELETE FROM generation_runs WHERE id = ?", [id])));
    await Promise.all(cleanupIds.map((id) => pool.execute("DELETE FROM courses WHERE id = ?", [id])));
    await pool.end();
  });

  it("整卷原子交卷、隔离访客、撤回错题时保留其他版本的评分",async()=>{
    const repo=new MySQLCourseRepository(pool);
    const sessions=new MySQLQuizSessionRepository(pool);
    const draft=await repo.create(createCourseDraft("版本回归",4));
    cleanupIds.push(draft.id);
    const ai=new MockAIAdapter();
    let c=await new OutlineGenerationService(repo,ai).generate(draft.id,0,"outline");
    for(const o of c.outlines)c=await new SceneGenerationService(repo,ai).generate(c.id,o.id,c.revision,"scene");
    const owner=crypto.randomUUID();
    const signal=new AbortController().signal;
    const start={kind:"start" as const,mode:"final" as const,requestId:crypto.randomUUID(),count:6,scope:{kind:"all" as const},single:false};
    const sheet=await runAction(owner,c.id,start,signal);
    expect((await runAction(owner,c.id,start,signal)).id).toBe(sheet.id);
    expect(await sessions.readSheets(crypto.randomUUID(),c.id)).toHaveLength(0);
    const answers=Object.fromEntries(sheet.questions.map(q=>[q.id,q.correctOptionIds]));
    const submit={kind:"save" as const,id:sheet.id,version:0,index:0,answers,submit:true,marked:[]};
    await runAction(owner,c.id,submit,signal);
    expect((await runAction(owner,c.id,submit,signal)).finished).toBe(true);
    const [rows]=await pool.execute<RowDataPacket[]>("SELECT * FROM quiz_attempts WHERE session_id=?",[sheet.id]);
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map(r=>r.submission_group)).size).toBe(1);
    const scene=c.scenes.at(-1)!;
    if(scene.type!=="quiz")throw Error();
    const questions=toEditableQuizQuestions(scene.content);
    questions[0].correctOptionIndexes=[1];
    const revised=await new QuizEditingService(repo).edit(c.id,scene.outlineId,{
      expectedRevision:c.revision,questions,confirmQuizUpdate:true,withdrawQuestionIds:[sheet.questions[0].id]
    });
    const current=revised.scenes.at(-1)!;
    if(current.type!=="quiz")throw Error();
    expect(current.content.questions[1].id).toBe(sheet.questions[1].id);
    const past=studentSheet((await sessions.readSheets(owner,c.id))[0]);
    expect(past.withdrawn).toEqual([sheet.questions[0].id]);
    expect(Object.values(past.results)).toEqual([true,true,true]);
  });

  it("新仓储实例可以读取此前实例创建的课程", async () => {
    const firstRepository = new MySQLCourseRepository(pool);
    const created = await firstRepository.create(createFixtureCourse(`进程恢复 ${crypto.randomUUID()}`, 4));
    cleanupIds.push(created.id);
    const secondRepository = new MySQLCourseRepository(pool);
    expect((await secondRepository.get(created.id))?.topic).toBe(created.topic);
  });

  it("材料与大纲失效原子提交，重启后来源可恢复，旧版本不会覆盖材料", async () => {
    const repository = new MySQLCourseRepository(pool);
    const draft = await repository.create(createCourseDraft(`材料持久化 ${crypto.randomUUID()}`, 4));
    cleanupIds.push(draft.id);
    const saved = await new CourseMaterialService(repository).replace(draft.id, draft.revision, [{ file: textMaterial(), pageRange: "" }]);
    const restarted = new MySQLCourseRepository(pool);
    expect(await restarted.listMaterials(draft.id)).toEqual(saved.materials);
    const outlined = await new OutlineGenerationService(restarted, new MockAIAdapter()).generate(draft.id, saved.course.revision, "material-outline");
    const generated = await new SceneGenerationService(restarted, new MockAIAdapter()).generate(draft.id, outlined.outlines[0].id, outlined.revision, "material-scene");
    const restored = await new MySQLCourseRepository(pool).get(draft.id);
    expect(restored?.scenes[0].sourceBlockIds).toEqual(outlined.outlines[0].sourceBlockIds);
    await expect(repository.save(saved.course, saved.course.revision, { replaceMaterials: [] })).rejects.toThrow("COURSE_CONFLICT");
    expect(await restarted.listMaterials(draft.id)).toEqual(saved.materials);
    expect(await repository.get(draft.id)).toEqual(generated);
    await repository.delete(draft.id);
    expect(await restarted.listMaterials(draft.id)).toEqual([]);
  });

  it("mock 大纲经过短事务管线后可由新仓储实例恢复", async () => {
    const repository = new MySQLCourseRepository(pool);
    const draft = await repository.create(createCourseDraft(`大纲持久化 ${crypto.randomUUID()}`, 4));
    cleanupIds.push(draft.id);
    const generated = await new OutlineGenerationService(repository, new MockAIAdapter()).generate(draft.id, 0, "mysql-outline-request");
    const recovered = await new MySQLCourseRepository(pool).get(draft.id);
    expect(generated).toMatchObject({ status: "outline_ready", revision: 2 });
    expect(recovered?.outlineGeneration).toMatchObject({ provider: "mock", requestId: "mysql-outline-request", upstreamCalls: 1 });
    expect(recovered?.briefResolution).toMatchObject({ status: "resolved" });
    expect(recovered?.outlines).toHaveLength(4);
  });

  it.each([1, 2, 3, 4, 5, 6])("v%s 旧版行在按 ID 与列表读取时均明确报错不支持", async (legacyVersion) => {
    const repository = new MySQLCourseRepository(pool);
    const created = await repository.create(createCourseDraft(`旧版课程 ${crypto.randomUUID()}`, 4));
    try {
      await pool.execute("UPDATE courses SET schema_version = ? WHERE id = ?", [legacyVersion, created.id]);
      await expect(repository.get(created.id)).rejects.toBeInstanceOf(LegacyCourseUnsupportedError);
      await expect(repository.list()).rejects.toBeInstanceOf(LegacyCourseUnsupportedError);
    } finally {
      await pool.execute("DELETE FROM courses WHERE id = ?", [created.id]);
    }
  });

  it("四个场景逐项提交后可恢复为包含 slide 与 quiz 的 ready 课程", async () => {
    const repository = new MySQLCourseRepository(pool);
    const draft = await repository.create(createCourseDraft(`场景持久化 ${crypto.randomUUID()}`, 4));
    cleanupIds.push(draft.id);
    let course = await new OutlineGenerationService(repository, new MockAIAdapter()).generate(draft.id, 0, "mysql-scene-outline");
    const sceneService = new SceneGenerationService(repository, new MockAIAdapter());
    for (const outline of course.outlines) course = await sceneService.generate(course.id, outline.id, course.revision, `mysql-scene-${outline.order}`);
    const recovered = await new MySQLCourseRepository(pool).get(draft.id);
    expect(course).toMatchObject({ status: "ready", revision: 10 });
    expect(recovered?.scenes.map((scene) => scene.type)).toEqual(["slide", "slide", "slide", "quiz"]);
    expect(recovered?.scenes.map((scene) => scene.generation.promptVersion)).toEqual([SLIDE_PROMPT_VERSION, SLIDE_PROMPT_VERSION, SLIDE_PROMPT_VERSION, QUESTION_VERSION]);
  });

  it("互动 HTML、fallback 和生成元数据可从 MySQL 完整恢复", async () => {
    const repository = new MySQLCourseRepository(pool);
    const draft = await repository.create(createCourseDraft(`互动持久化 ${crypto.randomUUID()}`, 4, { interactionMode: "required" }));
    cleanupIds.push(draft.id);
    let course = await new OutlineGenerationService(repository, new MockAIAdapter()).generate(draft.id, draft.revision, "mysql-interactive-outline");
    const service = new SceneGenerationService(repository, new MockAIAdapter());
    for (const outline of course.outlines) course = await service.generate(course.id, outline.id, course.revision, `mysql-interactive-${outline.order}`);
    const recovered = await new MySQLCourseRepository(pool).get(draft.id);
    const interactive = recovered?.scenes.find((scene) => scene.type === "interactive");
    if (!interactive || interactive.type !== "interactive") throw new Error("interactive scene missing");
    expect(interactive.content.html).toContain("Content-Security-Policy");
    expect(interactive.content.fallback.steps.length).toBeGreaterThanOrEqual(2);
    expect(interactive.generation).toMatchObject({ promptVersion: "scene-diagram.v2.3", provider: "mock" });
    // 再生成仅替换目标 JSON，其他场景与大纲由同一短事务完整保留。
    const regenerated = await service.regenerateFailedInteractive(course.id, interactive.outlineId, course.revision, "mysql-interactive-regenerate", { runtimeError: "layout loop" });
    const refreshed = (await new MySQLCourseRepository(pool).get(course.id))!;
    expect(refreshed).toEqual(regenerated);
    expect(refreshed.scenes.find(s => s.outlineId === interactive.outlineId)?.id).not.toBe(interactive.id);
    expect(refreshed.scenes.filter(s => s.outlineId !== interactive.outlineId)).toEqual(course.scenes.filter(s => s.outlineId !== interactive.outlineId));
    expect(refreshed.outlines).toEqual(course.outlines);
  });

  it("分段讲稿与聚焦完整落库，删除目标后重新读取不会恢复失效引用", async () => {
    const repository = new MySQLCourseRepository(pool);
    const draft = await repository.create(createCourseDraft(`分段持久化 ${crypto.randomUUID()}`, 4));
    cleanupIds.push(draft.id);
    let course = await new OutlineGenerationService(repository, new MockAIAdapter()).generate(draft.id, draft.revision, "segments-outline");
    const generation = new SceneGenerationService(repository, new MockAIAdapter());
    for (const outline of course.outlines) course = await generation.generate(course.id, outline.id, course.revision, `segments-${outline.order}`);

    // 从新仓储恢复实际生成结果，同时核对段落顺序、正式元素 ID 与生成元数据。
    const restored = (await new MySQLCourseRepository(pool).get(course.id))!;
    expect(restored).toEqual(course);
    const slide = restored.scenes[0];
    if (slide.type !== "slide") throw new Error("slide missing");
    const speech = slide.actions.filter((action) => action.type === "speech");
    expect(speech).toHaveLength(3);
    const targets = speech.flatMap((action) => action.focusElementIds ?? []);
    expect(targets).toHaveLength(3);
    expect(targets.every((id) => slide.content.canvas.elements.some((element) => element.id === id))).toBe(true);

    // 提交真实 Agent 补丁后再恢复；只清理被删除元素的关联，其余段落及页面保持一致。
    const removedId = targets[1];
    const patch = new CoursePatchService(repository);
    const prepared = await patch.prepareScenePatch(course.id, {
      sceneId: slide.id, expectedRevision: restored.revision, intent: "删除讲解关联图表",
      operations: [{ op: "delete_element", elementId: removedId }],
    });
    const committed = await patch.commitPrepared(prepared);
    const recovered = (await new MySQLCourseRepository(pool).get(course.id))!;
    expect(recovered.revision).toBe(restored.revision + 1);
    expect(recovered.scenes[0]).toEqual(prepared.candidateScene);
    expect(recovered.scenes[0].actions).toEqual(slide.actions.map((action) => action.type === "speech"
      ? { ...action, focusElementIds: action.focusElementIds?.filter((id) => id !== removedId) } : action));
    expect(recovered.scenes.slice(1)).toEqual(restored.scenes.slice(1));
    expect(committed.warnings.join(" ")).toContain("复查对应讲稿");
    expect(committed.changedPaths).toContain("/actions/1/focusElementIds");
  });

  it("quiz 再生成保留既有作答证据并生成新版题目", async () => {
    const repository = new MySQLCourseRepository(pool);
    const created = await repository.create(materializeFixtureCourse(createFixtureCourse(`测验修订 ${crypto.randomUUID()}`, 4)));
    cleanupIds.push(created.id);
    const quiz = created.scenes.find((scene) => scene.type === "quiz");
    if (!quiz || quiz.type !== "quiz") throw new Error("fixture quiz missing");
    const question = quiz.content.questions[0];
    await pool.execute(
      "INSERT INTO quiz_attempts (id, course_id, scene_id, question_id, selected_option_ids_json, correct, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [crypto.randomUUID(), created.id, quiz.id, question.id, JSON.stringify(question.correctOptionIds), true, Date.now()],
    );
    const regenerated = await new SceneGenerationService(repository, new MockAIAdapter()).revise(
      created.id, quiz.outlineId, created.revision, "mysql-quiz-regenerate", { instruction: "增加一个情境判断题", confirmQuizUpdate: true },
    );
    const replacement = regenerated.scenes.find((scene) => scene.outlineId === quiz.outlineId);
    const [rows] = await pool.execute<Array<RowDataPacket & { count: number }>>(
      "SELECT COUNT(*) AS count FROM quiz_attempts WHERE course_id = ? AND scene_id = ?", [created.id, quiz.id],
    );
    expect(replacement).toMatchObject({ type: "quiz" });
    expect(replacement?.id).not.toBe(quiz.id);
    expect(Number(rows[0].count)).toBe(1);
    expect((await new MySQLCourseRepository(pool).get(created.id))).toEqual(regenerated);
  });

  it("人工编辑 quiz 保留历史作答并按需写入撤回记录", async () => {
    const repository = new MySQLCourseRepository(pool);
    const created = await repository.create(materializeFixtureCourse(createFixtureCourse(`测验手动编辑 ${crypto.randomUUID()}`, 4)));
    cleanupIds.push(created.id);
    const quiz = created.scenes.find((scene) => scene.type === "quiz");
    if (!quiz || quiz.type !== "quiz") throw new Error("fixture quiz missing");
    const question = quiz.content.questions[0];
    await pool.execute(
      "INSERT INTO quiz_attempts (id, course_id, scene_id, question_id, selected_option_ids_json, correct, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [crypto.randomUUID(), created.id, quiz.id, question.id, JSON.stringify(question.correctOptionIds), true, Date.now()],
    );
    const editable = toEditableQuizQuestions(quiz.content);
    editable[0] = { type: "multiple_choice", prompt: "哪些属于事务特性？", options: ["原子性", "一致性", "随机性"], correctOptionIndexes: [0, 1], explanation: "原子性与一致性属于 ACID。" };
    const edited = await new QuizEditingService(repository).edit(created.id, quiz.outlineId, {
      expectedRevision: created.revision,
      confirmQuizUpdate: true,
      questions: editable,
      withdrawQuestionIds: [question.id],
    });
    const replacement = edited.scenes.find((scene) => scene.outlineId === quiz.outlineId);
    const [attemptRows] = await pool.execute<Array<RowDataPacket & { count: number }>>("SELECT COUNT(*) AS count FROM quiz_attempts WHERE course_id = ? AND scene_id = ?", [created.id, quiz.id]);
    const [withdrawRows] = await pool.execute<Array<RowDataPacket & { count: number }>>("SELECT COUNT(*) AS count FROM quiz_withdrawals WHERE course_id = ? AND question_id = ?", [created.id, question.id]);
    expect(replacement?.id).not.toBe(quiz.id);
    expect(replacement?.type === "quiz" && replacement.content.questions[0]).toMatchObject({ type: "multiple_choice", correctOptionIds: expect.any(Array) });
    expect(Number(attemptRows[0].count)).toBe(1);
    expect(Number(withdrawRows[0].count)).toBe(1);
  });

  it.each([6, 8])("%s 场景课程可实际落库并恢复不同类型的互动", async (count) => {
    const repository = new MySQLCourseRepository(pool);
    const draft = await repository.create(createCourseDraft(`Agent 编程 ${count} 场景 ${crypto.randomUUID()}`, count, { interactionMode: "required" }));
    cleanupIds.push(draft.id);
    let course = await new OutlineGenerationService(repository, new MockAIAdapter()).generate(draft.id, 0, "diversity-outline");
    const service = new SceneGenerationService(repository, new MockAIAdapter());
    for (const outline of course.outlines) course = await service.generate(course.id, outline.id, course.revision, `diversity-${outline.order}`);
    const recovered = await new MySQLCourseRepository(pool).get(course.id);
    expect(recovered?.status).toBe("ready");
    const types = recovered?.scenes.filter(scene => scene.type === "interactive").map(scene => scene.content.widgetType);
    expect(types).toEqual(count === 6 ? ["diagram", "simulation"] : ["diagram", "simulation", "code"]);
  });

  it("删除课程会级联删除 quiz_attempts", async () => {
    const repository = new MySQLCourseRepository(pool);
    const created = await repository.create(materializeFixtureCourse(createFixtureCourse(`级联删除 ${crypto.randomUUID()}`, 4)));
    const quizScene = created.scenes.find((scene) => scene.type === "quiz");
    if (!quizScene || quizScene.type !== "quiz") throw new Error("fixture quiz missing");
    const question = quizScene.content.questions[0];
    await pool.execute(
      "INSERT INTO quiz_attempts (id, course_id, scene_id, question_id, selected_option_ids_json, correct, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [crypto.randomUUID(), created.id, quizScene.id, question.id, JSON.stringify(question.correctOptionIds), true, Date.now()],
    );
    await repository.delete(created.id);
    const [rows] = await pool.execute<Array<RowDataPacket & { count: number }>>("SELECT COUNT(*) AS count FROM quiz_attempts WHERE course_id = ?", [created.id]);
    expect(Number(rows[0].count)).toBe(0);
  });

  it("答卷提交后写入 quiz_attempts 并可由新答卷仓储实例恢复", async () => {
    const courseRepository = new MySQLCourseRepository(pool);
    const course = await courseRepository.create(materializeFixtureCourse(createFixtureCourse(`作答恢复 ${crypto.randomUUID()}`, 4)));
    cleanupIds.push(course.id);
    const owner = crypto.randomUUID();
    const signal = new AbortController().signal;
    const sheet = await runAction(owner, course.id, { kind: "start", mode: "final", requestId: crypto.randomUUID(), count: 6, scope: { kind: "all" }, single: false }, signal);
    const answers = Object.fromEntries(sheet.questions.map((q) => [q.id, q.correctOptionIds]));
    await runAction(owner, course.id, { kind: "save", id: sheet.id, version: 0, index: 0, marked: [], answers, submit: true }, signal);
    const recovered = await new MySQLQuizSessionRepository(pool).readSheets(owner, course.id, sheet.id);
    expect(recovered[0]?.finished).toBe(true);
    expect(Object.values(recovered[0]?.results ?? {})).toEqual([true, true, true, true]);
    expect((await courseRepository.get(course.id))?.revision).toBe(course.revision);
  });

  it("读取损坏 JSON 聚合时返回 STORED_COURSE_INVALID", async () => {
    const repository = new MySQLCourseRepository(pool);
    const created = await repository.create(materializeFixtureCourse(createFixtureCourse(`损坏数据 ${crypto.randomUUID()}`, 4)));
    cleanupIds.push(created.id);
    await pool.execute("UPDATE courses SET scenes_json = JSON_ARRAY() WHERE id = ?", [created.id]);
    await expect(repository.get(created.id)).rejects.toBeInstanceOf(StoredCourseInvalidError);
  });

  it("Agent 会话、消息和 run 可跨仓储实例恢复并互斥", async () => {
    const courseRepository = new MySQLCourseRepository(pool);
    const course = await courseRepository.create(materializeFixtureCourse(createFixtureCourse(`Agent 会话 ${crypto.randomUUID()}`, 4)));
    cleanupIds.push(course.id);
    const first = new MySQLAgentSessionRepository(pool);
    const session = await first.createSession(course.id, "课程修订");
    const run = await first.startRun(session.id, course.revision, Date.now() + 60_000);
    await first.appendMessage(session.id, { sessionId: session.id, runId: run.id, role: "user", content: { text: "检查课堂", courseRevision: course.revision } });
    await expect(new MySQLAgentSessionRepository(pool).startRun(session.id, course.revision, Date.now() + 60_000)).rejects.toBeInstanceOf(AgentApplicationError);
    await first.finishRun(run.id, "completed", course.revision);
    const recovered = new MySQLAgentSessionRepository(pool);
    expect((await recovered.getSession(course.id, session.id))?.status).toBe("idle");
    expect((await recovered.listMessages(session.id))[0].content).toMatchObject({ text: "检查课堂" });
  });

  it("Agent 删除空闲会话时级联清理子记录，运行中会话仍被保护", async () => {
    const courseRepository = new MySQLCourseRepository(pool);
    const course = await courseRepository.create(materializeFixtureCourse(createFixtureCourse(`Agent 会话删除 ${crypto.randomUUID()}`, 4)));
    cleanupIds.push(course.id);
    const repository = new MySQLAgentSessionRepository(pool);
    const idle = await repository.createSession(course.id, "可删除会话");
    const completedRun = await repository.startRun(idle.id, course.revision, Date.now() + 60_000);
    await repository.appendMessage(idle.id, { sessionId: idle.id, runId: completedRun.id, role: "user", content: { text: "保留历史后删除" } });
    await repository.finishRun(completedRun.id, "completed", course.revision);
    const running = await repository.createSession(course.id, "运行中会话");
    await repository.startRun(running.id, course.revision, Date.now() + 60_000);

    await expect(repository.deleteSession(course.id, running.id)).rejects.toMatchObject({ code: "RUN_IN_PROGRESS" });
    const revisionBeforeDelete = (await courseRepository.get(course.id))?.revision;
    await repository.deleteSession(course.id, idle.id);
    const [sessionRows] = await pool.execute<Array<RowDataPacket & { count: number }>>("SELECT COUNT(*) AS count FROM agent_sessions WHERE id = ?", [idle.id]);
    const [messageRows] = await pool.execute<Array<RowDataPacket & { count: number }>>("SELECT COUNT(*) AS count FROM agent_messages WHERE session_id = ?", [idle.id]);
    const [runRows] = await pool.execute<Array<RowDataPacket & { count: number }>>("SELECT COUNT(*) AS count FROM agent_runs WHERE session_id = ?", [idle.id]);
    expect(Number(sessionRows[0].count)).toBe(0);
    expect(Number(messageRows[0].count)).toBe(0);
    expect(Number(runRows[0].count)).toBe(0);
    expect((await courseRepository.get(course.id))?.revision).toBe(revisionBeforeDelete);
  });

  it("Agent 确认只能由一个仓储实例原子领取，收尾不覆盖仍在运行的会话", async () => {
    const courseRepository = new MySQLCourseRepository(pool);
    const course = await courseRepository.create(materializeFixtureCourse(createFixtureCourse(`Agent 确认并发 ${crypto.randomUUID()}`, 4)));
    cleanupIds.push(course.id);
    const first = new MySQLAgentSessionRepository(pool);
    const second = new MySQLAgentSessionRepository(pool);
    const session = await first.createSession(course.id, "确认并发");
    const run = await first.startRun(session.id, course.revision, Date.now() + 60_000);
    const pending = await first.createConfirmation({
      sessionId: session.id, runId: run.id, callId: "claim-once", toolName: "edit_deck", baseRevision: course.revision,
      payload: { kind: "delete" }, summary: "删除页面", expiresAt: Date.now() + 60_000,
    });

    const claims = await Promise.all([first.claimConfirmation(pending.id), second.claimConfirmation(pending.id)]);
    expect(claims.filter((item) => item.claimed)).toHaveLength(1);
    await first.resolveConfirmation(pending.id, "completed", { ok: true });
    expect((await first.getSession(course.id, session.id))?.status).toBe("running");
    await first.finishRun(run.id, "completed", course.revision);
    expect((await second.getSession(course.id, session.id))?.status).toBe("idle");
  });

  it("Agent quiz 补丁保持 Scene ID，并保留既往历史作答", async () => {
    const repository = new MySQLCourseRepository(pool);
    const course = await repository.create(materializeFixtureCourse(createFixtureCourse(`Agent quiz ${crypto.randomUUID()}`, 4)));
    cleanupIds.push(course.id);
    const quiz = course.scenes.find((scene) => scene.type === "quiz");
    if (!quiz || quiz.type !== "quiz") throw new Error("fixture quiz missing");
    const question = quiz.content.questions[0];
    await pool.execute(
      "INSERT INTO quiz_attempts (id, course_id, scene_id, question_id, selected_option_ids_json, correct, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [crypto.randomUUID(), course.id, quiz.id, question.id, JSON.stringify(question.correctOptionIds), true, Date.now()],
    );
    const service = new CoursePatchService(repository);
    const prepared = await service.prepareScenePatch(course.id, {
      sceneId: quiz.id,
      expectedRevision: course.revision,
      intent: "缩短题干",
      operations: [
        { op: "str_replace", path: "/content/questions/0/prompt", oldText: "下列判断正确的是", newText: "说法正确的是" },
      ],
    });
    await service.commitPrepared(prepared);
    const saved = await repository.get(course.id);
    const savedQuiz = saved?.scenes.find((scene) => scene.id === quiz.id);
    const [rows] = await pool.execute<Array<RowDataPacket & { count: number }>>("SELECT COUNT(*) AS count FROM quiz_attempts WHERE course_id = ? AND scene_id = ?", [course.id, quiz.id]);
    expect(savedQuiz?.id).toBe(quiz.id);
    expect(savedQuiz?.type === "quiz" && savedQuiz.content.questions[0].prompt).toContain("说法正确的是");
    expect(Number(rows[0].count)).toBe(1);
  });

  it("连接不可用时返回可诊断的 DATABASE_UNAVAILABLE", async () => {
    const unavailablePool = mysql.createPool({ host: "127.0.0.1", port: 3307, user: "invalid", password: "invalid", database: "invalid", connectTimeout: 300 });
    try {
      await expect(new MySQLCourseRepository(unavailablePool).list()).rejects.toBeInstanceOf(DatabaseUnavailableError);
    } finally {
      await unavailablePool.end();
    }
  });

  it("文件夹归属独立保存，并支持保留课程或连同课程删除", async () => {
    const courses = new MySQLCourseRepository(pool);
    const folders = new MySQLCourseFolderRepository(pool);
    const course = await courses.create(createFixtureCourse(`文件夹归属 ${crypto.randomUUID()}`, 4));
    cleanupIds.push(course.id);
    const folder = await folders.create(`课程分组 ${crypto.randomUUID()}`);
    let destructiveFolderId: string | undefined;
    try {
      await folders.moveCourse(course.id, folder.id);
      expect(await folders.listMemberships()).toContainEqual(expect.objectContaining({ courseId: course.id, folderId: folder.id }));
      const unchanged = await courses.get(course.id);
      expect(unchanged).toMatchObject({ revision: course.revision, updatedAt: course.updatedAt });
      expect((await folders.rename(folder.id, "课程分组已改名"))?.name).toBe("课程分组已改名");
      expect(await folders.delete(folder.id, "unfile")).toEqual({ folderId: folder.id, deletedCourseIds: [] });
      expect((await folders.listMemberships()).some((item) => item.courseId === course.id)).toBe(false);
      expect(await courses.get(course.id)).not.toBeNull();

      const destructiveFolder = await folders.create(`待删除课程 ${crypto.randomUUID()}`);
      destructiveFolderId = destructiveFolder.id;
      await folders.moveCourse(course.id, destructiveFolder.id);
      expect(await folders.delete(destructiveFolder.id, "delete_courses")).toEqual({ folderId: destructiveFolder.id, deletedCourseIds: [course.id] });
      expect(await courses.get(course.id)).toBeNull();
    } finally {
      await folders.delete(folder.id);
      if (destructiveFolderId) await folders.delete(destructiveFolderId);
    }
  });

  it("生成运行可以原子累计、查询，并在单删或随文件夹删课后保留用量与标题快照", async () => {
    const courses = new MySQLCourseRepository(pool);
    const folders = new MySQLCourseFolderRepository(pool);
    const runs = new MySQLGenerationRunRepository(pool);
    const now = Date.now();

    const course1 = await courses.create(createCourseDraft(`运行指标单删 ${crypto.randomUUID()}`, 4));
    cleanupIds.push(course1.id);
    const run1 = await runs.create({
      courseId: course1.id,
      runType: "course_generation",
      status: "running",
      baseRevision: course1.revision,
      requestedSceneCount: 4,
      rootRequestId: "mysql-generation-run-1",
      startedAt: now,
      updatedAt: now,
    });
    cleanupRunIds.push(run1.id);
    await Promise.all([
      runs.appendMetrics(run1.id, { succeededSceneCount: 1, modelCalls: 1, inputTokens: 10, outputTokens: 5, usageStatus: "complete", activeDurationMs: 40, updatedAt: now + 1 }),
      runs.appendMetrics(run1.id, { failedSceneCount: 1, modelCalls: 2, usageStatus: "unavailable", activeDurationMs: 60, updatedAt: now + 2 }),
    ]);
    const accumulated = await runs.get(run1.id);
    expect(accumulated).toMatchObject({ succeededSceneCount: 1, failedSceneCount: 1, modelCalls: 3, inputTokens: 10, outputTokens: 5, usageStatus: "partial", activeDurationMs: 100 });
    expect((await runs.listForUsage(now - 1)).some((item) => item.id === run1.id && item.courseTitle === course1.title)).toBe(true);

    await courses.delete(course1.id);
    expect(await runs.get(run1.id)).toMatchObject({ id: run1.id, courseId: null, courseTitleSnapshot: course1.title });
    expect(await runs.listForUsage(now - 1)).toContainEqual(expect.objectContaining({ id: run1.id, courseId: null, courseTitle: course1.title }));

    const course2 = await courses.create(createCourseDraft(`运行指标组删 ${crypto.randomUUID()}`, 4));
    cleanupIds.push(course2.id);
    const run2 = await runs.create({
      courseId: course2.id,
      runType: "course_generation",
      status: "completed",
      baseRevision: course2.revision,
      requestedSceneCount: 4,
      rootRequestId: "mysql-generation-run-2",
      startedAt: now + 10,
      updatedAt: now + 10,
    });
    cleanupRunIds.push(run2.id);
    const folder = await folders.create(`待归档分组 ${crypto.randomUUID()}`);
    await folders.moveCourse(course2.id, folder.id);
    await folders.delete(folder.id, "delete_courses");
    expect(await runs.get(run2.id)).toMatchObject({ id: run2.id, courseId: null, courseTitleSnapshot: course2.title });
    expect(await runs.listForUsage(now - 1)).toContainEqual(expect.objectContaining({ id: run2.id, courseId: null, courseTitle: course2.title }));
  });
});
