# 接口参考文档（页面路由与后端 API）

> 适用范围：基于当前正式主链 **Course v7（Stage 4.6）**，涵盖 `app/` 下全部 **5 个前端页面路由** 与 `app/api/` 下全部 **21 个后端 Route Handler**。  
> 所有接口均在服务端读取数据库凭据与模型密钥；涉及课程写入的接口普遍使用 `expectedRevision` / `revision` 执行乐观并发控制。

---

## 1. 前端页面路由（5 个）

| 页面路由 | 入口源码 | 职责与核心能力 |
| :--- | :--- | :--- |
| `/` | [`app/page.tsx`](../app/page.tsx) | 首页课程库：展示历史课程与单层文件夹筛选；创建草稿课程（主题、`4～8` 场景数、折叠 `CourseBrief` 高级要求）；重命名、移动文件夹与删除课程/文件夹 |
| `/generation/[courseId]` | [`app/generation/[courseId]/page.tsx`](../app/generation/%5BcourseId%5D/page.tsx) | 课程制作页：上传/替换/删除教学材料（PDF/MD/TXT）；生成与编辑大纲；`KnowledgeMapEditor` 编辑知识点（KC）与考点；调整末测题量（`3～5` 题）；逐场景生成/重试与教师「预览与调题」 |
| `/classroom/[courseId]` | [`app/classroom/[courseId]/page.tsx`](../app/classroom/%5BcourseId%5D/page.tsx) | 课堂工作台：按 `Action` 分段播放幻灯片讲解与画面元素高亮；运行隔离 `iframe` 互动实验（支持降级重生成）；作答课程末测并统一交卷；查看参考材料；导出 PPTX+HTML ZIP；右侧「智能对话」双模式工作区 |
| `/practice/[courseId]` | [`app/practice/%5BcourseId%5D/page.tsx`](../app/practice/%5BcourseId%5D/page.tsx) | 独立巩固练习：支持 URL 参数 `?kc=`、`?focus=`、`?prefer=` 预选范围（全课 / 指定知识点 / 指定考点），生成 `5～8` 题练习、按需看提示、逐题即时判分、按 KC 复盘与跳转回看讲解 |
| `/settings` | [`app/settings/page.tsx`](../app/settings/page.tsx) | 运行观测面板：按 `7d / 30d / all` 展示整课生成次数、场景完成率、模型调用与 token 消耗、每日趋势图及最近运行记录（含已删课程标题快照） |

> 安全裁剪：`/classroom/[courseId]` 与 `/practice/[courseId]` 的服务端页面及接口均使用 `learnerCourse()` / `studentSheet()` 裁剪学生侧 DTO，未交卷前不下发测验正确答案与解析。

---

## 2. 后端 API 总览（21 个 Route Handler）

### 2.1 课程与课程库管理（6 个路由）

