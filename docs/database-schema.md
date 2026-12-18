# 数据库结构说明（MySQL 8.0+）

> 适用范围：基于当前正式主链 **Course v7（Stage 4.6）**，对应 [`migrations/001`～`011`](../migrations/) 与 [`scripts/migrate.mjs`](../scripts/migrate.mjs)。  
> 存储引擎：`InnoDB` · 字符集：`utf8mb4` · 排序规则：`utf8mb4_0900_ai_ci`。  
> 系统采用 `mysql2/promise` 连接池与参数化 SQL（不引入 ORM），通过版本化迁移表 `schema_migrations` 自动追踪已应用的迁移脚本，总计包含 **12 张业务表** 与 **1 张迁移元数据表**。

---

## 1. 实体关系总览（ER 图）

```mermaid
erDiagram
    courses ||--o{ course_materials : "拥有教学材料 (CASCADE)"
    courses ||--o| course_folder_memberships : "归属单层文件夹 (CASCADE)"
    course_folders ||--o{ course_folder_memberships : "包含课程 (CASCADE)"
    courses ||--o{ generation_runs : "生成运行统计 (SET NULL)"
    courses ||--o{ quiz_sessions : "末测/练习答卷快照 (CASCADE)"
    courses ||--o{ quiz_withdrawals : "错题版本撤回 (CASCADE)"
    courses ||--o{ quiz_attempts : "结构化作答记录 (CASCADE)"
    courses ||--o{ agent_sessions : "智能对话会话 (CASCADE)"
    agent_sessions ||--o{ agent_runs : "单轮运行轨迹 (CASCADE)"
    agent_sessions ||--o{ agent_messages : "对话消息流 (CASCADE)"
    agent_runs ||--o{ agent_messages : "关联运行 (SET NULL)"
    agent_sessions ||--o{ agent_confirmations : "高风险确认 (CASCADE)"
    agent_runs ||--o{ agent_confirmations : "触发确认 (CASCADE)"
```

设计原则：
- **课程聚合根与外围事实分离**：`courses` 表保存课程的唯一最新状态（`Course v7` 聚合，带乐观并发版本号 `revision`）；教学材料、答卷快照、作答记录、Agent 对话、生成运行用量与文件夹归属分别拆分至独立关系表，避免单表 JSON 膨胀或并发覆盖。
- **删课后保留统计快照**：自迁移 `011` 起，`generation_runs.course_id` 改为 `ON DELETE SET NULL` 并保留 `course_title_snapshot`，删除课程后仍可在 `/settings` 查看历史调用与 token 汇总。

---

## 2. 迁移脚本清单（`migrations/001`～`011`）

| 迁移文件 | 主要变更 |
| :--- | :--- |
| [001_initial_schema.sql](../migrations/001_initial_schema.sql) | 创建核心课程表 `courses` 与初始测验作答表 `quiz_attempts` |
| [002_course_brief.sql](../migrations/002_course_brief.sql) | `courses` 新增 `brief_json`（CourseBrief 与来源解析状态） |
| [003_scene_count_range.sql](../migrations/003_scene_count_range.sql) | 将 `chk_courses_scene_count` 约束扩展为 `BETWEEN 3 AND 8`（应用层新课限定 `4～8`） |
| [004_quiz_multiple_choice.sql](../migrations/004_quiz_multiple_choice.sql) | `quiz_attempts` 新增 `selected_option_ids_json` 支持单选/多选集合判分，`selected_option_id` 改为可空 |
| [005_course_agent.sql](../migrations/005_course_agent.sql) | 创建智能对话 4 表：`agent_sessions`、`agent_runs`、`agent_messages`、`agent_confirmations` |
| [006_agent_run_metrics.sql](../migrations/006_agent_run_metrics.sql) | `agent_runs` 新增 `metrics_json` 记录单轮模型/工具调用与 token 统计 |
| [007_generation_runs.sql](../migrations/007_generation_runs.sql) | 创建独立生成运行统计表 `generation_runs` |
| [008_course_folders.sql](../migrations/008_course_folders.sql) | 创建课程库文件夹表 `course_folders` 与一对一归属表 `course_folder_memberships` |
| [009_course_materials.sql](../migrations/009_course_materials.sql) | 创建教学材料原文表 `course_materials` |
| [010_quiz_sessions.sql](../migrations/010_quiz_sessions.sql) | 创建答卷快照表 `quiz_sessions`、撤回表 `quiz_withdrawals`，并扩展 `quiz_attempts` 支持 `session_id`、`position_in_session`、`submission_group`、`used_hint` |
| [011_generation_runs_preserve_on_delete.sql](../migrations/011_generation_runs_preserve_on_delete.sql) | `generation_runs` 新增 `course_title_snapshot`，外键改为 `ON DELETE SET NULL` |

