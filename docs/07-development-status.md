# 07. 当前开发状态

> 本文记录已经进入正式调用链并通过验证的能力。目标设计仍以 01～06 文档为准；本文不把后续计划描述成已实现功能。
> 最后更新：2026-12-17。当前已完成 **Stage 4.6（A～F）全部阶段：知识点分层与 Course v7 单版本契约收口、011 用量保留（方案 2B）、Stage 4.5 审查 B 类问题修复、隔离库真实 DeepSeek 对照评测、原库旧课程清理与 9 门正式 v7 课程重建**，现已具备进入 Stage 5 知识追踪接入的条件；此前里程碑包括 Stage 4.5、M1～M12、PPT 可编辑保真优化、整课生成运行指标、轻量课程库管理与教学材料驱动生成。教学内容与知识点合理性仍需人工判断。

## 1. 当前结论

项目已完成 **M1～M11**、**M12.0～M12.4 的对话式课程修订工程主链**、**生成运行指标/用量面板增强**和**轻量课程库管理**。M12.2/M12.3 已在隔离副本上完成一轮真实 DeepSeek 结构验收，并保留失败/澄清案例；M12.4 已完成课程/对话双栏、场景联动和会话管理。首页现在支持单层文件夹筛选、课程移动、名称编辑与警示遮罩确认删除，文件夹及归属使用独立表。生成指标可以独立回答一次整课生成、继续批次和失败重试的耗时、调用、repair、token 覆盖与结果，不把这些历史写入 Course 聚合。教学内容、视觉可用性和互动语义仍需人工判断，专业幻灯片编辑器继续后移为 MX。当前默认 mock 路径不需要模型 Key 和模型网络，正式课程仍以本机 MySQL 为唯一来源：

```text
首页填写主题、选择 4～8 个场景（默认 5 个），可选展开高级要求与上传 PDF/MD/TXT 教材
  → 在 MySQL 创建带 provisional CourseBrief 的 v7 draft 课程
  → outline.v2.7 同一次调用生成带角色的大纲、教材来源绑定与 KC/考点建议
  → 服务端按设置 > 描述 > 默认值复算 Brief，再执行 Schema、语义门与必要时一次模型修复
  → 用 operation id + expectedRevision 短事务提交 outline_ready
  → 人工编辑大纲、在 KnowledgeMapEditor 审核知识点并配置末测题量（3～5 题）后确认
  → 按 outline 顺序逐个生成 slide / interactive / quiz（末测走 scene-quiz.v3.3 批出题与盲解复核）
  → 每场独立解析、语义校验、装配 Action 并短事务提交；单场失败隔离并支持显式重试
  → 至少一个场景成功后可进入部分课堂预览；全部完成才标记 ready
  → 课堂按 Action 分段播放讲解与元素高亮、操作隔离互动沙箱、使用「智能对话」双模式
  → 末测答卷与 /practice/[courseId] 独立练习经 QuizSessionRepository 持久化与服务端判分
  → 重启 Next.js 后从 MySQL 恢复课程与答卷进度
  → generation_runs 保留本次生成事实（删课保留标题快照），/settings 聚合展示用量
  → 课堂页将课程 PPTX 与 interactive HTML 组装为 ZIP 并触发下载（纯只读）
  → 本地使用 pnpm verify / pnpm verify:full（连接 MySQL + mock Chromium E2E）执行自动化质量门
```

MySQL 现在是课程事实的唯一运行时来源。`InMemoryCourseRepository` 仍用于不依赖数据库的单元测试，但正式 `.env.local` 使用 `COURSE_REPOSITORY=mysql`，不会在数据库失败时静默切换到内存。

## 2. 当前能力快照与最近变更

### 2.1 最近里程碑（按当前版本由新到旧）

2026-12-17 末测调题体验与课堂入口补全：
- **修复「预览与调题」弹窗布局**：通过 `createPortal(..., document.body)` 脱离 `.generation-aside.reveal` 侧栏包含块约束，并调整卡片头部弹性换行避免窄屏挤压。
- **课堂末测页恢复入口**：`ClassroomRuntime` 在末测页同样展示顶栏「智能对话」开关与「参考材料」按钮（后端答疑模式仍屏蔽题面、答案与解析，修订模式可直接改当前末测页）。
- **支持成课后调整末测题量（3～5 题）**：`QuizEditDialog` + `QuizEditingService` 与 Agent `CoursePatchService` 均支持在 3～5 题范围内增删末测题目（按题目 ID 精确对齐旧题、新增题绑定有效考点），并同步维护 `assessmentPlan.slots`、摘要与引导语，不破坏 `kcs`/`points`/`mapVersion` 契约。

2026-12-17 测验与练习批生成弹性与重试收口（保持 `scene-quiz.v3.3`，零数据库迁移）：
- **规则与架构**：确认同一考点、同一命题动作本身合法；`allocatePracticeTasks` 优先覆盖末测未测到的考点并偏移命题动作，少考点场景自动复用。`question-batch.ts` 的草稿解析改为剥离模型偶发多余字段（如 `reasonsNote`）再做严格契约校验，内部增至 3 轮并按脱敏错误码记录结构化日志。
- **区分重复分级与自动重试/缩减**：在严格保留独立盲解答案一致、本卷唯一与不同模板底线的前提下，独立练习遇到部分失败时改为**先落库已过审题 → 失败题后台换动作/换考点并逐步允许跨会话历史重复兜底与改单选重试 → 耗尽重试后有已过审题则自动缩减题数（≥1 题，透出说明横幅），0 题或上游网络/服务异常则绝不缩减**；首次生成 4～5 题末测若顽固题未收敛且已有 ≥3 题通过，同步缩减并更新 `assessmentPlan.slots`（修订已有末测与单题换题仍保持原题量）。

2026-12-17 Stage 4.6 知识点分层、Course v7 单版本收口、真实模型评测与课程库重建（4.6A～4.6F 全部完成）：
- **4.6A～4.6D 与 011 用量保留（方案 2B）**：全量收敛到 `CURRENT_SCHEMA_VERSION = 7`，清理旧版兼容代码、`quiz-attempts` 路由及 `QuizRenderer`；新增 `outline.v2.7` KC 建议与简化两态四操作 `KnowledgeMapEditor`、`scene-quiz.v3.3`、独立 `QuizSessionRepository`、练习 `scope`（`all / kcs+preferPointIds / points`）与防抖草稿/错误同步恢复/按 KC 分组回顾/讲解回看返回横幅；`011` 迁移通过 `course_id ON DELETE SET NULL` + `course_title_snapshot` 保留已删课历史用量。
- **4.6E 真实 DeepSeek 评测**：在隔离库 `ai_teaching_v7_dev` 完成 *Java 线程池* 与 *栈与队列* 全链路冒烟、Stage 5 离线映射重构样例 `eval/runs/quiz46/stage5-mapping-sample.json`（本地评测归档产物，Git 忽略），并在 6 门冻结公开课上完成 `scene-quiz.v3.3` 对照评测（14/18 组交付，51 题双版本配对难度匹配由 60.8% 升至 64.7%，`weak=0`、`lengthCue=0`）。
- **4.6F 原库清理与 9 门正式 v7 课程重建**：备份原库 `ai_teaching` 并完成 `010`+`011` 迁移后事务删除 47 门 v1–v5 旧课，15 条历史 `generation_runs` 完整保留且调用与 token 总量精确对账；串行生成 9 门正式 `ready` v7 课程（含 2 门外部未调优新课 *二分查找与边界处理* 与 *操作系统虚拟内存与分页机制*，共 30 个 `confirmed` KC、98 个考点、0 `provisional`、36 道末测盲审全部 `weak=0, repeat=""`），库内 `quiz_sessions=0, quiz_attempts=0`，详见 [stage-4.6-evaluation.md](stage-plans/stage-4.6-evaluation.md)。

2026-12-07 课堂「智能对话」双模式与对话优化：顶栏与抽屉统一更名为「智能对话」，同一侧栏与会话历史支持切换「答疑讲解」（默认，只读）与「课程修订」双模式，零数据库迁移。答疑模式在服务端物理屏蔽所有写工具并在执行层兜底拦截，同时将 `CourseBrief`、紧凑页面目录和当前页精简内容/讲稿快照注入上下文；新增只读工具 `read_materials`（有上传材料时动态注册）以按页来源或关键词查阅 `course_materials` 原文；正文 Markdown 接入 `katex` / `remark-math` / `rehype-katex`（不开放 `rehype-raw`），预处理兼容 `\[...\]`、`\(...\)` 与独立单行 `$$...$$` 并跳过代码块；顺手修复中文输入法合成态回车误发、流式末帧 `choices: []` 丢弃 `usage`、`visibleSceneText` 富文本标签影响 `grep_stage`、历史用户消息缺少当时页标注，补齐 `read_stage(schemaFor)` 的 `code / shape / line` 示例，按模式区分温度（答疑 `0.4` / 修订 `0.2`），并清理 M10 遗留旧「修订本场」弹窗死代码。验证：`pnpm lint`（0 error）、`tsc --noEmit`、`pnpm test`（41 文件 / 255 项）、`pnpm test:db`（26 项真实 MySQL）、`pnpm build` 与 Chromium E2E（1/1，控制台 0 error）全部通过；另在隔离临时课程上完成 5 轮真实 `deepseek-v4-flash` 浏览器实测（覆盖默认答疑与公式渲染、`read_materials` 原文参数引用、答疑模式防误改、同会话切修订模式 `read → patch → read` 实时刷新讲稿、跨页测验不剧透引导、全部轮次 token 统计与刷新恢复，临时课程测后已清理；并在实测中发现并修复 DeepSeek 独立单行 `$$...$$` 被 `remark-math` 识别为行内公式而非 `.katex-display` 块级公式的问题）。真实教学内容质量仍需人工核对。