| 方法 | 路径 | 职责与核心入参 / 响应 | 源码 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/courses` | 读取历史课程摘要列表 `{ courses }` | [`courses/route.ts`](../app/api/courses/route.ts) |
| `POST` | `/api/courses` | 创建 Course v7 草稿。入参 `{ topic, requestedSceneCount(4..8), briefOverrides? }`，返回 `201 { course, meta: { requestId } }` | [`courses/route.ts`](../app/api/courses/route.ts) |
| `GET` | `/api/courses/{courseId}` | 读取学生视角安全裁剪后的课程 `{ course: learnerCourse(course) }` | [`courses/[courseId]/route.ts`](../app/api/courses/%5BcourseId%5D/route.ts) |
| `PATCH` | `/api/courses/{courseId}` | 重命名课程标题。入参 `{ title, expectedRevision }`，返回 `{ course }` | [`courses/[courseId]/route.ts`](../app/api/courses/%5BcourseId%5D/route.ts) |
| `DELETE` | `/api/courses/{courseId}` | 删除课程（事务级联清理材料、答卷与对话，保留 `generation_runs` 标题快照），返回 `204` | [`courses/[courseId]/route.ts`](../app/api/courses/%5BcourseId%5D/route.ts) |
| `PUT` | `/api/courses/{courseId}/folder` | 移动课程到指定文件夹或取消归属。入参 `{ folderId: string \| null }`（不推进 `revision`） | [`courses/[courseId]/folder/route.ts`](../app/api/courses/%5BcourseId%5D/folder/route.ts) |
| `GET` / `POST` | `/api/course-folders` | 查询全部文件夹与课程归属 `{ data: { folders, memberships } }`；创建文件夹 `{ name }` | [`course-folders/route.ts`](../app/api/course-folders/route.ts) |
| `PATCH` / `DELETE` | `/api/course-folders/{folderId}` | 重命名文件夹 `{ name }`；按 `?mode=unfile \| delete_courses` 删除文件夹（后者同事务删课并归档用量） | [`course-folders/[folderId]/route.ts`](../app/api/course-folders/%5BfolderId%5D/route.ts) |

---

### 2.2 课程要求、教学材料与大纲生成（4 个路由）

| 方法 | 路径 | 职责与核心入参 / 响应 | 源码 |
| :--- | :--- | :--- | :--- |
| `PATCH` | `/api/courses/{courseId}/brief` | 更新 `CourseBrief` 显式设置，并在同事务内使依赖旧 Brief 的大纲失效。入参 `{ expectedRevision, changes }` | [`brief/route.ts`](../app/api/courses/%5BcourseId%5D/brief/route.ts) |
| `GET` | `/api/courses/{courseId}/materials` | 读取本课已保存的教材原文分块 `{ success: true, data: { materials } }` | [`materials/route.ts`](../app/api/courses/%5BcourseId%5D/materials/route.ts) |
| `POST` | `/api/courses/{courseId}/materials` | `multipart/form-data` 上传替换教材（`expectedRevision`、`files`、`pageRanges`；单份 ≤ 10MB，最多 3 份，仅支持 PDF/MD/TXT），服务端解析并使旧大纲失效 | [`materials/route.ts`](../app/api/courses/%5BcourseId%5D/materials/route.ts) |
| `DELETE` | `/api/courses/{courseId}/materials` | 删除单份材料并使旧大纲失效。入参 `{ expectedRevision, materialId }` | [`materials/route.ts`](../app/api/courses/%5BcourseId%5D/materials/route.ts) |
| `POST` | `/api/courses/{courseId}/outline/generate` | 调用 `AIAdapter`（`outline.v2.7`）结合教材生成大纲、KC 与考点建议，执行服务端校验、必要时一次修复并提交。入参 `{ expectedRevision }` | [`outline/generate/route.ts`](../app/api/courses/%5BcourseId%5D/outline/generate/route.ts) |
| `PATCH` | `/api/courses/{courseId}/outline` | 保存人工审核与 `KnowledgeMapEditor` 修改后的大纲、KC、考点与末测槽位（不调用模型）。入参 `{ expectedRevision, courseTitle, outlines }` | [`outline/route.ts`](../app/api/courses/%5BcourseId%5D/outline/route.ts) |

---

### 2.3 场景生成、修订、重生成与教师调题（4 个路由）

| 方法 | 路径 | 职责与核心入参 / 响应 | 源码 |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/courses/{courseId}/scenes/{outlineId}/generate` | 逐场生成指定 `slide / interactive / quiz` 场景（末测走 `question-batch` + 盲解复核）。入参 `{ expectedRevision }`，返回 `{ success: true, data: { course, scene }, meta }` | [`scenes/[outlineId]/generate/route.ts`](../app/api/courses/%5BcourseId%5D/scenes/%5BoutlineId%5D/generate/route.ts) |
| `POST` | `/api/courses/{courseId}/scenes/{outlineId}/revise` | 按修改意见修订指定 `ready` 场景（兼容入口，课堂主交互已收口至智能对话）。入参 `{ expectedRevision, instruction, confirmQuizUpdate? }` | [`scenes/[outlineId]/revise/route.ts`](../app/api/courses/%5BcourseId%5D/scenes/%5BoutlineId%5D/revise/route.ts) |
| `POST` | `/api/courses/{courseId}/scenes/{outlineId}/regenerate` | 对运行失败的 `interactive` 场景执行**不携带旧 HTML** 的干净重生成。入参 `{ expectedRevision, runtimeError }` | [`scenes/[outlineId]/regenerate/route.ts`](../app/api/courses/%5BcourseId%5D/scenes/%5BoutlineId%5D/regenerate/route.ts) |
| `GET` | `/api/courses/{courseId}/scenes/{outlineId}/quiz` | 读取当前课可补撤回的历史末测旧题版本列表 `{ retired }` | [`scenes/[outlineId]/quiz/route.ts`](../app/api/courses/%5BcourseId%5D/scenes/%5BoutlineId%5D/quiz/route.ts) |
| `POST` | `/api/courses/{courseId}/scenes/{outlineId}/quiz` | 单题 AI 换题（仅返回草稿题目 `{ question }`，不直接写库）。入参 `{ revision, index }` | [`scenes/[outlineId]/quiz/route.ts`](../app/api/courses/%5BcourseId%5D/scenes/%5BoutlineId%5D/quiz/route.ts) |
| `PATCH` | `/api/courses/{courseId}/scenes/{outlineId}/quiz` | 教师保存人工编辑/换题/增删后的末测（支持 `3～5` 题，同步更新 `slots` 与撤回指定旧题，不调用模型）。入参 `{ expectedRevision, confirmQuizUpdate: true, questions, withdrawQuestionIds? }` | [`scenes/[outlineId]/quiz/route.ts`](../app/api/courses/%5BcourseId%5D/scenes/%5BoutlineId%5D/quiz/route.ts) |

---

### 2.4 课程末测与独立练习答卷会话（1 个路由）