---

## 3. 业务表详细结构

### 3.1 课程主表与组织视图

#### `courses` — 课程聚合根主表（`001`、`002`、`003`）

| 字段 | 类型 | 约束 / 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `CHAR(36)` | `PK, NOT NULL` | 课程 UUID |
| `schema_version` | `SMALLINT UNSIGNED` | `NOT NULL` | 领域契约版本（当前固定 `7`） |
| `revision` | `BIGINT UNSIGNED` | `NOT NULL, CHECK >= 0` | 乐观并发控制版本号 |
| `topic` | `VARCHAR(500)` | `NOT NULL` | 用户原始教学主题 |
| `title` | `VARCHAR(120)` | `NOT NULL` | 课程展示标题 |
| `status` | `VARCHAR(32)` | `NOT NULL` | `draft / outlining / outline_ready / generating / partial_failed / ready / failed` |
| `requested_scene_count` | `TINYINT UNSIGNED` | `NOT NULL, CHECK 3..8` | 请求场景数（新课界面为 `4～8`） |
| `brief_json` | `JSON` | `NULL` | `{ brief, briefResolution }`（`CourseBrief` 与来源追溯） |
| `outlines_json` | `JSON` | `NOT NULL` | `SceneOutline[]`（含 `sourceBlockIds`、末测大纲内含 `assessmentPlan`） |
| `scenes_json` | `JSON` | `NOT NULL` | `Scene[]`（`slide / interactive / quiz` 内容、讲稿与 `Action[]`） |
| `scene_progress_json` | `JSON` | `NOT NULL` | `SceneProgress[]`（每场状态、尝试次数与错误诊断） |
| `outline_generation_json` | `JSON` | `NULL` | 大纲阶段 `GenerationMetadata` |
| `active_operation_json` | `JSON` | `NULL` | 租约锁 `{ id, stage, purpose?, outlineId?, startedAt, expiresAt }` |
| `last_error_json` | `JSON` | `NULL` | 最近一次脱敏错误 `DomainError` |
| `created_at` | `BIGINT UNSIGNED` | `NOT NULL` | 创建时间戳（毫秒） |
| `updated_at` | `BIGINT UNSIGNED` | `NOT NULL` | 更新时间戳（毫秒） |

- 索引：`idx_courses_updated_at (updated_at)`、`idx_courses_status (status)`。

#### `course_materials` — 课程教学材料原文表（`009`）

| 字段 | 类型 | 约束 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `CHAR(36)` | `PK, NOT NULL` | 材料 UUID |
| `course_id` | `CHAR(36)` | `NOT NULL, FK → courses(id) ON DELETE CASCADE` | 所属课程 |
| `position` | `TINYINT UNSIGNED` | `NOT NULL` | 课程内排序位（最多 3 份材料） |
| `document_json` | `JSON` | `NOT NULL` | `CourseMaterial`（文件名、MIME、SHA-256、页码范围、分块 `blocks[]`） |

- 唯一约束：`uq_course_material_position (course_id, position)`。

#### `course_folders` 与 `course_folder_memberships` — 单层文件夹管理（`008`）