2026-10-24 教学材料驱动生成：上传文字型 PDF/Markdown/TXT，保留页码或标题位置，原文通过 `course_materials` 独立持久化。材料修改与旧大纲失效通过同一 revision 事务提交；大纲生成返回真实 `sourceBlockIds`，各类页面及重生成统一读取对应原文，Agent 插页按新主题匹配片段。课堂显示生成时实际使用的来源；这不等同于逐句事实核验。迁移、限制和验证见 [材料生成说明](stage-plans/material-driven-generation.md)。

本节按当前版本从新到旧列出 M12～M8；段内保留各里程碑当时的验证叙述，历史措辞不代表当前待办状态。

#### 课程记忆与互动语法检查（2026-10-23，已完成）

`scene-slide.v2.5` 只从已经保存的前序 Scene 读取已生成内容摘要，失败或尚未生成页的大纲仍作为计划存在，不再被误标成已讲内容。局部补丁改变正文或讲稿时，摘要随候选页更新为当前内容摘录；视觉属性调整保留原摘要，互动源码变化则明确使旧摘要失效。该过程不额外调用模型，不增加数据库字段或迁移。

互动 HTML 增加 `parse5` HTML5 解析与 Node.js `Script` 普通内联脚本语法检查，仅编译不执行；错误沿用一次 repair 与原有调用预算，局部修订中的错误候选在保存前被拒绝。外部脚本、module、JSON 数据和模板内脚本跳过检查，现有 CSP、沙箱和运行时降级机制保持。测验 Prompt、学习进度和教学材料功能未纳入本轮。

验证：ESLint、无增量 TypeScript 检查、生产构建和 38 个文件/219 项单元测试通过。新增 16 项回归覆盖已生成内容、原子摘要更新、排版保留、互动摘要失效、语法错误和有限修复；另只读检查 3 份历史真实生成报告中的 6 份不同互动 HTML，均通过新处理器。本轮未调用真实模型、未运行数据库集成或浏览器 E2E；历史 HTML 检查不代表互动语义正确。

#### 轻量课程库管理（2026-09-15，已完成）

首页课程卡片新增移动、改名、删除三个图标操作，并提供全部课程、未分类和自定义文件夹筛选。图标使用 Lucide 语义，悬停显示“移动到文件夹 / 编辑课程名称 / 删除课程”；课程删除使用卡片内模糊警示遮罩、取消与红色删除按钮，不调用浏览器确认框。非空文件夹删除提供“仅删除文件夹”和红色警示的“删除文件夹和 X 门课程”，后者需要再次确认；MySQL 在同一事务内完成危险删除。过长文件夹名在筛选栏省略，完整名称由原生提示补充；桌面课程卡片调整为四列紧凑布局。课程改名沿用 Course 的 expectedRevision；移动文件夹不改变课程 revision 或更新时间。

迁移 008 新增 `course_folders` 和 `course_folder_memberships`。当前保持单层文件夹、单课程单归属，不包含拖拽、批量操作、嵌套目录、权限、软删除或回收站。本轮增量验证包括 `pnpm lint`、无增量 TypeScript、production build、CourseFolder 单测 3 项和 MySQL 事务集成用例 1 项。1699px 浏览器视口实测四列均为 319.5px，长文件夹名发生省略；两种删除选择与危险确认态均正常，点击菜单外区域可从任一状态直接收起，控制台 0 warning/error。自动验收没有替用户删除现有文件夹或课程。

#### 整课生成运行指标与简易用量面板（2026-09-14，已完成）

迁移 007 新增 `generation_runs`，与 `courses` 通过外键关联并级联删除。`course_generation` 从大纲生成延续到首次全部场景尝试，人工审核等待不进入 `activeDurationMs`；后续 pending 批次和 failed 场景重试分别形成 `scene_batch` 与 `scene_retry`。终态运行冻结，首次部分失败不会被后来修复改写。Provider 未返回 token 时保持 partial/unavailable，不按零解释。

大纲和场景管线错误新增安全 `attemptMetrics`，使失败调用也能汇总已知 Provider/模型/Prompt、调用量、repair、耗时和 token。`GenerationRunTracker` 只做 best-effort 短写入，课程事务仍是主结果；M10/M12 修订、导出和播放不混入课程生成统计。Brief 失效会将对应开放运行标记为 superseded，过期 scene operation 恢复会冻结旧运行并另起批次。

产品侧新增 `/settings`、`GET /api/usage?range=7d|30d|all` 和首页入口，展示运行数、完整运行、场景完成率、模型调用、token、平均有效耗时、每日 ECharts 趋势、状态/repair、模型分组和最近 20 次运行。空数据、unknown token、人工等待和“运行不代表质量”均有明确文案。

验证：迁移 007 已应用；`pnpm lint`、无增量 TypeScript 检查、`pnpm build`、完整单测 35 个文件/200 项和 MySQL 集成 23 项通过。production mock 临时课程完成 outline + 4 scenes，设置页显示 1 次 completed、5 次模型调用、4/4 场景和 complete usage；桌面非空面板与 390px 空面板均无控制台错误，窄屏无页面级横向溢出。临时课程及关联 run 已删除。本轮没有调用 DeepSeek，因为没有修改 Prompt 或 Provider 请求，真实 MySQL + mock 纵向链已覆盖新增职责。

#### M12.0～M12.3 对话式课程修订 Agent（2026-09-08，工程主链已实现）

课堂页头使用一个“智能修订”开关打开或关闭右侧 Agent 工作区，原“对话”和调度台“修订本场”不再作为两个入口。服务端新增独立 `AgentAdapter.streamTurn()`，保持原大纲/场景 `AIAdapter.generateText()` 不变；OpenAI-compatible 适配器解析正文、DeepSeek `reasoning_content` 与分片 tool arguments。system prompt 裁剪 OpenMAIC 的“先读、最小补丁、保存后按需复读”流程，并补充 `edit_deck`/`generate_scene` 的工具选择、稳定 sceneId、串行 revision 和确认语义。模型未返回 reasoning 时不显示空思考卡。

迁移 005 新增 `agent_sessions/agent_messages/agent_runs/agent_confirmations`，迁移 006 为 `agent_runs` 增加可选 `metrics_json`。同 session 运行互斥，GET 会话或列表时按 deadline 收尾过期 running 并标记 interrupted；消息保存 UI 块并能重建标准 assistant/tool/tool_call_id 历史。侧栏用 SSE 展示正文、思考和工具状态；思考卡、工具组、单工具入参/结果均默认收起，刷新后从 MySQL 恢复。浏览器实测发现并修复 session 状态更新导致 loading 提示不结束的问题。

真实 slide 修订回归暴露出原 4,096 单轮输出预算可能被第二轮可见思考耗尽，模型在产生正文或工具调用前以长度结束，而侧栏没有呈现运行错误。当前 Agent 总输出预算已提高到 16,384，且不另设单轮思考预算；长度截断会显示明确错误。进行中的思考耗时改为前端 0.1 秒刷新，消息自动跟随只在滚动位置接近底部时启用，用户主动上滚后可以正常查看历史内容。

侧栏关闭现在只隐藏 Drawer，不会取消进行中的 Agent Run；课堂组件保持 Drawer 实例存活，显式“停止”仍是唯一的用户取消入口。重新打开后可继续查看当前流式块，完成后按同一 Session 恢复持久历史，课程刷新仍按稳定的受影响 sceneId 协调。

2026-09-09 根据人工验收反馈补充侧栏可用性修复：Drawer、会话头部和消息区限制横向溢出，窄窗口不再裁切左侧内容；删除、测验修改和测验重生成等等待确认操作在工具组中直接显示操作说明、影响范围和确认/取消按钮，原始入参与结果仍可展开查看；新会话从首条用户消息生成短标题，旧的默认课程标题按首条用户消息补齐，并提供不修改课程内容的手动重命名入口。

M12.0 的 `list_scenes/read_stage/grep_stage` 均从 CourseRepository 读取；source 采用 12,000 字符游标分页，interactive 返回剥离平台注入后的作者 HTML，搜索采用 NFKC 不区分大小写字面量并限制 30 个命中。M12.1 的 `patch_stage` 支持 set/remove/str_replace/add_element/delete_element，路径限当前单页 `/content` 与 `/actions`；所有 operation 先作用于副本，再经身份保护、富文本净化/interactive HTML policy、SceneSchema 与 CourseSchema 一次保存。图表值数量与标签、表格行列只补充基本结构一致性。

quiz 题目实际变化会冻结完整候选页并产生 confirmationId；用户确认前 Course 不变，确认后 Scene ID 保持，题目/选项 ID 重建，题目与 actions 同批保存并在现有 Repository 事务中清理旧作答。只改 quiz actions 不确认、不清作答。

M12.2 新增 `CourseDeckService` 与两个 Agent 工具：`edit_deck` 支持目录 rename、move 和一次确认 delete；`generate_scene` 支持 slide/interactive 直接整页重生成、quiz SSE 长确认重生成，以及按 `SceneOutlineSchema` 新增页面。新增页先在内存扩展并通过完整 CourseSchema，再登记 `activeOperation.purpose=insert` 租约；生成失败、取消或超时只清理自己的租约，不保存占位 outline。整页替换返回 `oldSceneId/newSceneId/outlineId`，前端按稳定身份刷新课程并在删除当前页时落到相邻页。当前不含 `duplicate_scene`、视觉截图工具和撤销历史；没有增加教学质量或固定成功率门禁。

2026-09-09 补齐四个恢复/一致性缺口：过期插页租约由后续 Agent 或生成请求恢复为原 ready 课程；每个工具完成后在下一次模型调用前更新同一条 assistant 轨迹；确认记录由 MySQL 行锁原子领取，重复确认不会执行两次，Session 状态由仍在运行/等待的真实记录推导；历史未执行工具的原始 JSON 参数不再二次编码。侧栏同时阻止同一客户端重复提交确认，最终回复 Prompt 使用适合当前纯文本渲染的简洁中文。该加固没有扩展工具范围或增加内容质量门禁。

