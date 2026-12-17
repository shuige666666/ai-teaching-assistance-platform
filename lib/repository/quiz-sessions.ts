import { randomUUID } from "node:crypto";
import type { RowDataPacket, ResultSetHeader } from "mysql2";
import type { Pool } from "mysql2/promise";
import { getDatabasePool } from "@/lib/db/pool";
import type { Sheet, Question } from "@/lib/domain/quiz-session";
import type { QuizSessionRepository, RetiredFinalQuestion } from "./quiz-session-repository";

function stripTransientFields(sheet: Sheet): Omit<Sheet, "withdrawn"> {
  const { withdrawn, ...rest } = sheet;
  void withdrawn;
  return rest;
}

function hydrateSheet(payload: unknown, withdrawnIds: ReadonlySet<string>): Sheet {
  const parsed: Sheet = typeof payload === "string" ? JSON.parse(payload) : structuredClone(payload);
  return {
    ...parsed,
    withdrawn: parsed.questions.map((q) => q.id).filter((id) => withdrawnIds.has(id)),
  };
}

export class MySQLQuizSessionRepository implements QuizSessionRepository {
  constructor(private readonly pool: Pool = getDatabasePool()) {}

  /** 按匿名浏览器和课程读取，答题归属不接受客户端自行指定。 */
  async readSheets(owner: string, courseId: string, id?: string): Promise<Sheet[]> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT payload FROM quiz_sessions WHERE owner_id=? AND course_id=?" +
        (id ? " AND id=?" : " ORDER BY updated_at DESC LIMIT 30"),
      id ? [owner, courseId, id] : [owner, courseId],
    );
    if (!rows.length) return [];
    const [voids] = await this.pool.execute<RowDataPacket[]>(
      "SELECT question_id FROM quiz_withdrawals WHERE course_id=?",
      [courseId],
    );
    const ids = new Set(voids.map((r) => String(r.question_id)));
    return rows.map(({ payload }) => hydrateSheet(payload, ids));
  }

  /** 用创建请求 ID 抵抗重复点击。 */
  async createSheet(owner: string, requestId: string, s: Sheet): Promise<Sheet> {
    await this.pool.execute(
      "INSERT INTO quiz_sessions(id,owner_id,course_id,request_id,payload,updated_at) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id",
      [s.id, owner, s.courseId, requestId, JSON.stringify(stripTransientFields(s)), s.updatedAt],
    );
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT id FROM quiz_sessions WHERE owner_id=? AND course_id=? AND request_id=?",
      [owner, s.courseId, requestId],
    );
    return (await this.readSheets(owner, s.courseId, String(rows[0].id)))[0];
  }

  /** 同一事务提交答卷和正式作答。并发提交只有一个版本能写入，且事务内复核撤回状态。 */
  async commitSheet(
    owner: string,
    s: Sheet,
    added: Question[] = [],
    options: { rejectWithdrawn?: boolean } = {},
  ): Promise<Sheet | "withdrawn" | null> {
    const db = await this.pool.getConnection();
    const before = s.version;
    const next: Sheet = { ...stripTransientFields(s), version: before + 1, updatedAt: Date.now() };
    try {
      await db.beginTransaction();
      if (options.rejectWithdrawn && next.questions.length > 0) {
        const placeholders = next.questions.map(() => "?").join(", ");
        const [voidRows] = await db.execute<RowDataPacket[]>(
          `SELECT question_id FROM quiz_withdrawals WHERE course_id = ? AND question_id IN (${placeholders}) LIMIT 1`,
          [next.courseId, ...next.questions.map((q) => q.id)],
        );
        if (voidRows.length > 0) {
          await db.rollback();
          return "withdrawn";
        }
      }
      const [r] = await db.execute<ResultSetHeader>(
        "UPDATE quiz_sessions SET payload=?,version=?,updated_at=? WHERE id=? AND owner_id=? AND version=?",
        [JSON.stringify(next), next.version, next.updatedAt, s.id, owner, before],
      );
      if (!r.affectedRows) {
        await db.rollback();
        return null;
      }
      const group = randomUUID();
      for (const q of added) {
        await db.execute(
          "INSERT INTO quiz_attempts (id,course_id,scene_id,question_id,selected_option_ids_json,correct,submitted_at,session_id,position_in_session,submission_group,used_hint) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          [
            randomUUID(),
            s.courseId,
            s.sceneId ?? null,
            q.id,
            JSON.stringify(s.answers[q.id]),
            s.results[q.id],
            next.updatedAt,
            s.id,
            s.questions.indexOf(q) + 1,
            group,
            s.hints.includes(q.id),
          ],
        );
      }
      await db.commit();
      return { ...next, withdrawn: s.withdrawn };
    } catch (e) {
      await db.rollback();
      throw e;
    } finally {
      db.release();
    }
  }

  async listRetiredFinalQuestions(courseId: string, activeQuestionIds: readonly string[]): Promise<RetiredFinalQuestion[]> {
    const active = new Set(activeQuestionIds);
    const [voidRows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT question_id FROM quiz_withdrawals WHERE course_id = ?",
      [courseId],
    );
    const withdrawn = new Set(voidRows.map((row) => String(row.question_id)));
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT payload, updated_at FROM quiz_sessions WHERE course_id = ? ORDER BY updated_at DESC",
      [courseId],
    );
    const byId = new Map<string, RetiredFinalQuestion>();
    for (const row of rows) {
      const sheet: Sheet = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
      if (sheet.mode !== "final") continue;
      for (const q of sheet.questions) {
        if (active.has(q.id) || withdrawn.has(q.id) || byId.has(q.id)) continue;
        byId.set(q.id, {
          id: q.id,
          prompt: q.prompt,
          pointName: q.task?.point.name,
          updatedAt: Number(row.updated_at),
        });
      }
    }
    return [...byId.values()];
  }

  async hasQuestionInHistory(courseId: string, questionId: string): Promise<boolean> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      "SELECT payload FROM quiz_sessions WHERE course_id = ?",
      [courseId],
    );
    for (const row of rows) {
      const sheet: Sheet = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
      if (sheet.questions.some((q) => q.id === questionId)) return true;
    }
    return false;
  }
}