- **`course_folders`**：`id CHAR(36) PK`、`name VARCHAR(80) UNIQUE`、`sort_order INT UNSIGNED DEFAULT 0`、`created_at BIGINT UNSIGNED`、`updated_at BIGINT UNSIGNED`。索引：`idx_course_folders_order (sort_order, created_at)`。
- **`course_folder_memberships`**：`course_id CHAR(36) PK FK → courses(id) ON DELETE CASCADE`、`folder_id CHAR(36) FK → course_folders(id) ON DELETE CASCADE`、`moved_at BIGINT UNSIGNED`。以 `course_id` 为主键保证一门课程最多归属一个文件夹，移动操作不推进 `courses.revision`。

---

### 3.2 测验、练习与知识追踪预留表

#### `quiz_sessions` — 末测与独立练习答卷快照表（`010`）

| 字段 | 类型 | 约束 / 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `CHAR(36)` | `PK, NOT NULL` | 答卷会话 UUID |
| `course_id` | `CHAR(36)` | `NOT NULL, FK → courses(id) ON DELETE CASCADE` | 关联课程 |
| `owner_id` | `CHAR(36)` | `NOT NULL` | 匿名浏览器访问者 UUID（`quiz-visitor` Cookie） |
| `request_id` | `CHAR(36)` | `NOT NULL` | 创建幂等请求 ID |
| `version` | `INT UNSIGNED` | `NOT NULL, DEFAULT 0` | 答卷乐观并发版本号 |
| `payload` | `JSON` | `NOT NULL` | 完整 `Sheet` 快照（含 `mode`、`scope`、`kcSnapshot`、`mapVersion`、`tasks[]`、完整题目与标准答案、`answers`、`marked`、`hints`、`results`） |
| `updated_at` | `BIGINT UNSIGNED` | `NOT NULL` | 更新时间戳（毫秒） |

- 唯一约束与索引：`uq_session_create (owner_id, course_id, request_id)`、`idx_session_history (course_id, owner_id, updated_at)`。
- 安全边界：标准答案与解析仅保存在服务端 `payload`；接口通过 `studentSheet()` 裁剪，末测交卷前及练习单题提交前不下发答案与解析。

#### `quiz_withdrawals` — 错题版本撤回记录表（`010`）

| 字段 | 类型 | 约束 | 说明 |
| :--- | :--- | :--- | :--- |
| `question_id` | `CHAR(36)` | `PK, NOT NULL` | 教师明确撤回的旧题版本 UUID |
| `course_id` | `CHAR(36)` | `NOT NULL, FK → courses(id) ON DELETE CASCADE` | 所属课程 |
| `withdrawn_at` | `BIGINT UNSIGNED` | `NOT NULL` | 撤回时间戳（毫秒） |

#### `quiz_attempts` — 逐题结构化作答记录表（`001`、`004`、`010`）

| 字段 | 类型 | 约束 / 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `CHAR(36)` | `PK, NOT NULL` | 作答记录 UUID |
| `course_id` | `CHAR(36)` | `NOT NULL, FK → courses(id) ON DELETE CASCADE` | 所属课程 |
| `scene_id` | `CHAR(36)` | `NULL` | 末测场景 ID（独立练习为 `NULL`） |
| `question_id` | `CHAR(36)` | `NOT NULL` | 题目版本 UUID |
| `selected_option_id` | `CHAR(36)` | `NULL` | 早期单选兼容列 |
| `selected_option_ids_json` | `JSON` | `NOT NULL` | 已选选项 ID 数组（支持单选与多选） |
| `correct` | `BOOLEAN` | `NOT NULL` | 服务端集合完全匹配判分结果 |
| `submitted_at` | `BIGINT UNSIGNED` | `NOT NULL` | 提交时间戳（毫秒） |
| `session_id` | `CHAR(36)` | `NULL` | 所属 `quiz_sessions.id` |
| `position_in_session` | `TINYINT UNSIGNED` | `NULL` | 题目在答卷中的序号（0-based） |
| `submission_group` | `CHAR(36)` | `NULL` | 同次整卷提交批次 ID（供 Stage 5 KT 屏蔽同批推理泄露） |
| `used_hint` | `BOOLEAN` | `NOT NULL, DEFAULT FALSE` | 作答前是否查看过提示 |