验证：相关 lint、严格 TypeScript 通过；完整单测为 33 个文件、192 项，MySQL 集成为 21 项，新增用例只覆盖过期插页恢复、工具检查点、确认原子领取/状态推导和历史参数编码四条核心风险。此前 production build 与 Chromium E2E 1/1 仍作为现有侧栏、两级折叠和刷新恢复证据，本轮未因后端确定性加固重复运行；真实 DeepSeek 也未重复调用，因为这些故障语义由仓储和 Service 测试直接证明。M12.3 按 run 保存模型/工具计数、耗时和可获得 token；生成页 usage 仍保存在 `Scene.generation`，尚未自动聚合进 Agent run，未知 usage 保持缺失。既有真实 DeepSeek 隔离验收已记录查询/搜索、调序、明确补丁、新增、slide/interactive/quiz 重生成、删除取消和确认状态；不以 Mock 结果替代人工内容质量判断。

#### M12.3 真实 DeepSeek 与浏览器验收证据（2026-09-08）

本轮使用 `eval/scripts/m12-3-deepseek-acceptance.mjs`，所有写入均针对新 UUID 的 MySQL 隔离副本。8 页副本完成 `list_scenes`/`grep_stage` 只读、`edit_deck` 调序、明确 `patch_stage`、slide/interactive 整页替换和 quiz 长确认；6 页副本完成 `generate_scene` 新增第 7 页；删除案例只确认后取消。模型曾先提交缺字段的新增 outline，工具返回 `INVALID_ARGUMENT` 后按 Schema 补齐并成功；8 页副本新增请求正确返回“课程最多 8 个页面”且 revision 不变。一次自然语言补丁存在“第一处正文”歧义，模型读取后请求澄清，没有误写。真实运行记录包含工具生命周期、实际 arguments/result、前后 revision、run metrics 与 session history；最终页面分别归档为 8 份和 7 份 `1280×720` MHTML。浏览器截图位于 `output/playwright/m12-3-sidebar-idle.png`、`m12-3-sidebar-scrolled-top.png`、`m12-3-sidebar-thinking-expanded.png`；DOM 检查确认消息区 `overflow-y=auto` 且 `scrollHeight > clientHeight`。这些是结构和交互证据，不等于教学内容、事实正确性或 interactive 逻辑已由机器证明。

#### M12.3 侧栏可用性修复与会话标题（2026-09-09）

针对人工试用反馈完成轻量 UI 与会话元数据修复：侧栏宽度使用视口上限并隐藏内部横向溢出，会话选择器、重命名控件和消息内容不再把抽屉向右撑出；等待确认不再要求用户先打开二级工具详情，工具组内直接呈现“这个操作会做什么、会影响什么”以及确认/取消动作。工具原始 arguments/result 仍保留在可展开详情中，便于需要时审阅。

会话创建默认使用“新对话”，首轮用户消息写入后自动生成可辨认的短标题；历史中仍是旧默认课程标题的会话在列表或详情读取时按首条用户消息补齐。侧栏标题旁提供手动重命名，调用独立 PATCH 只更新会话元数据，不改课程 revision、页面内容或 Agent 历史。该修复不新增教学质量门禁，也不改变 M12 工具协议与确认语义。

#### M12.4 课程工作台与会话管理体验补强（2026-09-09，已实现）

真实试用表明，M12.3 的会话列表、当前会话重命名和模态抽屉只满足最小恢复需求：打开侧栏后遮罩会阻断课堂场景操作，会话条目没有逐项菜单和删除能力，标题补齐复用普通重命名还可能刷新用于最近活动排序的时间。M12.4 在不改变 Agent 工具、Prompt 和课程保存链的前提下，把桌面端改为课堂真实画面与对话并存的工作区，由 `ClassroomRuntime` 统一维护当前 scene；课堂主区域继续负责场景导航，侧栏只保留消息场景标签，避免重复的当前场景卡片。会话列表改为逐项菜单、原地重命名和原位二次点击删除，并处理运行中禁止删除、删除当前会话后的回落及标题补齐不污染活动时间。窄屏仍使用覆盖式面板。

实现与证据：`ClassroomRuntime` 保持场景状态唯一真源，桌面宽屏通过布局预留右侧工作区，中等屏使用不阻断课堂的轻量覆盖，窄屏保持全宽覆盖；历史用户消息保留发送时的 sceneId，点击消息标签可回到仍存在的页面。会话条目使用相邻的主选择按钮和 `···` 操作按钮，内联重命名支持 Enter/Escape，删除按钮首次点击后原位显示“确认删除”，删除接口在 Repository 层以课程归属、真实运行/确认状态做最终判断，删除当前项后回落到最近会话或创建空白会话。标题补齐与过期状态恢复在状态未变化时不刷新 `updated_at`。

`pnpm lint`、`pnpm exec tsc --noEmit`、`pnpm test`（34 个文件、194 项）、`pnpm test:db`（22 项）和 `pnpm build` 均通过。Edge 真实课堂页回归确认桌面侧栏打开后真实 slide/interactive 画面仍可见，课堂原有场景导航可继续操作；会话逐项菜单、内联重命名、Escape 取消和删除按钮原位变为“确认删除”均可用，控制台无 warning/error。删除确认只在回归中打开并取消，未删除已有用户会话。M12.4 不包含服务端截图、第二份 SceneRenderer、全文搜索、批量管理、软删除/回收站、多会话并行、视觉 Agent、版本历史或专业幻灯片编辑器；完整交互、接口、异常边界和精简测试要求见 [M12 方案](stage-plans/m12-conversational-course-revision-agent-plan.md)。

同日按进一步体验反馈统一课堂入口：页头原“对话”按钮改为带明确开关状态的“智能修订”滑块，调度台不再重复显示“修订本场”。开关、导出和退出使用同一矩形描边、高度、间距和悬停反馈，只有开关内部轨道保留滑块语义，不另设与课堂风格冲突的胶囊外框。同一入口继续支持讨论、查询和修改，开启时使用当前场景作为下一条消息锚点，关闭再打开不会清空未发送草稿；该调整不改变 Agent 工具、Prompt 或课程保存语义。本次 `pnpm lint`、无增量 TypeScript 检查、M12.4 核心测试、production build 和 Chromium E2E 1/1 均通过，并在本机课堂页核对了窄屏按钮组与开关状态。

2026-09-10 继续做轻量体验收口：宽屏侧栏左边缘可拖动，默认 470px、范围 360～680px，并在保证课堂约 720px 最小空间的前提下把宽度保存在浏览器本地；中等屏和窄屏仍沿用原覆盖布局。Agent 最终回答改为安全 Markdown/GFM 渲染，支持标题、列表、代码块和表格，思考过程及工具入参/结果仍显示原始文本且不开放原始 HTML。会话删除继续使用现有“删除 → 确认删除”原位二次点击，不增加额外说明；本轮不新增无障碍适配。`pnpm lint`、无增量 TypeScript 检查、M12.4 核心单测、production build 和包含侧栏拖动/Markdown 表格的 Chromium E2E 1/1 均通过。

#### M11 原始资源包导出基线（2026-09-07，已实现并完成验收）

按 [M11 导出方案](stage-plans/m11-slide-export-plan.md)完成 M11 导出：课堂页头部新增“导出资源包”（ready/partial 可用、draft 禁用），客户端以 pptxgenjs + jszip 生成 ZIP（课程 PPTX + `interactive/<序号>_<安全标题>.html`）。以下记录保留 2026-09-07 的原始基线：chart → PPTX 原生图表（数据无损）、shape pathFormula → PPTX 预设几何（历史手写 path 当时识别不了会跳过）、table → addTable、text → 富文本 runs、code → 等宽文本并对长内容启用收缩、line → 直线及箭头/虚线；当时 `curve` 按端点直线近似，渐变取首色。2026-09-14 的后续保真优化已经替换 path、curve、渐变代表色和文本尺度行为，当前事实以下一小节为准。导出始终是只读操作，不写库、不改 revision。

配套模块：`lib/export/{filename,rich-text-runs,pptx-mapping,build-course-package,use-export-zip}`、`components/export/export-button`，工具 `scripts/archive-course-to-eval.mjs`（数据库课程 → eval/runs MHTML 归档）与 `export-structure-check`/`export-browser-check` 两个自检脚本。`pnpm check:export` 已作为正式命令接入；结构检查通过 `jiti` 复用 TypeScript 导出实现，并对 API 响应、ZIP 条目、PPTX 页数和互动 HTML 做失败即退出的断言。

验收：14 个 M11 相关单元测试（文件名安全化、runs 解析、六类映射含主要降级分支、字体/透明度/长代码文本、打包结构）+ 全量 164 单测、tsc、lint、build、e2e 回归全部通过。两门真实课程结构自检通过：v2.4《TCP 拥塞控制》3 页、v2.3《后端语言选型》4 页，页数一致、表格进入 PPTX、原生图表部件（barChart）生成、文本中文内容完整；浏览器 E2E 已覆盖点击下载、解包、完成提示状态播报和刷新恢复，ZIP 样例留存 `output/export-check/`。AC-E02（PowerPoint/WPS 人工打开核对）已由用户于 2026-09-07 人工核对通过。

#### PPT 可编辑保真优化（2026-09-14，已完成）

该工作是 M11 之后的独立质量增强，不改 ZIP 结构、数据库或课程 revision。实现确认课程字号与线宽属于 1000×562.5 逻辑画布单位，因此 PPTX point 换算由普通 CSS 的 `0.75` 修正为 `72/75 = 0.96`；文本框的 10 unit 内边距、7 unit 段后间距、默认行高、字体和垂直对齐由 `resolveTextLayout` 同时供网页与 PPTX 使用。富文本新增白名单内 `font-family` 的 run 级映射，普通文本框仍固定宽高且不默认自动扩框。

