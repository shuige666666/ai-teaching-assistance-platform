import { randomUUID } from "node:crypto";
import type { RowDataPacket, ResultSetHeader } from "mysql2";
import { getDatabasePool } from "@/lib/db/pool";
import type { Sheet, Question } from "@/lib/domain/quiz-session";

/** 按匿名浏览器和课程读取，答题归属不接受客户端自行指定。 */
export async function readSheets(owner: string, courseId: string, id?: string) {
  const [rows] = await getDatabasePool().execute<RowDataPacket[]>(
    "SELECT payload FROM quiz_sessions WHERE owner_id=? AND course_id=?" +
      (id ? " AND id=?" : " ORDER BY updated_at DESC LIMIT 30"),
    id ? [owner, courseId, id] : [owner, courseId],
  );
  if (!rows.length) return [];
  const [voids] = await getDatabasePool().execute<RowDataPacket[]>(
    "SELECT question_id FROM quiz_withdrawals WHERE course_id=?",
    [courseId],
  );
  const ids = new Set(voids.map((r) => r.question_id));
  return rows.map(({ payload }) => {
    const sheet: Sheet = typeof payload === "string" ? JSON.parse(payload) : payload;
    sheet.withdrawn = sheet.questions.map((q) => q.id).filter((id) => ids.has(id));
    return sheet;
  });
}

/** 用创建请求 ID 抵抗重复点击。 */
export async function createSheet(owner: string, request: string, s: Sheet) {
  const db = getDatabasePool();
  await db.execute(
    "INSERT INTO quiz_sessions(id,owner_id,course_id,request_id,payload,updated_at) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id",
    [s.id, owner, s.courseId, request, JSON.stringify(s), s.updatedAt],
  );
  const [rows] = await db.execute<RowDataPacket[]>(
    "SELECT id FROM quiz_sessions WHERE owner_id=? AND course_id=? AND request_id=?",
    [owner, s.courseId, request],
  );
  return (await readSheets(owner, s.courseId, rows[0].id))[0];
}

/** 同一事务提交答卷和正式作答。并发提交只有一个版本能写入。 */
export async function commitSheet(owner: string, s: Sheet, added: Question[] = []) {
  const db = await getDatabasePool().getConnection();
  const before = s.version;
  const next = { ...s, version: before + 1, updatedAt: Date.now() };
  try {
    await db.beginTransaction();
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
    return next;
  } catch (e) {
    await db.rollback();
    throw e;
  } finally {
    db.release();
  }
}