- 索引与唯一约束：`idx_quiz_attempts_course_id (course_id)`、`uq_session_answer (session_id, question_id)`。

---

### 3.3 课堂「智能对话」Agent 表（`005`、`006`）

#### `agent_sessions` — 对话会话表
- `id CHAR(36) PK`、`course_id CHAR(36) FK → courses(id) ON DELETE CASCADE`、`title VARCHAR(120)`、`status VARCHAR(32)`（`idle / running / waiting_confirmation`）、`created_at BIGINT UNSIGNED`、`updated_at BIGINT UNSIGNED`。
- 索引：`idx_agent_sessions_course_updated (course_id, updated_at)`。

#### `agent_runs` — 对话轮次运行记录表
- `id CHAR(36) PK`、`session_id CHAR(36) FK → agent_sessions(id) ON DELETE CASCADE`、`status VARCHAR(32)`（`running / completed / failed / cancelled / waiting_confirmation / interrupted`）、`base_revision BIGINT UNSIGNED`、`final_revision BIGINT UNSIGNED NULL`、`deadline_at BIGINT UNSIGNED`、`error_text VARCHAR(1000) NULL`、`metrics_json JSON NULL`（`006` 增补：模型/工具调用次数与 token）、`created_at BIGINT UNSIGNED`、`finished_at BIGINT UNSIGNED NULL`。
- 索引：`idx_agent_runs_session_created (session_id, created_at)`、`idx_agent_runs_active (session_id, status, deadline_at)`。

#### `agent_messages` — 对话消息流表
- `id CHAR(36) PK`、`session_id CHAR(36) FK → agent_sessions(id) ON DELETE CASCADE`、`run_id CHAR(36) NULL FK → agent_runs(id) ON DELETE SET NULL`、`sequence_no INT UNSIGNED`、`role VARCHAR(16)`（`user / assistant`）、`content_json JSON`、`created_at BIGINT UNSIGNED`。
- 唯一约束与索引：`uq_agent_messages_sequence (session_id, sequence_no)`、`idx_agent_messages_session (session_id, sequence_no)`。

#### `agent_confirmations` — 写操作结构化确认表
- `id CHAR(36) PK`、`session_id CHAR(36) FK → agent_sessions(id) ON DELETE CASCADE`、`run_id CHAR(36) FK → agent_runs(id) ON DELETE CASCADE`、`call_id VARCHAR(120)`、`tool_name VARCHAR(80)`、`status VARCHAR(32)`（`pending / executing / completed / cancelled / expired / failed`）、`base_revision BIGINT UNSIGNED`、`payload_json JSON`、`result_json JSON NULL`、`summary VARCHAR(500)`、`expires_at BIGINT UNSIGNED`、`created_at BIGINT UNSIGNED`、`updated_at BIGINT UNSIGNED`。
- 唯一约束与索引：`uq_agent_confirmations_call (session_id, call_id)`、`idx_agent_confirmations_pending (session_id, status, expires_at)`。

---

### 3.4 生成运行指标与迁移元数据表

#### `generation_runs` — 整课/批次/重试生成统计表（`007`、`011`）