新增 `svg-pathdata 6.0.3`：可靠 `pathFormula` 继续走 PowerPoint 预设形状，其余合法 M/L/H/V/C/S/Q/T/A/Z path 规范化后写入可编辑 `<a:custGeom>`；A 圆弧转为三次贝塞尔，`curve` 线条保留二次贝塞尔控制点，不再按端点直线近似。该版本保持项目 Node 20.9+ 部署边界。当前表格契约补齐 14 unit 字号、7×12 unit 单元格边距、等分行高、填充和边框，图表补齐轴标签、图例、轴线和网格线的核心样式。渐变仍降级为可编辑纯色，但改用 50% 位置插值代表色并继续计数；字体仍不嵌入。

验证：`pnpm lint`、`pnpm build`、完整 `pnpm test`（34 个文件、197 项）通过；核心 XML 用例确认 `custGeom`、`quadBezTo`、文本 margin、行距和段后距进入 PPTX。`EXPORT_BASE_URL=http://localhost:3000 pnpm check:export` 对两门真实 ready 课程通过，分别生成 3 页与 4 页 PPTX，表格和原生柱状图未回归，样例留存在 `output/export-check/`。本机 Microsoft PowerPoint 已只读打开 TCP 样例并成功导出 3 张 `1600×900` PNG，未见文字截断或元素越界；空白表格列经 API 核对来自课程 JSON。用户随后检查输出样例并自行下载多门课程进行主观验收，确认新版效果较旧版明显更和谐，本项工作已收口。完整边界见 [PPT 可编辑保真优化方案](stage-plans/pptx-editable-fidelity-optimization-plan.md)。

#### M8 slide 视觉升级 v2.2：图表、表格、主题与量化排版（2026-09-05）

对照 OpenMAIC 固定提交的 slide Prompt 做差距分析后，确认页面单调来自四层叠加：Prompt 缺量化排版规则与整页示例、元素只有四类、全局单一色板、生成参数保守。本次升级在不改变 Course v5 结构和 quiz/interactive 链路的前提下完成：

- **Prompt v2.2**：移植 OpenMAIC 的文字宽度容量公式、字号×行数高度查表（强制查表）、对齐公式与“对称元素数值完全相同”、间距标准、三种装饰线配方（标题下划线/章节分割线/文字侧竖条）、输出前 12 项自检清单和一个完整整页 few-shot 示例；按 `SceneOutline.role`（hook/concept/mechanism/worked_example/practice/summary）给出六种版式骨架分支与两栏/三栏精确参数。User Prompt 注入本场主题 JSON，并删除“JSON 应明显短于输出上限”的过度压缩引导。
- **元素扩展**：`slide-schemas` 新增 `chart`（bar/column/line/pie，模型只输出 labels/series 数据，ECharts SVG 渲染、动画关闭、初始化失败降级为文字摘要）与 `table`（colWidths 比例 + 纯文本 rows，首行表头）两类元素；shape 支持 `gradient` 渐变填充和 `pathFormula` 预设（rect/roundRect/circle/triangle/diamond/rightArrow，规范化阶段在服务端解析为具体 path，渲染器仍只认 path）。
- **主题预设**：`lib/slides/theme-presets.ts` 定义三套主题（学术蓝青/经典蓝橙/淡彩清新）。经典蓝橙逐字取自 OpenMAIC 固定提交的 `lib/edit/slide-defaults.ts` 默认主题，淡彩清新取自其 slide Prompt 卡片示例的淡彩底色与配套深字；按 courseId FNV-1a 哈希确定性选择，同一课程所有场景共用一套。mock 适配器的 slide fixture 同样解析 User Prompt 中的本场主题 JSON 并使用主题色，保证 mock 回归覆盖各主题的真实渲染。默认主题与历史版本一致，存量课程场景不受影响。
- **规范化**：`normalize-slide.ts` 接收 chart/table 并做数据收口（labels 非空、values 强转数字且与 labels 等长、pie 只保留第一组系列、表格单元格净化并补齐列宽），pathFormula 解析与主题注入在服务端完成；既有安全边界（≤40 元素、坐标裁剪、富文本净化、无标题兜底）不变。

验证：`pnpm lint`、`pnpm test`（150，含新增 16 个图表/表格/主题/形状预设用例）、`pnpm test:db`（18）、`pnpm build`、`pnpm test:e2e`（mock 回归覆盖 chart/table/渐变圆角卡片/代码块渲染）全部通过；mock 服务真实浏览器截图确认 ECharts 图表、表格与渐变卡片位置和样式正确（`scripts/slide-visual-check.mjs`，输出 `output/slide-visual-check/`）。DeepSeek 真实生成首轮结果与后续迭代见下节；`ready` 仍只代表生成保存完成。

#### M8 后续：大纲级可视化规划 v2.3/v2.4（2026-09-05，真实 smoke 迭代）

`scripts/deepseek-slide-smoke.mjs` 首轮真实 DeepSeek 生成（《四种后端语言性能与生态对比》，5 场全部一次通过、0 修复、单场约 8s）证实：主题配色、装饰线配方、角色版式骨架均被模型遵循，但 4 张 slide 全部只有 shape+text——chart/table/渐变/line/code 零使用，worked_example 的演示位被文字卡片代替。对照 OpenMAIC 源码定位到机制差异：上游在**大纲阶段**（requirements-to-outlines 的 Special Element Design Guidelines）就用触发式指令让大纲模型把 `[Chart]`/`[Table]` 标记（含图表类型、维度、数据范围）写进 slide 页 keyPoints，keyPoints 原样透传给场景阶段执行；其 slide prompt 的 chart/table 章节反而只是纯 schema 参考。本项目 v2.2 只改了场景 prompt，大纲要点里没有任何可视化信号，与上游机制不符。

本轮按上游机制完成两级改造：`outline.v2.4` 在大纲 prompt 中加入标记约定（内容含可比较数字/趋势→[Chart]，≥3 行×2 列属性对比→[Table]，每页最多 1 个、仅限 slide 页）；`scene-slide.v2.3` 增加标记执行规则、图表类型选择指导（趋势 line/类别对比 column/占比 pie/长类别 bar）、worked_example 演示位必须 code/chart、mechanism 必须 line 连线的硬性要求，并新增含 chart 演示位的 worked_example 整页 few-shot。keyPoints 单条上限 160 字符足以承载标记，schema 无需变更，透传链路（keyPoints 原样进入场景 user prompt）沿用既有实现。

第二轮真实 smoke（《四种后端语言》同主题重跑）确认机制生效：concept 页出现 5 行 × 4 列真实 table，worked_example 页出现 column chart + 渐变卡片，全部一次通过、0 修复（证据已按 eval 惯例归档为 MHTML：`eval/runs/slide-v2.2-first-smoke/`、`slide-v2.3-marker-smoke/`、`slide-v2.3-tcp-line-issue/`、`slide-v2.4-tcp-smoke/`，两门课程保留在库中可对照）。随后用户自建课程（《TCP 拥塞控制》）暴露 v2.3 连线硬要求的执行工艺缺陷：mechanism 页语义正确地画了流程连线，但模型用"20px 短线 + 80×3 色条"拼接连接线，箭镞落在连接线中段指向色条而非节点边缘，且线（y=200）与色条（y=195）错位 5px（几何证据见 `eval/runs/slide-quality-audit/2026-09-05/`，审计脚本 `scripts/layout-audit.mjs`，批量连线审计 `scripts/line-craft-batch.mjs`，课程归档工具 `scripts/archive-course-to-eval.mjs`）。`scene-slide.v2.4` 据此修订：连线要求改为按内容关系条件触发（流程/因果→必须连线；并列/分类→分组卡片、不应画线），并加入连线工艺规范（从上一节点边缘到下一节点边缘、两端留 4～8px、单根长度 ≥40px、一条连接只用一根 line、禁止 shape 色条拼接、同排连线 y 对齐）。

#### M10 ready 单场景再生成与新版 slide 验收（修订能力 2026-09-01；需求验收 2026-09-02）

课堂调度台已向 ready slide/interactive/quiz 提供“修订本场”，要求填写 500 字以内意见并调用独立 `/revise`；降级页调用 `/regenerate` 干净重生成失败互动。只有修订会把当前旧场景作为不可信参考发送给模型，interactive 会先剥离平台 Runtime/CSP；降级重生成只发送错误背景。两条路径都按原大纲、Brief 与当前类型 Prompt 生成完整候选，成功提交才替换本场；失败保留旧场景及其他内容。不重做大纲、不重生成整课、不自动反复调用模型，也不实现编辑器。

新版 PPT 式 slide 已由项目负责人按已确认的课堂页面需求完成单人视觉验收，结论是采用新版样式作为 v0.4 当前基线，不再进行同题 A/B 配对或人工量表评分。v0.3 的六题课程、失败样本和 MHTML 继续作为历史留档；该结论只表示新版满足本项目的样式需求，不代表事实正确性、教学质量或统计意义上的版本优越性。

MHTML 是固定视口的静态视觉留档，不是响应式页面导出物。新版 SlideCanvas 在实时课堂中会通过 ResizeObserver 重新计算比例，但 MHTML 保存的是捕获时的 HTML/CSS 和内联缩放值；因此视觉留档按 `1280×720`、100% 缩放查看，窗口缩放能力以实时课堂页面为准。

ResizeObserver 循环重新作为运行错误降级，包括历史 HTML 桥接发送的 WARNING；宿主卸载 iframe，避免持续撑高页面。“重新加载原脚本”不调用模型，“重新生成本场互动”会调用模型。生成期间禁用重复提交和切场，可以取消等待；若取消时提交已经完成，刷新以数据库结果为准。

服务端沿用 operation id、expectedRevision 和过期租约：生成时保留旧 ready 场景，提交前复查所有权；失败恢复状态，冲突不覆盖其他写入。新增单元测试覆盖目标替换、失败保留、取消、并发冲突及提交失败恢复；MySQL 测试核对重新读取后的持久化结果。生成保存成功仍不等于生成脚本没有运行或教学问题。