| 方法 | 路径 | 职责与核心入参 / 响应 | 源码 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/courses/{courseId}/quiz-sessions` | 按浏览器 `quiz-visitor` Cookie 读取本课最近答卷快照列表（经 `studentSheet()` 脱敏裁剪，带 `Cache-Control: private, no-store`） | [`quiz-sessions/route.ts`](../app/api/courses/%5BcourseId%5D/quiz-sessions/route.ts) |
| `POST` | `/api/courses/{courseId}/quiz-sessions` | 统一答卷状态机动作入口（`SessionAction` 判别联合），返回更新后的 `StudentSheet` | [`quiz-sessions/route.ts`](../app/api/courses/%5BcourseId%5D/quiz-sessions/route.ts) |

`POST /api/courses/{courseId}/quiz-sessions` 支持的 4 类 `kind`：
1. `start`：`{ kind: "start", requestId, mode: "final" \| "practice", count?(5..8), scope?, single? }` — 启动或幂等恢复末测/练习答卷；
2. `generate`：`{ kind: "generate", id, version }` — 为分批练习生成下一批题目（含后台轮换重试与有界缩减）；
3. `hint`：`{ kind: "hint", id, version }` — 为当前题解锁提示（服务端记录 `hints[]` 并在判分时标记 `usedHint`）；
4. `save`：`{ kind: "save", id, version, index, marked, answers, submit }` — 保存草稿或提交判分（`submit: true` 时在末测整卷或练习当前题写入 `quiz_attempts`）。

---

### 2.5 课堂「智能对话」双模式 Agent（4 个路由）

| 方法 | 路径 | 职责与核心入参 / 响应 | 源码 |
| :--- | :--- | :--- | :--- |
| `GET` / `POST` | `/api/courses/{courseId}/agent/sessions` | 列出本课对话会话（同时释放已过期运行租约并自动补齐标题）；新建会话 `{ currentSceneId? }` | [`agent/sessions/route.ts`](../app/api/courses/%5BcourseId%5D/agent/sessions/route.ts) |
| `GET` / `PATCH` / `DELETE` | `/api/courses/{courseId}/agent/sessions/{sessionId}` | 恢复单会话消息、最近运行与上下文裁剪信息；重命名 `{ title }`；删除空闲会话 | [`agent/sessions/[sessionId]/route.ts`](../app/api/courses/%5BcourseId%5D/agent/sessions/%5BsessionId%5D/route.ts) |
| `POST` | `/api/courses/{courseId}/agent/sessions/{sessionId}/messages` | 发送用户消息并以 **SSE (`text/event-stream`)** 流式返回思考块、工具调用卡、正文与课程增量更新。入参 `{ text, courseRevision, currentSceneId?, mode: "tutor" \| "revise" }` | [`agent/sessions/[sessionId]/messages/route.ts`](../app/api/courses/%5BcourseId%5D/agent/sessions/%5BsessionId%5D/messages/route.ts) |
| `POST` | `/api/courses/{courseId}/agent/sessions/{sessionId}/confirm` | 确认或取消高风险写操作（删除页、修改或重生成测验）。入参 `{ confirmationId, decision: "confirm" \| "cancel" }`；确认重生成测验时返回 SSE 流，其余返回 JSON | [`agent/sessions/[sessionId]/confirm/route.ts`](../app/api/courses/%5BcourseId%5D/agent/sessions/%5BsessionId%5D/confirm/route.ts) |

---

### 2.6 运行观测与系统健康检查（3 个路由）

| 方法 | 路径 | 职责与响应 | 源码 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/usage?range=7d\|30d\|all` | 返回 `generation_runs` 汇总、每日趋势、模型分组与最近 20 条运行记录（含已删课程快照） | [`usage/route.ts`](../app/api/usage/route.ts) |
| `GET` | `/api/health/config` | 返回当前启用的 `mode`、`provider`、`model` 与超时配置（绝不返回 API Key 或 Base URL） | [`health/config/route.ts`](../app/api/health/config/route.ts) |
| `GET` | `/api/health/database` | 检查 MySQL 连通性并返回数据库名与版本（绝不返回主机、账号或密码） | [`health/database/route.ts`](../app/api/health/database/route.ts) |

---

## 3. 通用错误响应格式

大纲、场景、材料、课程库与 Agent 路由普遍返回结构化错误信封（状态码按错误类型映射为 `400 / 404 / 409 / 410 / 413 / 502 / 503`）：

```json
{
  "success": false,
  "error": {
    "code": "COURSE_CONFLICT",
    "message": "课程已被其他操作更新，请刷新后重试",
    "retryable": true,
    "requestId": "..."
  }
}
```

常见错误码包括：`INVALID_INPUT` / `INVALID_REQUEST`（400）、`COURSE_NOT_FOUND`（404）、`COURSE_CONFLICT`（409）、`LEGACY_COURSE_UNSUPPORTED`（410，数据库存在低于 v7 的旧课程）、`AI_NOT_CONFIGURED` / `AI_AUTH_FAILED` / `DATABASE_UNAVAILABLE`（503）及 `INVALID_MODEL_OUTPUT`（502）。