| 字段 | 类型 | 约束 / 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `CHAR(36)` | `PK, NOT NULL` | 运行记录 UUID |
| `course_id` | `CHAR(36)` | `NULL, FK → courses(id) ON DELETE SET NULL` | 关联课程（删课后置 `NULL`） |
| `course_title_snapshot` | `VARCHAR(120)` | `NULL` | 删课前写入的课程标题快照（`011`） |
| `run_type` | `VARCHAR(32)` | `NOT NULL` | `course_generation / scene_batch / scene_retry` |
| `status` | `VARCHAR(32)` | `NOT NULL` | `running / awaiting_review / awaiting_generation / completed / partial_failed / failed / cancelled / interrupted / superseded` |
| `provider` / `model` / `prompt_version` / `method_version` / `root_request_id` | `VARCHAR` | `NULL` | 当次运行来源与追踪标识 |
| `base_revision` / `final_revision` | `BIGINT UNSIGNED` | `NOT NULL` / `NULL` | 起止课程版本号 |
| `requested_scene_count` / `succeeded_scene_count` / `failed_scene_count` / `first_pass_succeeded_count` | `TINYINT UNSIGNED` | `NOT NULL, DEFAULT 0` | 场景完成统计 |
| `model_calls` / `repair_count` / `repair_succeeded_count` | `INT UNSIGNED` | `NOT NULL, DEFAULT 0` | 模型调用与修复计数 |
| `input_tokens` / `output_tokens` | `BIGINT UNSIGNED` | `NULL` | 可观测 token 消耗 |
| `usage_status` | `VARCHAR(16)` | `NOT NULL, DEFAULT 'unavailable'` | `complete / partial / unavailable` |
| `active_duration_ms` | `BIGINT UNSIGNED` | `NOT NULL, DEFAULT 0` | 实际模型生成有效耗时（不含人工审核等待） |
| `error_code` / `config_json` | `VARCHAR(64)` / `JSON` | `NULL` | 错误码与脱敏配置快照 |
| `started_at` / `finished_at` / `updated_at` | `BIGINT UNSIGNED` | `NOT NULL` / `NULL` / `NOT NULL` | 时间戳（毫秒） |

- 索引：`idx_generation_runs_course_time (course_id, started_at)`、`idx_generation_runs_status_time (status, started_at)`、`idx_generation_runs_model_time (model, started_at)`。

#### `schema_migrations` — 迁移版本记录表（`scripts/migrate.mjs` 自动维护）
- `version VARCHAR(64) PK`（如 `"001"`～`"011"`）、`filename VARCHAR(255)`、`applied_at BIGINT UNSIGNED`。

---

## 4. Course v7 核心 JSON 契约摘要

业务代码在 [`lib/domain/schemas.ts`](../lib/domain/schemas.ts) 与 [`lib/domain/assessment.ts`](../lib/domain/assessment.ts) 通过 Zod 严格校验以下核心嵌套结构：

- **`outlines_json`（`SceneOutline[]`）**：
  - 每个教学场景包含 `id`、`type`（`slide | interactive | quiz`）、`role`、`title`、`teachingObjective`、`keyPoints`（`2～5` 条）、`misconceptions`、`order`、`sourceBlockIds`。
  - 末项固定为 `type: "quiz"`、`role: "assessment"`，携带课程唯一 **`assessmentPlan`**：
    - `mapVersion`（版本锚点）、`kcs[]`（`1～12` 个知识点，含 `status: "confirmed" | "provisional"`）、`points[]`（`1～35` 个细分考点，绑定 `kcId` 与来源页 `outlineId`）、`slots[]`（`3～5` 个末测题位指向 `point.id`）。
- **`scenes_json`（`Scene[]`）**：
  - `slide`：`content.canvas` 为 `1000 × 562.5` 逻辑画布，包含 `text / shape / line / code / chart / table` 元素与主题色板；
  - `interactive`：`widgetType`（`diagram | simulation | game | code`）、`runtimeContractVersion: 1`、自包含 `html` 与 `fallback`；
  - `quiz`：`questions`（`3～5` 题），每题携带不可变 `itemId` 与 `task`（包含 `mapVersion`、`kc` 快照、`point` 快照、`action`、`complexity`、`hint`、`reasons`）；
  - 所有场景共用 `actions[]`（`speech` 可选携带 `focusElementIds` 驱动画面元素高亮；`pause` 分为 `timed` 与 `learner`）。