quiz 修订和人工编辑都要求用户确认清理旧作答，最终替换 Scene 与按旧 sceneId 删除 QuizAttempt 使用同一个 MySQL 事务。2026-09-01 的 mock production 浏览器验收覆盖 AI 修订，以及人工修改题干、保存刷新、单选和多选完全匹配判分。加入 v4 自动升级回归后，本轮 `pnpm verify:full` 通过：129 项单元、18 项 MySQL、production build、Chromium E2E 1/1。

重新生成开始后不遮罩课堂：右侧“修订本场”按钮区域显示简短旋转动画和真实经过时间，课程仍可浏览；成功后自动刷新当前课程，从 MySQL 读取最终版本。该进度不伪造百分比，也不把动画阶段当作服务端实时状态；互动降级快捷再生成与课堂主动修订复用同一轻量反馈。

Quiz 已升级为 Course v5 / `scene-quiz.v2`：AI 可按教学需要生成 single_choice 或 multiple_choice，答案分别为 1 项或至少 2 项索引数组；服务端装配为 `correctOptionIds`。课堂提交 `selectedOptionIds`，多选仅在答案集合完全一致时正确。课堂调度台为 quiz 增加“手动调整题目”，可编辑 1～3 题、2～4 个选项、题型、正确答案和解析；该路径不调用模型，服务端重建全部题目/选项 ID，并与旧作答清理在同一 MySQL 事务提交。v4 课程读取时自动转换单选答案并在后续保存时落成 v5，v1～v3 仍不兼容。

本轮 `pnpm verify:full` 通过：122 项单元、15 项 MySQL、production build、Chromium E2E 1/1。Playwright CLI 验证原清洁机器人遇到布局循环后卸载 iframe；临时 mock 课程验证失败提示、重复点击禁用、单场替换、大纲/其他场景保持不变及刷新恢复 ready。临时课程已按 ID、主题、revision 与场景数量核对后删除（API 204，复查 404）。随后按用户要求对课程 `d67c6d7f-6dd5-4381-adbb-a4972f6b825a` 的第 02 互动执行一次真实 DeepSeek 再生成：REV.10 → REV.12，场景 ID 已替换，promptVersion 为 `scene-diagram.v2.3`，1 次上游调用、0 repair；新 HTML 约 23.4 KiB，课堂 iframe 实测 819×460，文档与视口同高，天气/数学两条路径均可完成。其余 3 个场景和 4 条大纲未改写。

#### M9 多样化互动（2026-08-31，已完成本轮验证）

正式路径已扩展为 diagram/simulation/game/code。分类选择 Prompt，不限制具体玩法；大纲可以编辑 widgetType、设计意图与 code 语言（Python/JavaScript）。outline.v2.3，互动 Prompt 为 scene-<type>.v2.3。模型直接输出 HTML，服务端从 scene-meta 提取讲解/fallback 后装配；避免整页 JSON 转义失败。diagram/simulation 16,000 tokens，game/code 20,000，注入后 256 KiB；没有增加 repair 轮次、玩法门禁或自动视觉审核。

本轮小范围布局优化增加 `lib/interactive/layout-templates.ts`：按类型提供主区+侧栏、主画布+底部控制条、编辑器+输出区三个可改写骨架，并在 Prompt 中附带 SVG viewBox、Canvas `ResizeObserver` 与集中式 reset 示例。课堂 `InteractiveRenderer` 只在展示层将 iframe 放进最大可用的 16:9 视口，工具栏不占用画布；独立 HTML 下载仍保持自身自适应和局部滚动，旧课程数据不改写。

后续 v2.3 稳定性修正：纠正自编 Canvas 示例的父子尺寸反馈风险，改为独立定位容器、尺寸变化才更新缓冲区、render 只绘图；补充数值转换、开始去重、正常失败与默认参数重置示例。当时曾将 ResizeObserver 通知降为告警，后因旧课程持续撑高页面，现已恢复降级，见上方 M10 小节。桥接保留文档行列、首错缓存与 PING 重放。没有增加自动 repair 或浏览器质量门。旧课程中的已有脚本默认不自动修正；本次课程第 02 互动是用户明确要求的单场再生成例外，`ready` 只说明生成保存成功。

上轮 `pnpm verify:full` 通过：115 单元、15 MySQL、production build、Chromium E2E 1/1。直接执行桥接/示例的单元测试覆盖当时的告警分类、初始化错误重放、Canvas 尺寸更新、数值输入与重置；当时 Playwright CLI 验证三个窗口尺寸下模板稳定、布局告警保留 iframe、真实 TypeError 显示行列并降级。布局告警保留 iframe 是历史策略，已由本轮恢复降级取代。

真实 DeepSeek 样本与操作记录统一在 `eval/runs/m9-runtime-v0.4/2026-08-31T07-55-39Z/`，只用既有大纲直接调用场景生成管线，未保存为新课程、未替换旧课。共 3 次调用、0 repair：初始模拟 32,602ms、游戏 29,757ms、补强重置提示后的模拟 30,718ms。初始模拟保留为 simulation-initial（源码发现重置仍保留参数）；最终 simulation 实测速度/阈值可调整，运行/暂停后计时能耗变化，重置恢复 1.2/0.45 与零计时，两个窗口下 Canvas 与容器边界一致、无布局告警。game 实测预算耗尽后宿主仍 ready，重置恢复100，三个任务可完成。游戏仍偏模块选择，模拟完整达标路线未穷尽；本次只证明这些运行分支，不宣称玩法质量或总体成功率达标。HTML 用于交互复现，本轮未额外做视觉评分或截图。

允许外部资源/连接，iframe 仍只有 allow-scripts，无 allow-same-origin。CSP 禁止对象/子 frame/表单等；网络开放意味着不能承诺防外传，页面显示敏感数据提醒。代码使用可终止 Worker，Python 加载固定 Pyodide，初始化60秒、默认执行5秒，错误答案与代码异常留在页内。平台30秒初始化超时或未处理错误（含 ResizeObserver 循环）时卸载 iframe 并显示 fallback。可重新生成本场互动、重载同一 HTML 或跳过。无关库消息忽略，课堂协议仍检查来源/结构。

新增迁移003修复数据库仍限制3～5场景的遗漏：存量约束扩为3～8以保留历史行，新课程领域约束4～8。迁移004新增 Quiz 作答数组并迁移已有单选记录；课程 JSON 不做批量回写，v4 在读取时自动适配，v1～v3 仍明确拒绝。

校准目录为 `eval/runs/m9-diversity-v0.4/2026-08-31T02-40-51.257Z/`。两门6场景课程覆盖四类型，已保存12/12；原JSON包装导致的模拟/游戏解析失败、一次description字段别名失败保留。改为原始HTML后模拟26,578ms、游戏37,977ms均一次调用0 repair。新Python clamp课程 `c61b1c84-370a-402f-8cce-552a12f87301` 四场景和大纲全部一次成功，code 约27秒。较早的工具路由code存在CDN编辑器高度覆盖按钮问题，未手工改写该页；新版Prompt补充编辑器尺寸与工具栏规则。

上轮 `pnpm verify:full` 全部通过：110 单元、15 MySQL、production build、Chromium E2E 1/1。既有E2E增加JS死循环终止和终止后再次执行，不增加独立质量门。浏览器探针验证JS/Python真实输出、停止、父DOM读取SecurityError与内存存储兼容；当时的布局优化另在 1280×720 下核对课堂互动视口为 806×454（约 1.778），工具栏位于视口外。

真实操作：simulation 在0%/100%失败率下分别20/20与0/20成功，完成/重置通过；game 正确顺序消耗预算10→3并完成，重置恢复；clamp code 的错误实现显示断言失败且宿主不降级，正确实现7/7测试通过并完成，重置恢复初始代码，1280×720下按钮无遮挡。最终diagram课程 `d67c6d7f-6dd5-4381-adbb-a4972f6b825a` 的第2场支持天气/数学两条路径，比较后完成，重置和刷新恢复通过；该课大纲与4场景也均一次调用、0 repair。

四门课程共20/20场景保存、20份MHTML，完整课程、生成历史与runtimeChecks收束到同目录report.json。保留两份旧v2.0运行失败页：工具路由code的编辑器覆盖按钮、数据救援diagram的入口漏绑/弹窗/SVG越界，未手工修改。game 样例虽能完成，仍有无效操作推进进度、顶部磁盘状态未更新的小问题，已列入报告，留给人工评估，不称为无缺陷或稳定成功率。MHTML只作静态对照，脚本能力请在课堂验收。

##### 历史：M9 diagram 基础版（已被上述范围扩展取代）

课程范围已改为 4～8 场景、默认 5。大纲页由用户选择 off/required，默认关闭，模型不能自动开启；required 在 4/5～6/7～8 场景下分别允许 1/1～2/1～3 个 interactive，至少 2 个 slide 和 1 个 quiz，首场 slide、互动不相邻。当前 Course v5 自动读取升级 v4；v1～v3 旧行不删除、不迁移，只隐藏并明确拒绝。

`outline.v2.2 → scene-diagram.v1.3 → HTML 后处理 → Scene JSON/MySQL → InteractiveRenderer` 已进入正式链。Prompt 裁剪自 OpenMAIC diagram-content，MIT 许可与参考来源见根目录 README 与 DEVELOPMENT 说明。首版收敛为点击节点看详情、完成探索和重置；不引入编辑器、导出、第二种 widget 或复杂自动修复。HTML 预算 12,000 tokens、注入后不超过 100 KiB；iframe 只有 allow-scripts，CSP 禁止外部网络，宿主检查 source 和严格 v1 消息。5 秒未 ready、脚本错误、非法消息显示纯文本 fallback，可以跳过，其他场景不受影响。

101 项单元测试（18 文件）及 13 项 MySQL 集成测试覆盖新契约与持久化；production build 和 Chromium E2E 1/1 已通过。E2E 包含互动操作、重置、完成、伪造来源忽略、非法消息降级、quiz 和刷新恢复。真实浏览器探针确认父 DOM 与 localStorage 被 SecurityError 阻止，外部 fetch 被 CSP 阻止；注入脚本错误进入 STATIC FALLBACK。