export class InMemoryQuizSessionRepository implements QuizSessionRepository {
  private readonly sheets = new Map<string, { owner: string; requestId: string; sheet: Sheet }>();

  constructor(private readonly getWithdrawals: (courseId: string) => Set<string> = () => new Set()) {}

  async readSheets(owner: string, courseId: string, id?: string): Promise<Sheet[]> {
    const withdrawn = this.getWithdrawals(courseId);
    const matched = [...this.sheets.values()]
      .filter((entry) => entry.owner === owner && entry.sheet.courseId === courseId && (!id || entry.sheet.id === id))
      .sort((a, b) => b.sheet.updatedAt - a.sheet.updatedAt)
      .slice(0, 30);
    return matched.map((entry) => hydrateSheet(entry.sheet, withdrawn));
  }

  async createSheet(owner: string, requestId: string, s: Sheet): Promise<Sheet> {
    const existing = [...this.sheets.values()].find(
      (entry) => entry.owner === owner && entry.sheet.courseId === s.courseId && entry.requestId === requestId,
    );
    if (existing) return hydrateSheet(existing.sheet, this.getWithdrawals(s.courseId));
    const stored = structuredClone(stripTransientFields(s)) as Sheet;
    this.sheets.set(s.id, { owner, requestId, sheet: stored });
    return hydrateSheet(stored, this.getWithdrawals(s.courseId));
  }

  async commitSheet(
    owner: string,
    s: Sheet,
    added: Question[] = [],
    options: { rejectWithdrawn?: boolean } = {},
  ): Promise<Sheet | "withdrawn" | null> {
    void added;
    const entry = this.sheets.get(s.id);
    if (!entry || entry.owner !== owner || entry.sheet.version !== s.version) return null;
    const withdrawn = this.getWithdrawals(s.courseId);
    if (options.rejectWithdrawn && s.questions.some((q) => withdrawn.has(q.id))) return "withdrawn";
    const next: Sheet = { ...stripTransientFields(s), version: s.version + 1, updatedAt: Date.now() };
    entry.sheet = structuredClone(next);
    return hydrateSheet(next, withdrawn);
  }

  async listRetiredFinalQuestions(courseId: string, activeQuestionIds: readonly string[]): Promise<RetiredFinalQuestion[]> {
    const active = new Set(activeQuestionIds);
    const withdrawn = this.getWithdrawals(courseId);
    const byId = new Map<string, RetiredFinalQuestion>();
    const rows = [...this.sheets.values()]
      .filter((entry) => entry.sheet.courseId === courseId && entry.sheet.mode === "final")
      .sort((a, b) => b.sheet.updatedAt - a.sheet.updatedAt);
    for (const entry of rows) {
      for (const q of entry.sheet.questions) {
        if (active.has(q.id) || withdrawn.has(q.id) || byId.has(q.id)) continue;
        byId.set(q.id, { id: q.id, prompt: q.prompt, pointName: q.task?.point.name, updatedAt: entry.sheet.updatedAt });
      }
    }
    return [...byId.values()];
  }

  async hasQuestionInHistory(courseId: string, questionId: string): Promise<boolean> {
    return [...this.sheets.values()].some(
      (entry) => entry.sheet.courseId === courseId && entry.sheet.questions.some((q) => q.id === questionId),
    );
  }
}
