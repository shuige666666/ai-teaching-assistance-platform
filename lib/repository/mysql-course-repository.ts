import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { Pool, PoolConnection } from "mysql2/promise";
import { CourseSchema, CURRENT_SCHEMA_VERSION, type Course, type CourseSummary } from "@/lib/domain/schemas";
import { getDatabasePool } from "@/lib/db/pool";
import { validateCourseMaterials } from "@/lib/materials/validation";
import type { CourseMaterial } from "@/lib/materials/types";
import {
  CourseConflictError,
  DatabaseUnavailableError,
  FutureCourseSchemaVersionError,
  LegacyCourseUnsupportedError,
  StoredCourseInvalidError,
  type CourseSaveOptions,
  type CourseRepository,
} from "./course-repository";

interface CourseRow extends RowDataPacket {
  id: string;
  schema_version: number;
  revision: string | number;
  topic: string;
  title: string;
  status: Course["status"];
  requested_scene_count: number;
  brief_json: unknown | null;
  outlines_json: unknown;
  scenes_json: unknown;
  scene_progress_json: unknown;
  outline_generation_json: unknown | null;
  active_operation_json: unknown | null;
  last_error_json: unknown | null;
  created_at: string | number;
  updated_at: string | number;
}

function decodeJson<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

/** 将数据库行恢复成 Course，并在返回业务层之前重新执行完整 Schema。 */
function mapCourseRow(row: CourseRow): Course {
  const schemaVersion = Number(row.schema_version);
  if (schemaVersion < CURRENT_SCHEMA_VERSION) throw new LegacyCourseUnsupportedError();
  if (schemaVersion > CURRENT_SCHEMA_VERSION) throw new FutureCourseSchemaVersionError();
  try {
    // 1. 把数据库中的 JSON 还原成课程对象，并检查字段是否完整。
    const briefDocument = decodeJson<{ brief: Course["brief"]; resolution: Course["briefResolution"] }>(row.brief_json);
    const storedCourse = {
      schemaVersion,
      id: row.id,
      topic: row.topic,
      title: row.title,
      requestedSceneCount: Number(row.requested_scene_count),
      status: row.status,
      revision: Number(row.revision),
      brief: briefDocument?.brief,
      briefResolution: briefDocument?.resolution,
      outlines: decodeJson(row.outlines_json),
      scenes: decodeJson(row.scenes_json),
      sceneProgress: decodeJson(row.scene_progress_json),
      outlineGeneration: row.outline_generation_json === null ? undefined : decodeJson(row.outline_generation_json),
      activeOperation: row.active_operation_json === null ? undefined : decodeJson(row.active_operation_json),
      lastError: row.last_error_json === null ? undefined : decodeJson(row.last_error_json),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
    return CourseSchema.parse(storedCourse);
  } catch (error) {
    throw new StoredCourseInvalidError({ cause: error });
  }
}

function valuesForCourse(course: Course): Array<string | number | null> {
  // 2. 把课程中的数组和对象转成 MySQL 可以保存的 JSON。
  return [
    course.id,
    course.schemaVersion,
    course.revision,
    course.topic,
    course.title,
    course.status,
    course.requestedSceneCount,
    JSON.stringify({ brief: course.brief, resolution: course.briefResolution }),
    JSON.stringify(course.outlines),
    JSON.stringify(course.scenes),
    JSON.stringify(course.sceneProgress),
    course.outlineGeneration ? JSON.stringify(course.outlineGeneration) : null,
    course.activeOperation ? JSON.stringify(course.activeOperation) : null,
    course.lastError ? JSON.stringify(course.lastError) : null,
    course.createdAt,
    course.updatedAt,
  ];
}

function isMysqlError(error: unknown): error is { code?: string } {
  return typeof error === "object" && error !== null && "code" in error;
}

function rethrowQueryError(error: unknown): never {
  if (error instanceof CourseConflictError || error instanceof StoredCourseInvalidError || error instanceof LegacyCourseUnsupportedError || error instanceof FutureCourseSchemaVersionError) throw error;
  if (isMysqlError(error) && error.code === "ER_DUP_ENTRY") throw new CourseConflictError();
  throw new DatabaseUnavailableError({ cause: error });
}

export class MySQLCourseRepository implements CourseRepository {
  constructor(private readonly pool: Pool = getDatabasePool()) {}

  /** 将通过 CourseSchema 的完整聚合写入 courses 主表。 */
  async create(course: Course): Promise<Course> {
    // 3. 写入前先检查课程数据。
    const parsed = CourseSchema.parse(course);
    try {
      await this.pool.execute<ResultSetHeader>(
        `INSERT INTO courses (
          id, schema_version, revision, topic, title, status, requested_scene_count,
          brief_json, outlines_json, scenes_json, scene_progress_json, outline_generation_json,
          active_operation_json, last_error_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        valuesForCourse(parsed),
      );
      return structuredClone(parsed);
    } catch (error) {
      rethrowQueryError(error);
    }
  }

  /** 按主键读取课程；数据库不存在该课程时明确返回 null。 */
  async get(id: string): Promise<Course | null> {
    let rows: CourseRow[];
    try {
      [rows] = await this.pool.execute<CourseRow[]>("SELECT * FROM courses WHERE id = ? LIMIT 1", [id]);
    } catch (error) {
      rethrowQueryError(error);
    }
    return rows.length === 0 ? null : mapCourseRow(rows[0]);
  }

  /** 读取并校验全部课程后生成首页摘要；若库内存在非 v7 数据则明确报错。 */
  async list(): Promise<CourseSummary[]> {
    let rows: CourseRow[];
    try {
      [rows] = await this.pool.query<CourseRow[]>("SELECT * FROM courses ORDER BY updated_at DESC");
    } catch (error) {
      rethrowQueryError(error);
    }
    return rows.map(mapCourseRow).map((course) => ({
      id: course.id,
      topic: course.topic,
      title: course.title,
      status: course.status,
      requestedSceneCount: course.requestedSceneCount,
      readySceneCount: course.sceneProgress.filter((item) => item.status === "ready").length,
      revision: course.revision,
      updatedAt: course.updatedAt,
    }));
  }

  /** 在短事务中用 revision 条件更新完整聚合，防止迟到响应覆盖新结果。 */
  async save(course: Course, expectedRevision: number, options: CourseSaveOptions = {}): Promise<Course> {
    if (course.revision !== expectedRevision) throw new CourseConflictError();
    const materials = options.replaceMaterials === undefined ? undefined : validateCourseMaterials(course.id, options.replaceMaterials);
    // 4. 保存时把课程版本号加一。
    const nextCourse = CourseSchema.parse({
      ...course,
      revision: expectedRevision + 1,
      updatedAt: Math.max(Date.now(), course.updatedAt),
    });
    let connection: PoolConnection | undefined;
    try {
      connection = await this.pool.getConnection();
      await connection.beginTransaction();
      // 5. 只有数据库版本号仍等于 expectedRevision 时才更新。
      const [result] = await connection.execute<ResultSetHeader>(
        `UPDATE courses SET
          schema_version = ?, revision = ?, topic = ?, title = ?, status = ?, requested_scene_count = ?,
          brief_json = ?, outlines_json = ?, scenes_json = ?, scene_progress_json = ?, outline_generation_json = ?,
          active_operation_json = ?, last_error_json = ?, created_at = ?, updated_at = ?
        WHERE id = ? AND revision = ?`,
        [
          nextCourse.schemaVersion,
          nextCourse.revision,
          nextCourse.topic,
          nextCourse.title,
          nextCourse.status,
          nextCourse.requestedSceneCount,
          JSON.stringify({ brief: nextCourse.brief, resolution: nextCourse.briefResolution }),
          JSON.stringify(nextCourse.outlines),
          JSON.stringify(nextCourse.scenes),
          JSON.stringify(nextCourse.sceneProgress),
          nextCourse.outlineGeneration ? JSON.stringify(nextCourse.outlineGeneration) : null,
          nextCourse.activeOperation ? JSON.stringify(nextCourse.activeOperation) : null,
          nextCourse.lastError ? JSON.stringify(nextCourse.lastError) : null,
          nextCourse.createdAt,
          nextCourse.updatedAt,
          nextCourse.id,
          expectedRevision,
        ],
      );
      if (result.affectedRows !== 1) throw new CourseConflictError();
      // 材料替换与旧大纲失效一起提交，防止并发生成读取到新材料和旧大纲的混合状态。
      if (materials) {
        await connection.execute("DELETE FROM course_materials WHERE course_id = ?", [course.id]);
        for (const [index, material] of materials.entries()) {
          await connection.execute("INSERT INTO course_materials (id, course_id, position, document_json) VALUES (?, ?, ?, ?)",
            [material.id, course.id, index + 1, JSON.stringify(material)]);
        }
      }
      // 仅撤回教师确认有误的版本，与替换后的课程同事务发布。
      for (const questionId of options.withdrawQuestionIds ?? []) {
        await connection.execute("INSERT IGNORE INTO quiz_withdrawals (course_id,question_id,withdrawn_at) VALUES (?,?,?)",
          [course.id, questionId, Date.now()]);
      }
      await connection.commit();
      return structuredClone(nextCourse);
    } catch (error) {
      if (connection) await connection.rollback();
      rethrowQueryError(error);
    } finally {
      connection?.release();
    }
    throw new DatabaseUnavailableError();
  }

  /** 按上传顺序恢复材料，正文不进入首页课程列表。 */
  async listMaterials(courseId: string): Promise<CourseMaterial[]> {
    try {
      const [rows] = await this.pool.execute<RowDataPacket[]>("SELECT document_json FROM course_materials WHERE course_id = ? ORDER BY position", [courseId]);
      return validateCourseMaterials(courseId, rows.map((row) => decodeJson(row.document_json)));
    } catch (error) {
      rethrowQueryError(error);
    }
  }

  /** 删除聚合根前先固化 generation_runs 的课程标题快照；其余关联行由外键级联或置空。 */
  async delete(id: string): Promise<void> {
    let connection: PoolConnection | undefined;
    try {
      connection = await this.pool.getConnection();
      await connection.beginTransaction();
      await connection.execute<ResultSetHeader>(
        "UPDATE generation_runs r JOIN courses c ON c.id = r.course_id SET r.course_title_snapshot = c.title WHERE r.course_id = ?",
        [id],
      );
      await connection.execute<ResultSetHeader>("DELETE FROM courses WHERE id = ?", [id]);
      await connection.commit();
    } catch (error) {
      if (connection) await connection.rollback();
      rethrowQueryError(error);
    } finally {
      connection?.release();
    }
  }
}