真实 DeepSeek 校准与逐场景 MHTML 收束在 `eval/runs/m9-interactive-v0.4/2026-08-31T01-41-38-550Z/`，不改动 M7.0 冻结六题。初版 HTML 检查误伤 SVG 命名空间/普通 function 已修正；repair 提示词补齐 interactive 分支。后续样例的 SVG 越界、额外 RESET_ACK 和漏绑下一步事件均按运行失败保留，再通过 Prompt 和最小交互逻辑收敛，不手工改数据库伪造通过。生成成功率与实际互动可用性分开记录，不据此小样本宣称稳定成功率。

最终 `scene-diagram.v1.3` 样例为“事务状态转换图：开始、提交与回滚”，courseId=`a3dfc090-4bc0-41c4-8da3-4e0b96af7225`，Course v4/revision 10/ready。大纲和四个场景全部一次调用通过、0 repair；互动 13,856ms。真实 Chromium 验证四个节点、完成事件、播放器完成、宿主重置和刷新恢复；1280×720 课堂下 iframe 为 821×387，文档同尺寸且无滚动溢出。最终 `pnpm verify:full` 通过 101 项单元测试、13 项 MySQL 集成测试、production build、Chromium E2E 1/1。当时 diagram 基础版退出验收完成；生成内容的教学与视觉质量仍需人工评价，不承诺所有新 HTML 无逻辑或版式错误。

### 2.2 早期系统能力快照（M6 基线留档）

> 本节保留 M6 阶段形成的基础设施验收快照；当前最新 **Course v7 / 12 张业务表 / 21 个接口** 结构请直接查阅 [database-schema.md](database-schema.md) 与 [api-reference.md](api-reference.md)。

#### 数据库与仓储

- 使用 `mysql2/promise` 的服务端进程级连接池；
- `ai_teaching` 数据库中的 courses、quiz_attempts 和 schema_migrations 表；
- `001_initial_schema.sql` 与幂等迁移执行器，重复执行会跳过已登记版本；
- `CourseRepository` 的 InMemory 和 MySQL 两个实现；
- courses 采用关系型顶层字段加 JSON 聚合列，读取后重新执行完整 CourseSchema；
- save 使用短事务和 `WHERE id = ? AND revision = ?`，成功后 revision 加一；
- quiz_attempts 通过外键在删除 Course 时级联清理；
- 数据库不可用、版本冲突、存储数据损坏和配置错误具有独立错误类型。

#### 页面与接口

- `/`：创建 MySQL 课程、显示重启后恢复的历史课程并显式确认删除；
- `/generation/[courseId]`：从 MySQL 读取草稿，审核大纲，串行生成场景，展示逐项进度和失败重试；
- `/classroom/[courseId]`：从 MySQL 恢复课程；至少一个成功场景即可部分预览，整课 ready 时正式播放；固定渲染 slide/quiz/code；
- `POST /api/courses`、`GET /api/courses`、`GET/DELETE /api/courses/[courseId]`；
- `POST /api/courses/[courseId]/outline/generate`：正式大纲生成与提交；
- `PATCH /api/courses/[courseId]/outline`：人工编辑后的结构与语义复验；
- `POST /api/courses/[courseId]/scenes/[outlineId]/generate`：只生成 URL 指定的一个场景；
- `GET /api/health/database`：只返回状态、数据库名和版本，不返回主机、用户或密码；
- `GET /api/health/config`：校验当前 AI 档位，只返回 mode、provider、model 和超时；
- 所有失败响应统一为 `success:false + error(code/message/retryable/requestId)`。
- 首页创建草稿显示“保存 MySQL → 打开工作台”的分阶段进度、耗时和 requestId；成功后使用完整导航规避开发模式 RSC 长时间停在 Rendering；
- 大纲与场景生成页面显示当前阶段、耗时、结束状态和 requestId，服务端同步输出 started/running/succeeded/failed 结构化日志。

#### AI 大纲与场景管线

- `MockAIAdapter` 与 `OpenAICompatibleAdapter` 共用 `AIAdapter` 接口；
- `AI_MODE=remote` 时由服务端 `AI_PROVIDER=deepseek|bailian` 选择配置档，浏览器不能覆盖 Key、Base URL、模型名或 Prompt；
- OpenAI-compatible 请求使用 `/chat/completions` 和 JSON mode，认证、限流、超时、网络与上游响应错误具有稳定分类；
- 解析只接受纯 JSON、单个 JSON 围栏或首个平衡对象，随后执行严格 Zod 和课程级语义门；
- 传输错误最多重试两次，格式/结构/语义错误最多调用一次 repair，总上游调用硬上限为 4；
- 模型不生成实体 ID，装配器补齐 outline、Scene、Question、Option 和 Action ID；quiz 模型只返回 `correctOptionIndexes`；
- `outlineGeneration` 保存 Provider、实际响应模型、Prompt 版本、requestId、耗时、upstreamCalls、repair 标记和可用 token usage；
- 每个 Scene 也保存独立 `GenerationMetadata`，slide 与 quiz 使用各自的版本化 Prompt；
- 大纲和每个场景均使用两个短事务包围模型调用，迟到响应必须同时匹配 operation id 和 revision；
- 场景失败只修改目标 `SceneProgress`，其他 Scene 保留；pending 场景仍可继续，failed 场景重试后按 outlineId 替换而不是重复追加；
- 进程崩溃遗留的 generating 操作只有租约到期后才能由相同 outline 恢复。

#### 配置与安全边界

- `.env.example` 只提供无密码示例；真实 `.env.local` 被 Git 忽略；
- DATABASE_URL 只在服务端数据库模块读取，没有 `NEXT_PUBLIC_` 变量；
- 模型 Key、Base URL 与模型名只在服务端 Route Handler 调用链解析，没有 `NEXT_PUBLIC_` 模型配置；
- 参数化 SQL 用于所有业务值；数据库名在迁移脚本中经过标识符白名单；
- 数据库失败会返回 `DATABASE_UNAVAILABLE`，不会伪装成空课程列表；
- 固定渲染与代码块纯文本安全边界继续保留；HTML/JSX/TSX 仅允许位于 `code.code` 并由 React 转义，普通文本中的标签和外链仍被拒绝。
- 生成页离开或用户点击取消时会中止已登记的浏览器请求；迟到服务端事实通过刷新恢复；
- failed 场景只有 `retryable=true` 才显示重试，认证/配置错误明确要求修正环境；
- GitHub Actions 只使用 mock 与临时 MySQL，不读取或调用远端模型 Key。
- `pnpm dev:inspect` 开启 Next.js Node Inspector 供 IDE 断点调试；普通 `pnpm dev` 同样保留业务结构化日志和每 10 秒心跳。

#### 课堂播放与学习行为

- 纯 playback reducer 覆盖 idle、playing、paused、awaitingLearner、completed；
- Action executor 顺序执行 speech、timed pause 与 learner pause，并用 sceneId、runId、actionIndex 拒绝迟到完成事件；
- TextOnlySpeechAdapter 按文本长度估算时长，是无语音环境下的默认路径；
- BrowserSpeechAdapter 仅在用户开启且 Web Speech API 可用时朗读，启动失败或不可用会回退 TextOnly；
- 手动切页、重新播放和组件卸载都会取消旧语音或计时器，暂停/继续复用当前任务而不是重复执行；
- quiz 进入页面即可作答；自动播放到 learner pause 时仍进入 awaitingLearner，所有题目成功保存后会停止当前讲解并完成本场景；
- 桌面课堂 Grid 行高只由左侧场景内容决定，右侧调度栏自动拉伸到同高，讲解正文占据剩余空间并独立滚动；窄屏布局回到普通文档流并限制讲解窗口高度；
- `POST /api/courses/[courseId]/quiz-attempts` 只接受 scene/question/option ID，服务端从 Course 查题判分；
- 作答独立写入 quiz_attempts，不增加 Course revision；语音偏好只保存在 localStorage。

## 3. 当前验证与验收总览

### 3.1 最新自动化检查

以当前工作树（含 PPT 可编辑保真优化）为准，当前已完成以下检查：

- `pnpm lint`：通过；
- `pnpm test`：34 个测试文件、197 项通过；
- TypeScript：由 `pnpm build` 的严格类型阶段通过；
- `pnpm build`：production build 通过；
- `pnpm test:e2e`：1/1 通过，覆盖 mock 课程创建、导出下载与解包、互动、测验和刷新恢复流程；
- `scripts/export-browser-check.mjs`：真实课堂点击、下载、解包和完成提示链路通过；
- `pnpm check:export`：两门真实课程的 ZIP 结构、PPTX 页数/文本、表格、原生图表和互动 HTML 检查通过。

### 3.2 M11 验收项

| 验收项 | 当前结果 |
| --- | --- |
| AC-E01：真实 ready 课程导出并校验 ZIP 结构 | ✅ 两门真实课程通过，PPTX 页数和互动页命名符合预期 |
| AC-E02：PowerPoint/WPS 人工打开核对 | ✅ 用户人工核对通过 |
| AC-E03：chart 导出为 PPTX 原生图表 | ✅ 生成 `barChart` 部件，数据无损 |
| AC-E04：降级元素在完成提示中分组计数 | ✅ 浏览器链路显示渐变降级提示；曲线已改为可编辑自由路径，斜线不误报 |
| AC-E05：导出不写库、不改 revision | ✅ 客户端纯只读转换 |

### 3.3 历史验证记录（M1～M6）

```text
pnpm db:migrate  # 首次 applied 001；复跑 skip 001
pnpm lint
pnpm test        # 15 个文件、64 项无数据库/API 契约测试
pnpm test:db     # 1 个文件、9 项真实 MySQL 测试
pnpm build
pnpm test:e2e    # 1 项 production Chromium 完整流程
pnpm verify:full # lint + unit + MySQL + build + E2E
```

