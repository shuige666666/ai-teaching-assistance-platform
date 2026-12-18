# 开发状态与演进历史（DEVELOPMENT）

> 本文由原根 `README.md` 迁移并同步至当前 **Course v7 / Stage 4.6** 状态，面向项目开发者与 AI 编程助手记录阶段进展、架构裁剪背景与工程验收命令。  
> 如需面向导师或新访客的功能介绍、页面截图与快速启动说明，请见 [README.md](README.md)；完整里程碑验证证据见 [docs/07-development-status.md](docs/07-development-status.md)。

一个以 [OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) 为参考系统的毕业设计项目。第一阶段目标不是复制 OpenMAIC 的全部平台能力，而是独立实现一条可运行、可解释、可测试的 AI 课程闭环，并逐步扩展为支持知识点图谱审核、课堂双模式智能对话、课程末测与独立专项巩固练习的教学辅助系统：

```text
教学主题 / 上传教材
  → 结构化课程大纲与两级知识点（KC → 细分考点）
  → 4～8 个教学场景（PPT 幻灯片 / 互动沙箱 / 末测）
  → 固定 React 渲染器与沙箱宿主
  → Action 驱动分段讲解、智能对话答疑/修订、末测与专项巩固练习
  → MySQL 持久化、PPTX/HTML 资源包导出与用量统计
```

## 当前状态

### Stage 4.6 · Course v7 单版本契约、知识点分层与课程库重建（2026-12-17，已完成并验收）

运行环境执行 `pnpm db:migrate` 应用 [010 迁移](migrations/010_quiz_sessions.sql) 与 [011 迁移](migrations/011_generation_runs_preserve_on_delete.sql)。当前正式主链与本机 `ai_teaching` 课程库已全部收敛到 **Course v7 唯一数据契约**：

1. **Course v7 单版本运行与旧兼容清理**：`CourseSchema`、`MySQLCourseRepository` 与 `InMemoryCourseRepository` 只读写 `schemaVersion = 7`；移除 `v4 -> v5` 升级器、`quiz-attempts` 旧逐题路由、旧 `QuizRenderer` 及按场景清理旧作答逻辑，遇到非 v7 行明确报错（`LEGACY_COURSE_UNSUPPORTED`）。
2. **两级知识点映射与简化审核**：大纲（`outline.v2.7`）一次生成 `knowledgeComponents`（KC）与细分考点建议并按来源页绑定稳定 UUID；大纲审核页使用 `KnowledgeMapEditor` 完成 `confirmed / provisional` 两态与 4 项核心编辑（新建 KC、KC 改名/说明/标为已确认/删空组、考点归属 KC 与来源页下拉重绑、考点增删改），并保留稳定 `mapVersion`。
3. **统一出题、复习与历史快照**：末测与 `/practice/[courseId]` 共享 `assessmentPlan`、`question-batch`（`scene-quiz.v3.3`）与 `QuizSessionRepository`；练习按 `scope`（`all / kcs + preferPointIds / points`）分配任务并支持 URL 参数异常提示、防抖草稿保存、错误同步恢复、历史版本补撤回、按 KC 分组回顾与课堂讲解回看返回。
4. **批生成弹性与成课后调题补全（2026-12-17 收口）**：
   - `question-batch.ts` 自动剥离模型偶发多余字段，区分本卷内重复与跨会话历史重复；练习支持部分过审先落库、后台换角度重试与耗尽重试后有界缩减题数（0 题或上游异常不缩减）。
   - 修复制作页「预览与调题」弹窗包含块布局缺陷（`createPortal` 至 `document.body`）；课堂末测页恢复「智能对话」与「参考材料」入口（后端答疑模式仍自动防泄题）；制作页「预览与调题」与课堂「智能修订」均支持在 `3～5` 题范围内增删末测题目并同步维护 `assessmentPlan.slots`。