单元测试在 M3/M4 覆盖项之外，新增播放器完整状态路径、暂停/继续不重复、快速切页迟到事件保护、可暂停 TextOnly 计时、BrowserSpeech 不可用回退，以及测验服务端判分和非法选项拒绝。MySQL 集成测试新增“服务端判分后由新作答仓储实例恢复记录且 Course revision 不变”。

Playwright CLI 在 production server 上完成“创建 3 场景草稿 → mock 生成 REV.2 大纲 → 确认后依次生成 2 个 slide 和 1 个 quiz → REV.8 ready → 进入课堂检查生成内容和答案选项”的浏览器链路。页面显示 03/03 独立提交，课堂显示 `REV.8 · MOCK`，控制台错误数为 0；验证课程随后已从 MySQL 删除。

M5 继续在 production server 上验证“进入 ready 课程 → TextOnly 开始播放 → 暂停状态 → 手工切到 quiz 并确认旧 Action 取消 → 讲解完成进入 awaitingLearner → 选择答案 → 服务端保存 → 本场景 completed”。页面显示 `ACTION 2 / 2` 和“回答正确”，MySQL 查询得到 1 条 `correct=1` 作答记录且 Course 保持 `REV.9`；浏览器错误与警告均为 0。验证课程和 Playwright 临时产物在验收后清理。

M6 将上述人工步骤固化为 `e2e/mock-course-flow.spec.ts`：在 1280×720 Chromium 中创建唯一主题课程，生成 REV.8 ready 课程，验证播放/暂停/继续、手工切页取消、quiz 无需播放即可提交、服务端判分、页面刷新、首页历史和 `/api/health/config`，最后无条件删除测试课程。本地 production E2E 1/1 通过；API 错误 envelope、三档配置解析和非法请求另由 Vitest 自动覆盖。

2026-08-25 在本机 remote 档位下复跑质量门时发现 Playwright 服务会继承 `.env.local`，使标称 mock 的 E2E 误用真实 Provider。现已在 `playwright.config.ts` 强制测试服务使用 `AI_MODE=mock`、禁止复用未知配置的既有 3100 端口服务，并让 ESLint 忽略 `output/` 中的报告、trace 与截图生成物。修复后 `pnpm verify:full` 完整通过：14 个文件 45 项单元/API 契约测试、1 个文件 9 项 MySQL 集成测试、production build 和 Chromium E2E 1/1 均成功。

M6 可观测性补强回归进一步故意延迟课程创建响应，确认首页在等待期间显示 MySQL 写入阶段、耗时和 requestId，随后通过完整导航进入工作台。生产进程已用固定 requestId 核对 `course.create.started` 与 `course.create.succeeded` JSON 日志；临时验收课程均已删除。

远端 DeepSeek 场景 smoke test 暴露并修正了恢复分类：`INVALID_MODEL_OUTPUT` 表示本次输出及一次修复均未通过契约，但新请求重新采样仍可能成功，因此会保存为可重试错误。前端同时兼容修复前已保存的同码错误，并在失败场景右侧显示“重试”；修复 Prompt 明确限制 slide block 字段、callout tone 和 quiz option 的 `label` 字段。用户随后对两个失败场景执行了付费重试，最终课程达到 `5/5 ready`，证明真实 Provider 下已完成场景不会因局部失败或重试丢失。

2026-08-25 从 MySQL 对课程 `40e63cea-8afd-462c-b888-300e4ddee3d9` 进行脱敏核验：最终状态为 `ready`、`REV.16`，大纲 Provider 为 `deepseek`、模型为 `deepseek-v4-flash`、Prompt 为 `outline.v1`，耗时 14446ms、上游调用 1 次。5 个场景均保存独立元数据，类型为 4 个 slide 和 1 个 quiz，成功请求耗时依次为 7759、14219、18071、11979、11143ms；其中第 3 个 slide 与第 5 个 quiz 使用一次模型修复并记录 `upstreamCalls=2`，其余场景为 1 次调用。验收记录只保留运行元数据，不记录主题、Key、Prompt 正文或模型原文。

课堂长讲解布局使用现有 1344 字真实场景完成浏览器检查：左侧 stage、Grid 行和右侧调度栏均为 1263px，讲解窗口随剩余空间扩展到 `clientHeight=793`，实际内容 `scrollHeight=3093` 且 `overflow-y=auto`。左右栏动态同高，浏览器控制台 0 error / 0 warning。

## 4. 当前非阻塞限制与可选扩展

- 百炼兼容配置尚未用有效 Key 联调；该能力不属于当前 MVP，后续有双 Provider 对比需求时再验收；
- 超时租约可以被下一次显式生成请求接管，但尚无后台扫描器主动恢复遗留操作；
- 尚未在另一台机器复现部署；当前项目只承诺本机或受信任网络运行，异机交付按需扩展；
- BrowserSpeech 的回退与控制已自动测试，实际系统音色和听感仍需目标演示机器人工确认；
- M11 当前只在课堂页提供导出入口；互动 HTML 不承诺离线运行，PPTX 渐变仍以 50% 插值代表色降级为纯色，字体文件不嵌入，Windows 保留设备名等低概率输入不增加严格门禁；M12.2 页序与生成、M12.3 会话体验已进入工程主链，真实隔离副本验收已留档，人工内容判断仍按方案边界执行。

上述项目均不阻塞当前 MVP，也不改变已经关闭的 v0.4 退出门；M11 是已完成的独立扩展，M12 按单 Agent 工具闭环分批推进，专业编辑器和论文研究问题留在 MX 单独立项。

## 5. 当前质量边界与历史差距

### 5.1 当前仍成立的质量边界

- 当前自动化门禁主要保证 JSON/Schema、领域结构、运行状态、持久化和恢复链路，不等于事实正确性、教学深度、案例价值或互动教学质量；
- Slide、Interactive 和 PPTX 导出均已有真实样例验证，但单个或少量课程不能证明平均内容质量，也不能据此作出统计意义上的版本优越性结论；
- MHTML 是固定视口的视觉留档；本次用户主观验收只证明已检查样例和自行下载的多门课程较旧版更和谐，不代表逐像素一致，也不代表所有未来课程都没有排版或字体替换问题；
- 互动 HTML 的运行质量仍需按具体场景进行课堂验收；导出后的 HTML 可能依赖外部资源，且不再处于课堂 iframe 的完整运行边界内。

### 5.2 历史记录：M6 阶段质量差距

以下内容保留 M6 阶段的质量差距记录，用于说明 M7～M10 为什么需要继续演进，不作为当前版本的直接状态描述：

M6 证明的是结构、状态、持久化、恢复和运行闭环，不代表课程内容已达到 OpenMAIC 的表现力。当时实现的限制已经从代码与真实课程中确认：

- 创建请求只有 topic 和 3～5 场景数；即使用户把受众、难度和学习结果写进 topic，当前系统也只把它当作一段不透明文本，没有逐字段归一、默认补全、来源记录或冲突处理，后续调用无法证明使用的是同一份教学要求；
- outline.v1 只要求“概念、机制到应用”，SceneOutline 没有场景角色、常见误区、案例/练习意图或互动计划；
- 当前 slide 使用 PPTElement 画布，quiz 支持 single_choice 与 multiple_choice；
- scene-slide.v1 主要约束 JSON 字段和宽松长度上限，paragraph 最多 500 字符、列表单项最多 180 字符、callout 最多 400 字符，没有“屏幕摘要与讲解稿分工”或整页密度预算；
- SlideRenderer 将全部 Block 放入单列文档流，正文继续使用 21～30px 的展示型衬线字体；长段落因此获得接近标题的视觉重量，结构合法但容易呈现为纵向讲义；
- 当前 JSON 没有 card/process/comparison 等内容关系，也没有可持久化的绝对坐标画布；即使只修改 Prompt，Renderer 也无法稳定生成类似幻灯片的并列、流程或对比布局；
- 场景上下文只有课程标题计划和前一 ready 场景摘要，不能显式追踪已覆盖/待覆盖目标；
- Action 由程序装配为 speech/pause，没有页面元素动作或互动协议；
- 当前 repair 与质量门主要保证 JSON/Schema/领域结构，不评价事实正确性、教学深度和案例价值。

DeepSeek 已验收课程的 5 个场景为 4 个 slide + 1 个 quiz，适合作为 v0.3 工程基线样本，但单个样本不能证明平均课程质量。当前 v0.4 采用需求验收口径；若论文后续需要声称 Prompt/契约版本带来客观质量提升，再另行设计固定主题集和同一模型配置下的独立比较实验。

## 6. 历史里程碑记录（M6.5～M7.1）

以下内容是按时间保留的历史实施与验收记录。当前状态以第 1～5 节为准。

### M6.5 远端响应韧性与可观测性验收结果

M6.5 已完成。`OpenAICompatibleAdapter` 现在分层读取 HTTP 2xx 响应，区分空体、非 JSON、异常 envelope 和空 content；outline/scene pipeline 作为唯一重试决策者，在单请求 4 次硬上限内执行最多 2 次指数退避重试。Abort 不会在已取消请求内继续调用，但保留用户之后手动恢复的语义。

M6.5 主验收时 62 个单元测试、9 个 MySQL 集成测试、production build 和 1 条 Chromium 完整课程 E2E 已通过。真实 DeepSeek `deepseek-v4-flash` smoke 生成 3 场景课程：outline 使用 1 次上游调用，三个 scene 分别使用 2、4、2 次。第 2 场 repair 在第 2、3 次调用收到 `empty_content + finish_reason=length`，日志记录 `ai.upstream.retrying`，第 4 次恢复并完成 3/3 ready。临时课程已删除。