5. **用量保留（方案 2B）**：迁移 `011` 将 `generation_runs.course_id` 改为可空且外键 `ON DELETE SET NULL`，删课或随文件夹删课时在事务内写入 `course_title_snapshot`，`/settings` 保留已归档课程的历史运行统计并标注 `（已归档）`。

细节、真实 DeepSeek 对照评测与 9 门正式 v7 课程重建结果见 [Stage 4.6 方案](docs/stage-plans/stage-4.6-knowledge-components.md)、[Stage 4.6E/F 验收报告](docs/stage-plans/stage-4.6-evaluation.md) 与 [当前开发状态](docs/07-development-status.md)。

### 历史基线：Stage 4.5 · 课程末测和巩固练习（2026-12-16 冻结基线）

1. 新建课程时，4～8 个场景中最后一个是课程测验。大纲审核时设置 3～5 题（默认 4），按题分配考点。教学页生成完成后再出题。制作页可预览、人工编辑和 AI 单题换题。
2. 课堂末测支持标记、保存、回看和统一交卷。修改题目只影响新答卷。若教师明确撤回错误版本，已提交结果排除该题，未提交的受影响答卷需重新开始。
3. 从已完成的课程卡片或结果页进入 `/practice/[courseId]`。选择全课、指定知识点或错题范围，生成 5～8 道练习（默认 6）。可看提示、逐题提交、查看解析和回看讲解。恢复进度时使用原题，生成中断可从已完成批次继续。
4. 答卷按匿名浏览器 Cookie 归属，页面展示该课程最近 30 份记录中的对应模式。清除 Cookie 或更换浏览器无法自动找回。制作端仍是本机开放入口，不适用于正式考试。结果统计只描述本次答题，尚未接入 Stage 5 知识追踪。

自动化验收使用 `pnpm verify`，以及在隔离测试库运行的 `pnpm test:db` 和 `pnpm test:e2e`。mock 覆盖产品交互，真实模型盲解、人工质量评审与费用比较见 [Stage 4.5 验收计划](docs/stage-plans/stage-4.5-quiz-and-practice.md)。

### 历史里程碑（M1～M12）

- **2026-12-07 智能对话双模式**：课堂侧边对话升级为「智能对话」双模式，同一侧栏与会话历史支持切换 **「答疑讲解」**（默认，只读）与 **「课程修订」**，零数据库迁移。答疑模式在服务端物理屏蔽写工具并注入 `CourseBrief`、紧凑目录与当前页精简内容/讲稿；新增只读工具 `read_materials` 查阅课程参考材料原文；正文 Markdown 接入 KaTeX 数学公式渲染（不开放原始 HTML）；同步修复中文 IME 回车误发、流式末帧 `usage` 丢包与跨富文本搜索，并清理 M10 遗留旧「修订本场」弹窗死代码。详见 [M12 方案](docs/stage-plans/m12-conversational-course-revision-agent-plan.md)。
- **2026-11-01 分段讲解与画面联动**：`scene-slide.v2.6` 在同一次调用中生成分段讲稿及元素临时引用，服务端映射为正式 ID；课堂支持段落定位、上一段／下一段、重听及随播放状态变化的元素高亮。详见 [分段讲解与画面联动](docs/stage-plans/segmented-narration.md)。
- **2026-10-24 教学材料驱动生成**：主页或大纲页可上传文字型 PDF、Markdown、TXT，PDF 可指定页码范围。材料原文独立保存至 MySQL，大纲规划各页来源，场景生成、重试、修订和 Agent 插页均经服务层读取原文；课堂可查看本页生成时参考的文件及片段。详见 [教学材料驱动生成](docs/stage-plans/material-driven-generation.md)。
- **2026-09-15 轻量课程库管理**：首页课程卡片支持移动到文件夹、编辑课程名称和删除，并可按“全部课程 / 未分类 / 自定义文件夹”筛选。迁移 `008` 使用独立 `course_folders` 与 `course_folder_memberships`。
- **2026-09-14 整课生成运行指标与 PPT 可编辑保真优化**：迁移 `007` 新增独立 `generation_runs` 并在 `/settings` 提供用量面板；[PPT 可编辑保真优化](docs/stage-plans/pptx-editable-fidelity-optimization-plan.md) 统一逻辑画布到 PPTX 的字号、线宽、内边距与段距换算，普通 SVG path 与曲线改为可编辑自由形状。
- **2026-09-08～09 M12 对话式课程修订 Agent**：完成持久对话、流式思考、工具卡片、确认机制、课堂/对话双栏、会话逐项重命名与原位删除。
- **2026-09-05 slide 视觉升级**：`scene-slide.v2.4` 新增 `chart`（ECharts SVG）与 `table` 元素、渐变填充、形状预设、三套确定性主题色板与量化排版规则。
- **2026-08-31 M9 互动扩展**：支持关系探索（`diagram`）、过程模拟（`simulation`）、互动挑战（`game`）与 Python/JavaScript 编程实验（`code`）；运行在无同源权限隔离 `iframe` 中，异常时支持静态降级与干净重生成。
- **M1～M8 / M10 / M11**：完成固定领域闭环、MySQL 持久化、统一 AIAdapter、M6.5 远端响应韧性、M7 CourseBrief、M8 OpenMAIC 式 `Slide/PPTElement` 画布与 M11 PPTX + HTML 资源包 ZIP 导出。