2026-08-26 缺陷回归确认课程 `6648e038-c9df-4faa-b77f-f49bfc75f4d0` 的第 4 场连续失败并非远端 envelope 故障，而是 React 教学内容中的 JSX 被全对象 HTML 正则误判。校验现已只检查会作为普通文本展示的字段，排除始终被转义的 `code.code`；Prompt 与 repair Prompt 同步声明只读源码边界。同时课堂门禁从“Course.status 必须 ready”调整为“至少存在一个已保存 Scene”，partial preview 显示完成数、原始场景序号和返回生成页入口。修复后 `pnpm verify:full` 通过：15 个文件、64 项单元测试，1 个文件、9 项 MySQL 集成测试，production build 与 Chromium E2E 1/1 均成功。

### M7.0 质量基线与场景归档

M7.0 相关内容已统一收束到 `eval/`：`config/course-quality.v1.json` 固定概念解释、机制流程和编程实践三类共 6 个公开主题，`README.md` 是唯一操作与验收说明，`scripts/` 保存输入校验、正式采集和 MHTML 迁移工具，`runs/` 保存正式结果。六题输入已于 `2026-08-27T13:24:42.566Z` 冻结。

正式采集前，`pnpm eval:baseline` 会检查评价集已冻结，且服务明确运行在 `remote + deepseek`。业务层不额外手动重试，生产管线内部受限重试和一次 repair 保持不变，失败样本不删除。mock smoke 验证真实课堂逐场景切换和 Chromium MHTML 归档，成功后自动删除临时课程与文件。

正式基线运行 ID 为 `2026-08-27T13-36-18-569Z`：4/6 课程为 `ready`，2/6 为 `partial_failed`，保存 28/30 个场景；共记录 50 次上游调用、31711 输入 token 和 62567 输出 token。两个第 5 场景在修复后仍不符合契约，以 `INVALID_MODEL_OUTPUT` 保留。六门课程均从 MySQL 重新读取并核对 ID、revision 和场景清单，再归档为 28 份 `1280×720` MHTML；没有调用创建、大纲生成或场景生成接口。

实施中还发现并修复了一个原有契约缺陷：用户 topic 允许 500 字符，而草稿 title 最多 120 字符，原实现直接复制会让长主题在创建阶段失败。现在保留完整 topic，只为草稿 title 派生 120 字符内摘要，并补充回归测试。本次 M7.0 证据重做后的完整回归为 16 个文件、68 项单元测试、9 项 MySQL 集成测试、production build 和 Chromium E2E 1/1 通过。

2026-08-28 需求澄清后，提交 `85be4b9f` 遗留的 `slide-density.v1.json`、44 张 PNG、DOM/密度报告、`scores.json` 和独立汇总脚本被删除或收束。`report.json` 继续保存原课程、narration、quiz、生成耗时、调用、token、repair 和错误；`summary.md` 只做事实索引，`scenes/` 保存逐场景 MHTML。后续配对评分不再作为 M10 任务；M8～M10 只承诺 `1280×720` 及更大桌面视口，MHTML 仅用于固定视口视觉留档。

M7.0 没有修改 Prompt v1 教学策略、Course Schema、Renderer 或 CSS。M7.1 已在不改写这些基线产物的前提下升级正式运行链；M8 PPT 式只读幻灯片画布、M9 多类型互动和 M10 单场景再生成及新版 slide 需求验收均已完成。M11 导出已于 2026-09-07 完成，M12.0～M12.3 工程主链已于 2026-09-08 完成，M12.4 课程工作台与会话管理体验补强已于 2026-09-09 完成，真实隔离副本案例与浏览器证据已归档；后续可继续补充多课程人工内容/互动质量判断，专业编辑器继续后移为 MX。完整边界见 [M7～M10 方案](stage-plans/m7-m10-v0.4-quality-and-interaction-plan.md)和 [M12 方案](stage-plans/m12-conversational-course-revision-agent-plan.md)。

### M7.1 CourseBrief、Course v2 与 outline.v2.1

新建课程统一写入 `schemaVersion: 2` 和非空 `brief_json`。首页保留 topic 为唯一必填输入，并增加可折叠高级设置；字段缺失由原始描述或默认值补齐，显式空数组仍表示用户明确选择“无”。`interactionMode` 在当前 Schema 中固定为 `off`，M7.1 不产生 interactive 场景。

`outline.v2.1` 在一次正常模型调用中返回 `detectedBrief`、有限 warning、courseTitle 和带 `role/misconceptions/assessmentFocus` 的 outlines。模型不再重复回传 resolved Brief；服务端按 `explicit_setting > prompt > default` 独占计算最终值。成功时 Brief、来源、警告和大纲在同一个 expectedRevision 提交。大纲页展示每字段采用值和来源；场景生成前修改 Brief 会把变化字段提升为显式设置，清空旧大纲、进度和生成元数据。

本阶段不实现旧课程迁移。已有 v1 行原样留在 MySQL，列表只查询 v2；按 v1 ID 访问返回 `LEGACY_COURSE_UNSUPPORTED`，按未来版本访问返回 `FUTURE_COURSE_SCHEMA_VERSION`。这样不需要清库，也不会把当前默认值错误套到历史课程。M7.0 的 `report.json`、`summary.md` 和 MHTML 未被修改。

最终自动证据为：`002_course_brief.sql` 成功应用；17 个文件、75 项单元测试通过；1 个文件、10 项 MySQL 集成测试通过；ESLint、production build 和 Chromium E2E 1/1 通过。单元测试确认同一主题采用默认 Brief 与显式受众/目标时会形成不同教学计划；E2E 覆盖高级设置、Course v2 创建、outline.v2、逐场景生成、课堂播放、测验、刷新恢复和自动清理。M7.1 完整退出门已经关闭。

2026-08-29 首次真实运行 `outline.v2` 时发现管线仍沿用 M1～M4 为 `outline.v1` 设置的 2,000 输出 token 上限。5 场景请求连续三次以 `empty_content + finish_reason=length` 结束。现已将 `outline.v2` 单次输出预算调整为 6,000，并增加预算回归测试。随后使用 `deepseek-v4-flash` 重新执行 5 场景大纲 smoke：请求 `m71-outline-token-budget-smoke-20260829` 在 41,564ms 内成功保存为 `outline_ready`，包含 5 项大纲；共 2 次上游调用、一次结构修复、2,223 输入 token 和 5,699 输出 token，全程未再出现长度截断。临时课程验收后删除，不生成场景。

同日继续补齐大纲失败可追溯性：成功上游调用、首次校验失败和 repair 失败均有独立结构化事件，最终失败日志不再只有 `errorName`；API、课程 `lastError.details` 和前端错误卡会共同显示 requestId、上游调用次数、`json/schema/semantic` 阶段及最多 5 条脱敏问题。刷新失败课程后诊断仍保留，后续成功会按既有规则清空 `lastError`，历史事实以终端结构化日志为准。日志和数据库仍不记录 Prompt、模型返回原文、cause、Key 或连接信息。

2026-08-30 按“一次成功优先”把 Prompt/DTO 修订为 `outline.v2.1`：删除模型回传的冗余 resolvedBrief 和逐字一致门，补齐 JSON 骨架、role/CourseBrief 枚举与 optional 规则；服务端丢弃无害额外字段、把 optional `null` 归一为空缺，并移除会误伤 JSON/Prompt 正常课程标题的关键词门。第一轮 6 主题、6,000 tokens、90 秒测试得到 5/6 最终成功、4/6 首次上游调用成功、0 repair；唯一失败及一次恢复都源于 `empty_content + finish_reason=length`，没有 Schema/语义失败。随后调整为 8,000 tokens 与 120 秒，并用相同 6 个冻结公开主题复测：6/6 均在第一次上游调用通过，0 repair、0 失败、每门均保存 5 项大纲；总计 5,462 输入 token、24,310 输出 token，单门耗时 19,843～39,173ms。最终版本标签 smoke `outline-v21-final-smoke-20260830` 记录 `promptVersion=outline.v2.1`，28,241ms 内一次成功、0 repair、849 输入 token、3,903 输出 token。全部临时课程验收后删除，未生成场景。本轮最终 `pnpm verify:full` 通过：17 个文件、80 项单元测试，10 项 MySQL 集成测试，production build 和 Chromium E2E 1/1。

M8 已完成 OpenMAIC 幻灯片纵向链的范围裁剪。Course 当前版本升级为 v3，旧 v1/v2 行不迁移、不删除，只在列表隐藏并按 ID 明确拒绝；新 slide 只允许 `content.canvas`，旧 block 联合和 Renderer 已删除。`scene-slide.v2` 直接返回背景、带坐标的 `text/shape/line/code`、narration 与 summary；服务端过滤坏元素、收口坐标、补默认值、净化富文本、分配元素/代码行 id 并装配 `1000 × 562.5` Slide。课堂使用只读 SlideCanvas 等比缩放，PPT 标题保留在画布内，外层只显示细场景元信息。

真实 DeepSeek 校准先复现了 `deepseek-v4-flash` 默认 high thinking 把 8,000/12,000 token 消耗在隐藏推理、最终 content 为空或截断的问题。适配器现只对首轮 `scene` 关闭 thinking，大纲与 repair 保持默认推理。调整后 HTTP 缓存、TCP 拥塞控制、二分查找三个主题首场均一次通过、0 repair，耗时 8,001～10,822ms，输出 1,421～2,088 tokens，生成 9～15 个元素；额外二分查找第二场也一次通过，仅一条 width 超限的 line 被局部丢弃。3 门课程的 4 个已保存场景已归档为 MHTML，运行目录为 `eval/runs/m8-slide-v0.4/2026-08-30T09-23-19-191Z/`，没有 PNG 或自动视觉评分。

M8 最终 `pnpm verify:full` 已通过：17 个文件、85 项单元测试，11 项 MySQL 集成测试，production build 和 Chromium E2E 1/1。OpenMAIC 固定提交与 MIT 许可声明后续已整合至根目录 `README.md` 与 `DEVELOPMENT.md`。下一步是 M9：独立裁剪 diagram Prompt、HTML 后处理和 iframe Renderer，形成一个自包含 diagram 闭环，不引入 LangGraph、多智能体、多模态、RAG、媒体或第二种 widget。