## 为什么不一比一照搬 OpenMAIC

OpenMAIC 是一个包含数千个源码文件、多个 `@openmaic/*` 包和多条生成入口的平台型项目。它同时处理文档导入、模型路由、媒体、白板、交互应用、多智能体、存储迁移和大量兼容逻辑，整体规模不适合作为毕业设计第一阶段的直接复刻目标。

本项目不复制完整平台，但对已经进入范围的能力优先裁剪其成熟纵向实现：

- **裁剪复刻**：`Course → SceneOutline → Scene（slide / quiz / interactive）→ Action` 结构化领域模型、OpenMAIC 式 `Slide/PPTElement` 画布与归一化管线、四类互动 Prompt 与隔离 `iframe` 宿主、对话式工具修订范式。
- **独立设计与扩展**：服务端 MySQL 聚合根与版本化迁移（`001`～`011`）、`AIAdapter` / `AgentAdapter` 双适配器、M6.5 远端响应韧性与预算控制、课程知识图谱（KC → 细分考点）与 `scene-quiz.v3.3` 独立盲解质控、独立练习 `QuizSessionRepository`、PPTX 可编辑导出与 `generation_runs` 用量统计。
- **开源许可归属**：参考系统 OpenMAIC 采用 **MIT License**。本项目在遵守 MIT License 前提下对部分 Prompt 模板与渲染思路进行了范围裁剪与重构；本项目不表示与 OpenMAIC 官方项目兼容或获得其官方认可。

## 设计文档索引

| 文档 | 回答的问题 |
| --- | --- |
| [01. 项目范围与版本边界](docs/01-scope.md) | v0.3 与 v0.4 分别做什么、哪些继续不做、怎样才算完成 |
| [02. 系统需求规格说明](docs/02-requirements.md) | 用户如何使用系统，功能与非功能需求是什么 |
| [03. 系统架构设计](docs/03-architecture.md) | OpenMAIC 实际如何运行，目标系统如何分层和调用 |
| [04. 领域模型与数据契约](docs/04-domain-model.md) | Course、Scene、Action、状态和 DTO 如何定义 |
| [05. AI 生成管线设计](docs/05-generation-pipeline.md) | Prompt、解析、校验、修复、重试和预算如何控制 |
| [06. 复刻实施路线图](docs/06-roadmap.md) | M1～M12 与暂存 MX 如何分阶段，每阶段用什么证据退出 |
| [07. 当前开发状态](docs/07-development-status.md) | 哪些代码已进入调用链、通过了什么验证、下一步是什么 |
| [08. 部署、恢复与验收手册](docs/08-deployment-and-acceptance.md) | 如何生产启动、备份恢复、排障并复现 AC-01～AC-12 |
| [数据库结构说明](docs/database-schema.md) | 当前 MySQL 12 张业务表结构、ER 关系与 `001`～`011` 迁移演进 |
| [接口参考文档](docs/api-reference.md) | 当前 5 个页面路由与 21 个后端 API Route Handler 说明 |
| [阶段开发与评测方案 (`docs/stage-plans/`)](docs/stage-plans/) | M6.5、M7～M12、材料驱动、分段讲解、PPTX 保真、Stage 4.5/4.6/5 详细方案与评测报告 |

## 实施顺序总览

1. **M1～M6（已完成）**：固定领域闭环 → MySQL 持久化 → DeepSeek 大纲与逐场景生成 → 课堂 Action 播放 → 自动化质量门与 M6.5 远端响应韧性。
2. **M7～M11（已完成）**：CourseBrief（M7）→ OpenMAIC 式 `PPTElement` 画布与图表/表格（M8）→ 四类互动沙箱（M9）→ 场景修订与单人需求验收（M10）→ PPTX + 互动 HTML 资源包 ZIP 导出与保真优化（M11）。
3. **M12（工程主链已完成）**：课堂「智能对话」双模式（答疑讲解 / 课程修订）、教材原文查阅、KaTeX 公式渲染、6 个受控工具与会话管理。
4. **运行指标与课程库增强（已完成）**：独立 `generation_runs`、`/settings` 用量面板、教学材料驱动生成与单层课程文件夹管理。
5. **Stage 4.5（冻结基线）**：课程末测与 `/practice/[courseId]` 独立巩固练习、答卷快照与 `scene-quiz.v3.2.4` 盲解复核。
6. **Stage 4.6（已完成）**：Course v7 单版本契约收口、两级知识点图谱（`KnowledgeMapEditor`）、`scene-quiz.v3.3`、批生成弹性重试、成课后 3～5 题调整、迁移 `011` 用量保留与 9 门正式 v7 课程重建。
7. **Stage 5（下一阶段，规划中）**：将冷启动知识追踪（KT）算法接入现有测验与练习闭环（设计见 [Stage 5 方案](docs/stage-plans/stage-5-knowledge-tracing.md)）。
8. **MX（暂存候选）**：专业幻灯片拖拽编辑器，仅在真实需求成立时按需立项。

每一步的详细任务与退出门见 [复刻实施路线图](docs/06-roadmap.md)。

## 本地开发与质量验证命令

环境要求：Node.js 20.9+、pnpm 11、MySQL 8.0+。

```powershell
pnpm install
Copy-Item .env.example .env.local
# 编辑 .env.local，填写 DATABASE_URL（mock 模式无需模型 Key）
pnpm db:migrate
pnpm dev          # 日常开发，含脱敏 JSON 结构化日志与每 10 秒心跳
pnpm dev:inspect  # 需要 IDE 服务端断点调试时使用
```

`AI_MODE=mock` 与 `AI_MODE=remote`（DeepSeek）共用相同的领域校验与 MySQL 持久化链路；所有密钥与数据库连接串仅在服务端读取，禁止使用 `NEXT_PUBLIC_` 前缀。

```bash
pnpm lint          # ESLint 静态检查
pnpm test          # Vitest 单元测试与 API 契约测试（不依赖数据库）
pnpm test:db       # 真实 MySQL 仓储与集成测试（读取 .env.local）
pnpm build         # Next.js 生产构建与严格 TypeScript 检查
pnpm test:e2e      # Playwright Chromium 端到端回归（强制 AI_MODE=mock）
pnpm verify        # lint + test + build
pnpm verify:full   # lint + test + test:db + build + test:e2e
```
