# Stage 5　冷启动知识追踪与个性化练习

> 实施定稿（v3 · 精简闭环版，已合入 2026-12-18 独立审查修订） · 2026-12-18 · 平台 `d6a8238`（仅本文档有未提交修改） · 研究仓库 `a7d5216`<br>
> 基于 [Stage 4.6 知识点分层与 Course v7](./stage-4.6-knowledge-components.md) 及 [Stage 4.6E & 4.6F 验收报告](./stage-4.6-evaluation.md) 编写，并合入独立只读审查对 v2 的 3 项 P0 契约修补与事实纠偏。本文为**待执行的实施规划文档**，尚未写入 Stage 5 业务代码或数据库迁移。研究侧链接按当前工作区两个仓库的相对路径解析。

### 已锁定核心决策总览

| 决策项 | v3 锁定方案 |
| --- | --- |
| 默认模型 | `MOOC-Radar` Stage 4B `akt_semrasch_c` |
| 默认权重 | **Fold 6、`seed=42`、`λ=0.2`**（5 折 `best_val_auc` 中位数折，SHA-256 `7bbf878cccb210dff04f251f58225425416b78b9825da54673554205a14e7f2c`） |
| 备用权重 | `MOOC-Radar` Stage 4B `akt_semrasch_dual_detach`（**Fold 6、`seed=42`**，SHA-256 `095fcf166aa955d82b9045a146f2f1c2069e36ad4d0504065947187eb3881f8e`）；通过启动配置重启切换，不做热切换 |
| 智能练习候选池 | **首版固定 `k=0`（只实现逐题动态排序约定 `N` 题）**；论文与界面统一称「基于 KT 的逐题动态排序」，`k=1/2` 额外候选与多 KC 配额优化后置（`Sheet` 预留 `targetCount` 字段） |
| 固定参考题集 | 直接实时复用当前课程已发布且未撤回的末测题，附轻量稳定哈希 `referenceSetVersion`（不建独立表） |
| 中性难度探针 | 低优先级可选项（全库 43 个 `confirmed` KC 已有 42 个被末测覆盖；5B 按研究契约实现 `/kt/mastery` 探针，前端亦可按排期直接展示“暂无参考题”） |
| 数据库变更 | `012_learner_knowledge_tracing.sql`：仅新增 2 张表（`learners`、`kt_decisions`）与 2 个可空列（`quiz_sessions.learner_id`、`quiz_attempts.learner_id`）；不建分析历史快照表 |
| 离线降级策略 | **本轮固定降级**（某轮选题超时或失败后，余下题目按原稳定顺序完成；服务恢复后允许重算分析与新开智能练习） |
| 预计工期 | 预留 **7～9 个有效开发日**（5A～5E） |
| 答辩演示方式 | 预生成真实未作答候选题，现场实时完成 KT 推理、动态重排与 A/B 同题对照 |

---

## 0. 项目背景、毕设定位与当前实测快照（2026-12-18）

### 0.1 毕设定位与优先级

本项目为本科毕业设计本机原型，基本仅由作者本人使用、验收与答辩演示，**不存在大规模真实学生队列**。整体优先级明确为：

1. **核心：冷启动知识追踪算法研究**（Stage 4A～4C 已完成并冻结，统计结论全部来自公开大数据集）。
2. **其次：AI 教学辅助平台工程建设**（M1～M12 + Stage 4.5～4.6 已完成）。
3. **最后：Stage 5 端到端算法接入**（定位为“锦上添花”的工程闭环验证与答辩演示）。

Stage 5 **不追求在平台上开展伪教学实验或采集大规模真实作答数据**。只需 **1～2 门代表课程 + 2 个本机演示档案（A / B）**，各完成约 1 轮末测（4 题）+ 1 轮智能巩固（6 题），合计十几道题即可完整呈现三项核心成果：① 真实冷启动推理（消费刚生成、无训练词表 ID 的新题）；② 严格因果闭环（答前预测、独立作答、历史更新与动态排序可追溯）；③ 跨学习者个性化展示（相同题目行为难度一致，不同历史产生不同预测与排序）。

### 0.2 双仓库与本机环境实测快照

以下为 2026-12-18 实际检出与只读查询核实的事实：

| 维度 | 当前状态 | 实测详情 |
| --- | --- | --- |
| **教学平台** (`ai-teaching-assistance-platform`) | `d6a8238`（仅本文档未提交） | Next.js 16.3.2 / React 19.2.8 / TypeScript / MySQL / Zod 4。已完成 M1～M12、教学材料驱动生成、智能对话双模式、Stage 4.5，以及：<br>• `1677b93`：Stage 4.6A～4.6F（`Course v7` 单版本、`KC → Point → Question`、`outline.v2.7`、`scene-quiz.v3.3`、简化两态四操作 `KnowledgeMapEditor`、`QuizSessionRepository`、`011` 用量保留方案 2B）及批出题弹性重试与自动缩减；<br>• `75e512c`：修复「预览与调题」弹窗 Portal 布局、课堂末测页恢复「智能对话」与「参考材料」入口、支持成课后 3～5 题增删并同步 `assessmentPlan.slots`；<br>• `fb97ffb`、`d6a8238`：前端显示微调与文档体系优化（含 `DEVELOPMENT.md`、`docs/api-reference.md`、`docs/database-schema.md` 及 8 张截图）。<br>既有验收记录：`tsc --noEmit` 0 错误、`pnpm lint` 0 错误、`pnpm test` 41 文件 / 283 条通过、`pnpm build` 成功（12-17 后两笔改动尚未重跑全量 `pnpm test:db` 与 `pnpm test:e2e`，安排在 Stage 5C/5E 随新迁移补跑；本轮修订文档未重新执行测试）。`lib/kt/` 尚未创建。 |
| **平台数据库** (`ai_teaching`) | 已应用迁移 `001`～`011`（11 条） | `011` 已被 [011_generation_runs_preserve_on_delete.sql](../../migrations/011_generation_runs_preserve_on_delete.sql) 占用。库内现有 **12 门** `ready` 的 v7 课程（0 门旧版）、`7` 条 `quiz_sessions`、`1` 条 `quiz_attempts`、`0` 条 `quiz_withdrawals`（少量手动试用匿名记录，接入 `learner_id` 后保持 `NULL` 不自动认领）。<br>**KC 覆盖实测**：全库共 **43 个 `confirmed` KC，其中 42 个已被当前末测覆盖**，仅《从零到闭环：AI Agent 开发的最小可运行体系》中的「资源约束下的决策与权衡」暂无末测参考题。<br>12 门课程包括 4.6F 建成的 9 门（Java 线程池、栈与队列、HTTP 缓存、数据库事务与隔离级别、浏览器页面加载机制、TCP 拥塞控制、React 状态更新、二分查找与边界处理、虚拟内存与分页机制）及后续新增 3 门（中国地貌格局、简单加减乘除、AI Agent 开发的最小可运行体系）。 |
| **Stage 4.6 交接样例** | 已就位（Git 忽略） | 本地存在 `eval/runs/quiz46/stage5-mapping-sample.json`（Git 忽略产物），属于**真实数据库与业务链路产生的脚本化验收作答样例**（共 10 行：8 条有效、1 条提示后作答、1 条模拟撤回 + 1 条 `provisional` 示例，末测 4 题共享同一提交组）。**注意**：模拟撤回恰好排除了唯一的答错记录，**最终 8 条有效历史全部为 `correct: true`**。该样例适合验证映射、分组与过滤，不足以验证不同历史对预测的响应，因此 5A 需补充一份包含独立答错记录的固定测试样例。 |
| **算法仓库** (`kt-research`) | `a7d5216`（工作区干净） | Stage 4A～4C 全部完成并冻结：876 份 Stage 4B 正式 `best.pt` 已解包至本地 `outputs/runs/`（`outputs/` 下含早期/冒烟运行共 1,116 份权重）。`stage4b_q_cold` 等正式测试运行目录包含 `best.pt`、`config_snapshot.yaml`、`epoch_history.json`、`metrics.json`、`preds_test.npz` 五个文件；**120 份 `stage4b_cold_val` 内层选参目录不含 `preds_test.npz`**。`outputs/runs/joint_domain/` 仅含 1 份 Stage 3 冒烟权重 `stage3_smoke/semrasch_joint_seed42/best.pt`，无 Stage 4B 正式权重。`outputs/figures/` 已生成 7 组 PDF + 300 DPI PNG 论文图表；既有单测记录 `25/25 OK`。`service/` 目前仅含 `README.md` 与 `__init__.py`。 |
| **本机 Python 与编码器环境** | **2 项待补** | 虚拟环境 `E:\Study\深度学习\.venv` 就绪（`PyTorch 2.11.0+cu128`，`CUDA` 可用；对比选定权重训练环境为 `PyTorch 2.6.0+cu124`）。<br>• **待补项 ①**：`fastapi` 与 `uvicorn` 均未安装。<br>• **待补项 ②**：`kt-research/.env` 已配置 `HF_HOME=E:/hf_cache` 与 `BGE_MODEL_PATH=E:/hf_cache/bge-base-zh-v1.5`，但 `E:\hf_cache` 不存在，用户 `~/.cache/huggingface/hub` 下也无 `*bge*` 缓存；且 [resolve_bge_source](../../../冷启动知识追踪研究/kt-research/src/features/bge_encoder.py#L20) 会清空整个进程的代理环境变量并在目录缺失时回退到 Hugging Face 模型名，需在 5A 独立预下载并验证离线加载。 |

### 0.3 版本演进与裁剪边界

相较 2026-12-16 初稿，v3 明确**保留**证明闭环所必需的核心能力，**后置/不做**面向大规模长期运营的重型设施：

| 类别 | 项目 | 处理 |
| --- | --- | --- |
| **保留（核心闭环）** | 冻结权重在线推理、新题即时语义编码、末测答前预测留痕、本机 A/B 档案切换、逐题动态排序、教师 A/B 同题对照、服务离线本轮固定降级、模型/历史/决策可追溯 | 全部保留 |
| **后置 / 不做** | 独立参考题集表、学习分析历史快照表、趋势折线图、多模型运行时热切换、独立登录鉴权、`KT_EXTRA_CANDIDATES=1/2` 额外候选池、多 KC 自适应配额优化、模型管理后台、向量数据库/Redis | 全部不做（仅在 `Sheet` 预留 `targetCount`） |
| **按排期低优先级** | 无题 KC 的中性难度探针（全库 42/43 已覆盖） | 5B 保留接口实现，前端可按需直接显示「暂无参考题」 |

---

## 1. 学习者与教师会感受到哪些变化

**让学生在交卷后知道哪里值得再练，并能马上开始一组会随作答动态调整出现顺序的练习。** 教师可以用同一批刚生成的新题，对比两位学习者作答前的预测与推荐顺序。只要平台判分与记录正常，Python 推理服务离线时仍可做完整套题。

| 决策 | Stage 4.6 留下的基础 | Stage 5 精简闭环增量 |
| --- | --- | --- |
| 谁在答题 | 基于 `quiz-visitor` Cookie 的本机匿名答卷 | 轻量学习者档案、页头切换与全链路隔离历史（含演示档案标记） |
| 课末测验 | 末尾唯一一组，3～5 题（默认 4 题，成课后支持增删），统一交卷 | 题面保持固定，开卷前基于同一历史 `H0` 批量预测。交卷后一次刷新本课分析 |
| 独立练习 | 全课 / 指定 KC（含优先考点） / 指定考点 / 错题相关，5～8 题（默认 6 题） | 增加「智能巩固（逐题动态排序）」。每题提交后，在剩余未做候选中重新挑选下一题并锁定 |
| 练习小结 | 首次作答、使用提示、错题、按 KC 分组回顾与回看讲解 | 增加基于同一 `referenceSetVersion` 的本轮前后预测对比、下一步建议及证据量 |
| 教师复核 | 来源页、版本、正确项、解析、AI 换题与错题撤回 | 新增默认收起的 A/B 同题对照面板，在固定历史截止点下对比相同难度与不同个人预测/排序 |

原研究计划见 [阶段五目标](../../../冷启动知识追踪研究/毕设算法拓展方案：融合题目语义的冷启动知识追踪%20notion.md#L514) 与 [微服务目标接口](../../../冷启动知识追踪研究/kt-research/docs/design-spec.md#L112)。原有 Stage 4B 冻结实验与 Stage 4C 图表保持不变。

---

## 2. 页面设计

### 2.1 轻量学习者切换

在课程库、课堂和练习页的页头复用同一个「当前学习者」入口。未选择档案时显示「本机访客」，按普通模式作答；选择或新建昵称后进入个人记录。首版不要求注册、密码或真实姓名；演示档案明确标记「演示档案」。

- A 做到第 3 题切换 B 时，先保存 A 的草稿，关闭当前解析，清空视图中的选项、预测和提示，再加载 B 的本课记录。保存失败时保留 A 的答题界面并允许重试。
- 前端所有学习者侧请求显式携带当前 `learnerId`（访客为 `null`）；A 的迟到响应不得写入 B 的界面。既有匿名历史（`learner_id IS NULL`）不自动归到任何新建档案。
- 档案服务仅面向本机原型演示，不代表多用户身份认证或线上班级权限隔离。

### 2.2 本课学习分析

末测/练习结果页保留原有「本次答对 3 / 4」、按 KC 分组回顾和逐题解析，新增「本课学习分析」区；`/practice/[courseId]` 设置页也可展开同一视图。

**示例界面内容，数字仅说明排版与含义，不能用作实测结果。**

| 知识点（KC） | 本次答对 | 固定参考题预测答对率 | 数据说明 | 下一步 |
| --- | --- | --- | --- | --- |
| 受限线性结构的插入删除端约束 | 1 / 2 | 58% | 参考题 2 道，其中 2 道已作答 · 本课独立作答 2 次（证据较少） | 重点练习 |
| 操作序列推演与指针状态 | 1 / 1 | 72% | 参考题 1 道（单题参考），其中 1 道已作答 · 本课独立作答 1 次 | 练一练 |
| 资源约束下的决策与权衡 | 未考查 | 61%（初始估计）或「暂无参考题」 | 末测无对应题 · 使用中性难度探针 / 待补充 | 自选练习 |

- 严格区分「本次答对」（实际观测）与「预测答对率」（模型估计），不把 `1/1` 画成已掌握 100%。
- 页面明确标注重叠与校准边界，例如：「基于已见参考题的当前估计，未经平台校准」。
- 首版**不画趋势折线图**；仅在练习小结中，基于**当前参考题集**回算本轮前与本轮后两个已冻结的历史前缀，并标注「按当前参考题集回算」（无法满足可比条件时显示「暂无可比估计」）。
- 明确标注 `provisional`（待整理）KC 不参与主 KT 估计。

### 2.3 智能巩固（基于 KT 的逐题动态排序）

在练习设置中提供「普通练习 / 智能巩固」切换（仅明确点击生成时调用出题模型）。从学习分析或错题解析进入时预选对应 `kcId`（及 `preferPointIds`），学生可自行调整范围或切回普通模式。

- **空历史提示**：缺少有效个人记录时仍允许启动智能巩固，界面明确提示「暂无个人有效作答，当前为模型初始估计」（完成有效独立作答后排序会随历史更新）。
- **出题与进度**：首版固定 `k=0`，生成约定 `N` 题（5～8 题，默认 6 题）并逐题动态调整出现顺序。系统严格区分三个计数（不得互相替代）：**实际完成题数**、**有效 KT 作答数**、**剩余候选题数**。
- **作答时**：一次展示一道已锁定题。学生可展开「为什么练这题」，仅展示温和的知识点与考查动作说明，不泄露答案或解法。
- **提交后**：先事务保存判分并返回解析，再调用后端对剩余未做候选重排并锁定下一题（幂等，刷新不变题）。若 KT 服务不可用或超时，提示「已保存，本轮将按普通顺序继续」。

### 2.4 教师 A/B 同题对照与复核

在**练习设置页、练习中途与结果页**提供同一个默认收起的「教师复核 / A-B 对比」面板（确保 3 分钟演示中答完第 1 题后可直接打开对比）。上方选择两个档案，下方固定**同一批候选版本、同一模型及编码器、同一排序策略**：

- **历史截止点约定**：两人历史均截止到**本批候选首次发出之前**（即该答卷 `kt_decisions(kind='practice_select', turn_index=0)` 记录的时刻/边界；若为末测则对应 `final_pre_predict` 开卷前），避免 A 已答其中 1 题、B 未答时污染「同题答前预测」。
- **表格列**：题目摘要、主 KC、估计难度 `difficultyZ`、A 预测、B 预测、各自推荐序位；展开行可查看 `question.id`、双方历史截止点、模型版本与推理耗时。
- **只读与诚实展示**：纯只读推理，不写入 `quiz_attempts` 或 `kt_decisions`，不计入学生曝光，不硬编码两人差距；若排序一致则照实展示并说明两人使用的是不同历史。

---

## 3. 核心契约、数据流与防泄露规则

### 3.1 系统交互时序

平台负责课程、题目、档案、判分、推荐展示与持久化；Python FastAPI 服务只加载冻结模型与 BGE 编码器，按请求无状态推理，**不直接读写 MySQL**，也不接收用户昵称、完整课程、教师原材料或数据库凭据。第一版按「学习者 × 课程」组装历史。

```mermaid
sequenceDiagram
    actor Learner as 学习者
    participant Web as 课堂或练习页
    participant API as Next.js 应用服务
    participant DB as MySQL
    participant KT as FastAPI 推理服务
    Learner->>Web: 开始一组智能巩固（N 题）
    Web->>API: 课程、范围、题量 N、learnerId
    Note over Web,API: 复用现有分批出题，生成 N 道已过审候选池
    Web->>API: POST .../next（锁定第 1 题，两阶段幂等）
    API->>DB: 读取答卷版本、有效历史 H0、候选池
    API->>KT: POST /kt/recommend（事务外调用）
    KT-->>API: 概率、难度、排序、模型版本
    API->>DB: 短事务复核版本，写 kt_decisions 并锁定第 1 题
    API-->>Web: 仅返回已发出题目视图
    loop 直到完成约定题量
        Learner->>Web: 提交本题
        Web->>API: 答卷、题目版本、选择、learnerId
        API->>DB: 事务保存判分与进度（不等待 KT）
        API-->>Web: 返回解析
        opt 仍有题目待完成
            Web->>API: POST .../next（两阶段幂等）
            API->>KT: POST /kt/recommend（基于当前有效历史重排）
            KT-->>API: 新排序（失败则触发本轮固定降级）
            API->>DB: 短事务写 kt_decisions 并锁定下一题
            API-->>Web: 返回下一题
        end
    end
    API->>KT: POST /kt/mastery（按当前参考题集回算本轮前后）
    API-->>Web: 展示本轮小结与前后对比
```

### 3.2 答卷 `Sheet` 状态扩展契约（解决动态排序与既有逻辑冲突）

现有 [QuizWorkspace](../../components/course/quiz-workspace.tsx#L281)、[updateSheet](../../lib/domain/quiz-session.ts#L132) 与 [commitSheet](../../lib/repository/quiz-sessions.ts#L55) 假设「下发全部 `questions`、提交后直接 `index += 1`、按数组下标记录 `position_in_session`」。为兼容智能模式且**不破坏普通练习、不新增数据表**，扩展 `Sheet` JSON 增加 4 个字段（旧答卷缺省视为 `strategy: "fixed"`）：

| 字段 | 类型 / 取值 | 作用 |
| --- | --- | --- |
| `strategy` | `"fixed" \| "adaptive"` | 区分普通固定顺序与智能逐题动态排序 |
| `targetCount` | `number` | 最终约定完成题量（首版 `k=0` 时等于候选池生成完后的实际题数；预留给未来 `k>0`） |
| `issuedQuestionIds` | `string[]` | 已锁定并发出的题目 `question.id` 有序列表 |
| `phase` | `"generating" \| "selecting" \| "answering" \| "finished"` | 显式区分候选生成中、等待 `next` 选题、当前题作答中、已完成 |
| `adaptiveDegraded` | `boolean`（可选） | 一旦某轮选题失败/超时即置 `true`，执行本轮固定降级 |

配套行为约定：
1. `Sheet.questions` 始终作为**完整服务端候选池**。`strategy === "adaptive"` 时，`studentSheet` **只下发 `issuedQuestionIds` 对应的题目**（按发出顺序），绝不提前下发未发出候选；同时单独返回 `phase`、`generatedCount`、`plannedCandidateCount`、`targetCount`，使前端 `fill()` 仅在 `phase === "generating"` 时继续调用 `generate`，不会因只下发第 1 题而误触发补题循环。
2. `updateSheet` 在 `adaptive` 模式下，提交当前题后**不再直接 `index += 1`**；若已完成题数达到 `targetCount` 则置 `phase = "finished"`，否则置 `phase = "selecting"`，等待 `next` 锁定下一题。
3. `commitSheet` 写入 `quiz_attempts.position_in_session` 时，对 `adaptive` 答卷记录**实际作答/发出序号**（`issuedQuestionIds.indexOf(q.id) + 1`），不再使用 `s.questions.indexOf(q) + 1`。

状态流转：
```text
候选生成中 (generating) → 待选题 (selecting) → KT 决策锁定第 1 题 → 作答中 (answering)
  → 提交判分返回解析 → 待选题 (selecting) → 决策锁定下一题 → ... → 完成约定题量 (finished)
```

### 3.3 现有出题链路职责边界（禁止混淆三类故障）

- [generateSubsetBatch](../../lib/application/quiz-session-service.ts#L158)：负责单批生成、上游重试、复核及用量统计。
- [generateNext](../../lib/application/quiz-session-service.ts#L289)：负责部分持久化、失败任务轮换（动作/考点）、重试计数与复核耗尽后的自动缩减。
- [QuizWorkspace.fill](../../components/course/quiz-workspace.tsx#L281)：负责在 `generating` 阶段连续请求下一批。

**三类故障各自独立处理**：① 出题上游网络/服务故障保留已过审进度并提示「继续补题」（不缩减）；② 题目复核耗尽重试按既有逻辑自动缩减（最少 1 题，同步更新 `targetCount`）；③ KT 推理超时/离线触发本轮固定降级（不缩减、不重新出题）。

### 3.4 学习者档案全链路隔离

同一浏览器下的 A、B 两个档案共享 `quiz-visitor` Cookie（`owner_id`）。**所有学习者侧操作**（答卷列表读取、创建、生成、提示、保存、提交、`next`、学习分析、A/B 对照）均由服务端同时校验 **`owner_id`（浏览器归属）+ `learner_id`（档案归属）+ `course_id`（课程归属）**：

- 前端请求显式携带当前 `learnerId`（访客传 `null`），服务端核验非空 `learnerId` 确实属于当前 `owner_id`。
- 匿名访客统一使用 `learner_id IS NULL` 单独查询；`generateNext` 的近期 20 题去重同样限定同一 `learner_id`，避免跨档案串题或串错题。
- **创建幂等键**：保留原有 `UNIQUE KEY uq_session_create (owner_id, course_id, request_id)`，命中已有记录时复核 `learner_id` 一致（不一致返回 409）。**严禁将可空 `learner_id` 直接塞入 MySQL 联合唯一索引**，否则 MySQL 对 `NULL != NULL` 的语义会破坏匿名请求幂等性。
- **历史查询**：`LearningHistoryService` 使用独立联表 SQL 查询（关联 `quiz_attempts` 与 `quiz_sessions`，不复用带 `LIMIT 30` 的 `readSheets`），读取后在 TypeScript 应用层按 `question_id` 匹配 `payload.questions` 快照（规避 MySQL `JSON_TABLE` 字符集/排序规则冲突）。

### 3.5 数据库迁移 `012_learner_knowledge_tracing.sql`

紧接 [010_quiz_sessions.sql](../../migrations/010_quiz_sessions.sql) 与 [011_generation_runs_preserve_on_delete.sql](../../migrations/011_generation_runs_preserve_on_delete.sql)，采用幂等 DDL。执行前先备份 `ai_teaching`，并在隔离库 `ai_teaching_v7_dev` 演练新旧数据混读、重复迁移与删课级联。

| 实体 / 变更 | 字段与约束 | 说明 |
| --- | --- | --- |
| `learners`（新表） | `id CHAR(36) PK`、`owner_id CHAR(36) NOT NULL`、`name VARCHAR(60) NOT NULL`、`is_demo BOOLEAN NOT NULL DEFAULT FALSE`、`created_at BIGINT UNSIGNED NOT NULL`；索引 `(owner_id, created_at)` | `owner_id` 绑定 `quiz-visitor` Cookie |
| `quiz_sessions`（加列） | `learner_id CHAR(36) NULL`；索引 `(course_id, owner_id, learner_id, updated_at)` | 旧匿名答卷保持 `NULL`，不自动认领 |
| `quiz_attempts`（加列） | `learner_id CHAR(36) NULL`；索引 `(course_id, learner_id, submitted_at)` | 由服务端在 `commitSheet` 事务内按答卷归属写入；首版不强制新增 `session_id` 外键，但历史查询强制关联 `session_id` + `course_id` + `learner_id` |
| `kt_decisions`（新表） | `id CHAR(36) PK`、`session_id CHAR(36) NOT NULL`、`course_id CHAR(36) NOT NULL`、`learner_id CHAR(36) NULL`、`kind ENUM('final_pre_predict','practice_select') NOT NULL`、`turn_index TINYINT UNSIGNED NOT NULL`、`history_cutoff JSON NOT NULL`、`reference_set_version VARCHAR(64) NULL`、`model_version VARCHAR(120) NULL`、`policy_version VARCHAR(40) NOT NULL`、`selected_question_id CHAR(36) NULL`、`payload_json JSON NOT NULL`、`degraded BOOLEAN NOT NULL DEFAULT FALSE`、`degrade_reason VARCHAR(120) NULL`、`created_at BIGINT UNSIGNED NOT NULL`；唯一约束 `uq_kt_decision (session_id, kind, turn_index)`；外键 `course_id` / `session_id` `ON DELETE CASCADE` | 作答前写入，支撑追溯、防重复选题与前后对比 |

**`history_cutoff` 精确结构**（解决「撤回 B 又新增 D 导致计数同为 3」的污染问题）：
```json
{
  "attemptIds": ["att-01", "att-02"],
  "historyHash": "sha256-of-ordered-attempt-ids",
  "groups": [1, 2],
  "truncatedCount": 0,
  "cutoffAt": 1797495283432
}
```
单次推理最多仅 199 条历史（演示约十几条），直接保存有序 `attemptId[]` 成本极低且可 100% 重建。系统严格区分**当时预测**（已保存的 `kt_decisions`，永不覆盖，事后若其中 `attemptId` 被撤回可标记「受撤回影响」）与**当前分析**（按当前有效历史实时重算，自动排除撤回题）。

### 3.6 `next` 两阶段幂等处理

仅靠 `uq_kt_decision` 无法防止过期/迟到预测覆盖已锁定题目，因此 `POST .../next` 必须采用两阶段：
1. 读取答卷 `version`、`phase`、`turn_index`、有效历史与候选池（若已处于 `answering` 或已有该轮决策，直接幂等返回已锁定题）。
2. **事务外**调用 FastAPI `/kt/recommend`（不长期持有数据库事务；超时或异常则生成降级决策）。
3. **短事务内**复查 `version`、`phase === "selecting"`、`turn_index`、`learner_id` 与候选有效性；写入 `kt_decisions` + 追加 `issuedQuestionIds` + 切换 `phase = "answering"`（及 `adaptiveDegraded`）+ 递增 `Sheet.version`。并发冲突时重新读取并返回已锁定结果。

### 3.7 映射、筛选与重做/空白交卷判重规则

- `stem` = `question.prompt`（不拼选项、答案、提示、解析、预设难度或考点名）。
- `knowledgePoints` = `[question.task.kc.name]`（固定 `kc-name-v1`）。
- **历史更新并非每次提交都增长**：
  $$
  H_{t+1} = \begin{cases} H_t \oplus (q_t, r_t), & \text{满足有效历史条件} \\ H_t, & \text{提示、重做或其他排除情形} \end{cases}
  $$
  无论是否进入 KT 历史，只要该题已完成作答，就必须从剩余候选池中移除。

**保守判重顺序**（**先查是否已获得过答案或辅助，再筛有效作答**）：
1. 结合已完成答卷快照及 `hints` 状态，检查该学习者此前是否已对该题看过提示（`used_hint`），或已在已完成答卷中**空白交卷并解锁正确答案与解析**（[studentSheet](../../lib/domain/quiz-session.ts#L94) 在整卷完成后会解锁未答题解析，尽管未答题不写 `quiz_attempts`）。例如「首次提示答对 → 第二次独立答对」，**两次均不得**作为独立首答进入主历史。
2. 身份判重：相同 `question.id` 视为同版本；相同 `itemId` 保守视为同题修订排除重复证据（注意 [quiz-question-builder.ts](../../lib/domain/quiz-question-builder.ts#L40) 与 [scene-generation-service.ts](../../lib/application/scene-generation-service.ts#L253) 改题/重生成可能保留旧 `itemId`）；新 `itemId` 用**规范化题干 + 排序后选项文本指纹**辅助判重。不引入额外语义相似度判重服务。
3. 同时排除 `kc.status === "provisional"`、草稿、未答、仅展示、教师对比及 `quiz_withdrawals` 中的题目。

**普通编辑与明确撤回分开处理**：

| 教师操作 | 历史作答 | 当前参考题集 | 已保存预测 |
| --- | --- | --- | --- |
| 普通删题（如 4→3） | 保留（读快照） | 移除 | 保留 |
| 普通改题 | 保留旧版本 | 使用新版本 | 保留 |
| 仅改解析/提示 | 保留 | 原题目版本 | 保留 |
| 明确撤回错误版本 | 原始保留、KT 排除 | 排除旧版本 | 保留并标记受影响 |

*注*：首版固定 `k=0` 且撤回入口仅面向末测题，因此保持 `updateSheet` 既有“遇撤回题拒绝未完成答卷继续提交”的逻辑不变，无需引入未发出候选池逐项剔除逻辑。

### 3.8 严格预测时序与防泄露

- **末测开卷预测（独立候选批量）**：对 3～5 道题分别构造独立行 `H0 + Q1`、`H0 + Q2`、… 批量前向推理，目标位标签使用占位值。因 [AKTBackbone](../../../冷启动知识追踪研究/kt-research/src/models/backbones/akt.py#L108) 使用序列位置距离衰减，**绝不可**把多个末测候选串联成单条序列。
- **末测交卷历史构造（同组屏蔽）**：同卷正式作答共享同一 `submission_group`，映射为相同整型 `timestamps`，调用时显式传 `strict_time_group=True`（复用 [time_mask.py](../../../冷启动知识追踪研究/kt-research/src/models/time_mask.py#L8)）。
- **截断**：按 `max_seq_len = 200` 为当前候选保留 1 位，超长时截取最近完整的若干提交组（不劈开同一 `submission_group`）并记录 `truncatedCount`。

---

## 4. 推理服务与冻结模型包

### 4.1 数据集域选择与多概念事实说明

> **`MOOC-Radar` 并非单概念数据集。** 经直接统计 `data/processed/mooc_radar/questions.json`（共 `2,501` 题），每题关联 `1 / 2 / 3 / 4` 个 KC 的题目数分别为 **`412 / 1,213 / 768 / 108`**，即 **83.53%** 的题目具有多个 KC（见 [cleaning.py](../../../冷启动知识追踪研究/kt-research/src/data/cleaning.py#L398) 与 [03_extract_embeds.py](../../../冷启动知识追踪研究/kt-research/scripts/03_extract_embeds.py#L51)），模型通过概念语义向量均值获得题目的知识点表示。平台采用单主 KC 名称（`kc-name-v1`）作为这一输入形式的简化特例，存在一定的概念粒度与输入分布差异，但**无需为此改造 Stage 4.6 单主 KC 体系**。

综合语言、教育阶段（中文大学课程）、题目形态与概念文本表达，**仍推荐 `MOOC-Radar`**；不选用 `XES3G5M`（中小学数学、约 30.2% 计分冷题含图、层级路径 KC）或 `Joint-Domain`（本地仅 Stage 3 冒烟权重 `stage3_smoke/semrasch_joint_seed42/best.pt`，无 Stage 4B 正式权重）。

### 4.2 冻结指标对照与已锁定的 Fold 6 推理包

`MOOC-Radar`（Fold 2–6 × 3 种子，显式 Q-Cold，`strict_time_group`，来源 [experiment-log.md](../../../冷启动知识追踪研究/kt-research/docs/experiment-log.md#L182)）：

| 候选模型 | 显式 Q-Cold AUC | 难度 Spearman $\rho$ | 难度 RMSE_err | 局部扰动反转率（`±0.25`） | 相对 `akt_semrasch_b` 非劣 (题 / 生, `-0.002`) |
| --- | ---: | ---: | ---: | ---: | :---: |
| **`akt_semrasch_c`**（默认） | 0.8030±0.0107（与 `akt_semrasch_b` 并列） | 0.4970±0.0217 | 0.2056±0.0075 | 0.22% | ✗（CI `[-0.0031, +0.0030]`） / ✓ |
| **`akt_semrasch_dual_detach`**（备用） | 0.8013±0.0119 | 0.4779±0.0281 | 0.2056±0.0080 | **0.00%** | ✗ / ✗（XES 上为 ✓ / ✓） |

*措辞约束*：① `akt_semrasch_c` 与 `akt_semrasch_b` 的 AUC 四舍五入均为 `0.8030`，不作「预测指标最高」的笼统表述（其在 MOOC 上 Brier `0.1263`、LogLoss `0.4015` 为全表最低）；② `0.22%` 是固定其他表示、对目标难度标量执行 `±0.25` 扰动时的局部反转率（见 [offline_baselines.py](../../../冷启动知识追踪研究/kt-research/src/evaluation/offline_baselines.py#L295)），不代表自然题目间有 99.78% 的排序正确率。

**选折与选种子规则**：固定 `seed=42`，按 5 折 `metrics.json` 中的 `best_val_auc` 取**中位数折**作为工程部署实例（[trainer.py](../../../冷启动知识追踪研究/kt-research/src/engine/trainer.py#L634)、[splits.py](../../../冷启动知识追踪研究/kt-research/src/data/splits.py#L1005) 核实：5 折外层验证集均来自普通验证集，包含的正式留出冷题交互数为 0；`λ` 来自独立内层 `Cold-Val`；外层 `test_qcold` / `test_qcold_explicit` **不参与**选折。中位数折仅是避免偏向简单折的代表性工程规则，**不宣称为统计无偏选择**）：

| Fold | `akt_semrasch_c` `λ` | `akt_semrasch_c` `best_val_auc` | `akt_semrasch_dual_detach` `best_val_auc` |
| --- | ---: | ---: | ---: |
| 2 | 0.10 | 0.898655 | 0.899155 |
| 3 | 0.05 | 0.893663 | 0.893809 |
| 4 | 0.10 | 0.897204 | 0.897071 |
| 5 | 0.05 | 0.893493 | 0.893528 |
| **6（中位数，已锁定）** | **0.20** | **0.896235** | **0.895927** |

- **默认权重**：`outputs/runs/mooc_radar/stage4b_q_cold/q_cold_strictt_akt_semrasch_c_ld0.2_fold6_seed42/best.pt`（SHA-256：`7bbf878cccb210dff04f251f58225425416b78b9825da54673554205a14e7f2c`）
- **备用权重**：`outputs/runs/mooc_radar/stage4b_q_cold/q_cold_strictt_akt_semrasch_dual_detach_fold6_seed42/best.pt`（SHA-256：`095fcf166aa955d82b9045a146f2f1c2069e36ad4d0504065947187eb3881f8e`）

### 4.3 加载、编码与 `forward_embeddings` 实现契约

1. **推理包清单 `model_manifest.json`**：记录 `modelVersion`、run 目录相对路径、`best.pt` SHA-256、`config_snapshot.yaml` 路径、编码器名称/摘要/精度策略、`text_mode: stem`、`max_seq_len: 200`、`time_mode: strict_time_group`、`difficultyScale: "train_standardized_z"` 与选折规则。
2. **模型构造**：`SemRaschKT` 将两个离线语义表注册为 `persistent=False`，参考 [_load_semrasch_for_inference](../../../冷启动知识追踪研究/kt-research/scripts/06_smoke_cross_course.py#L346) 使用 `q_sem_emb=None, q_kc_sem_emb=None, embed_dim=768` 即可免加载 `.npy`；但**严禁直接照搬其硬编码 `xes3g5m.yaml`**，且不能直接调 [build_model_from_context](../../../冷启动知识追踪研究/kt-research/src/models/factory.py#L57)（会读离线向量）。须从 `config_snapshot.yaml` 完整读取并构造：
   - YAML 顶层：`variant`、`backbone`
   - `architecture`：`d_model`、`n_heads`、`n_layers`、`dropout`、`use_stem_residual`、`use_irt_head`、`diff_hidden_dim`、`diff_dropout`、`diff_clamp`、`res_hidden_dim`、`dual_z_mode`、`z_dropout`、`z_clamp`
   - `filtering`：`max_seq_len`
   - `warm_id_residual`：`enabled`、`drop_prob`
   - `torch.load(..., map_location=device, weights_only=True)["model_state_dict"]` 以 `strict=True` 加载后切换 `eval()`（注意：`strict=True` 无法拦截如 `z_clamp` 等非参数语义配置错误，必须通过 5B 在线 vs 离线数值对照验证）。
3. **BGE 编码与离线加载**：保持 [BGEEncoder](../../../冷启动知识追踪研究/kt-research/src/features/bge_encoder.py#L34) 与 [compute_q_kc_mean](../../../冷启动知识追踪研究/kt-research/src/features/bge_encoder.py#L79) 原样，在独立 FastAPI 进程中复用（避免改动研究侧代理逻辑）。5A 在独立下载步骤准备 `E:/hf_cache/bge-base-zh-v1.5`；服务启动时校验本地目录存在并强制离线加载，缺失时明确报未就绪状态，禁止运行时意外联网。在线按 `(encoder_version, cleaned_text)` 做内存 LRU 缓存。
4. **前向推理与 3 个易错点**（[forward_embeddings](../../../冷启动知识追踪研究/kt-research/src/models/semrasch/model.py#L279)）：
   - **① `override_mu` 覆盖整段序列**：中性难度探针必须先计算完整历史及目标位的原始难度，**再仅将目标位置零**（参考 [06_smoke_cross_course.py](../../../冷启动知识追踪研究/kt-research/scripts/06_smoke_cross_course.py#L463)），禁止传全零张量；`DUAL` 保留 `free_scalar` `u_q`，且绝不把 `u_q` 当作行为难度。
   - **② 禁止混批右填充误读 `[..., -1]`**：同一份历史拼接多个候选时可取 `[..., -1]`；不同长度历史（如 A/B 对照）**分别调用**，避免读取 padding 位置。
   - **③ 空历史首题无冻结主实验直接背书**：[KTWindowDataset](../../../冷启动知识追踪研究/kt-research/src/data/dataset.py#L125) 在 `strict_time_group` 下排除第一个时间组的计分位置（`eval_mask &= t_slice > t_slice[0]`），因此 `0.8030` 不能直接证明空历史首题预测可靠性，界面必须注明「暂无个人有效作答，当前为模型初始估计」。
5. **分层数值容差**（因训练环境 `PyTorch 2.6.0+cu124` + AMP 与本机 `2.11.0+cu128`，且 `BGEEncoder` 在 CUDA 用 `fp16`、CPU 用 `fp32`）：

| 对照场景 | 初始容差 / 观察阈值 |
| --- | --- |
| 相同向量、相同设备、FP32 原始 `forward` vs 在线 `forward_embeddings` / 服务前向 | `atol=1e-5, rtol=1e-5`（硬门槛） |
| 同运行环境、缓存命中 vs 未命中；同组标签扰动；目标占位标签扰动 | `1e-5`（硬门槛） |
| CPU FP32 vs CUDA FP16 完整链路（概率 / 难度标量） | `1e-3` / `1e-2`（初始观察阈值，5B 实测后定档；极接近概率的排序交换须单独说明） |

### 4.4 FastAPI 接口契约与平台侧模块

四个端点位于 `kt-research/service/`（沿用 [service/README.md](../../../冷启动知识追踪研究/kt-research/service/README.md)）：

| 端点 | 输入 | 输出与调用时机 |
| --- | --- | --- |
| `GET /health` | 无 | `ready`、`modelVersion`、`encoderVersion`、`device`、`cacheSize`、`startupMs` |
| `POST /kt/predict` | `requestId`、`historyRevision`、`history[]`、`candidates[]` | 按 `versionId` 返回 `pCorrect`、`difficultyZ`、`difficultyAvailable`、`truncatedHistoryCount`、`modelVersion`、`latencyMs` |
| `POST /kt/mastery` | `requestId`、`historyRevision`、`history[]`、`kcs[]`（含 `kcId`、`kcName`、`referenceItems[]`） | 每个 KC 返回 `mastery`、`method`（`reference_mean` / `neutral_probe` / `unavailable`）、`referenceCount`、`modelVersion` |
| `POST /kt/recommend` | `requestId`、`historyRevision`、`history[]`、`candidates[]`、`targetProbability`（默认 `0.60`） | 一次批量打分，返回 `ranked[]`（`versionId`、`pCorrect`、`difficultyZ`、`reason`）、`modelVersion` |

**平台侧新增模块（最小侵入）**：
- `lib/kt/client.ts`（读 `KT_SERVICE_URL` / `KT_TIMEOUT_MS`，未配置时视为不可用并降级，保证无 Python 环境与 `AI_MODE=mock` 正常）
- `lib/application/learner-service.ts`、`lib/repository/learners.ts`（含内存实现）
- `lib/application/learning-history-service.ts`（独立联表、快照匹配、提交组映射、保守判重）
- `lib/application/practice-selection-service.ts`、`lib/repository/kt-decisions.ts`（含内存实现）
- 轻量 API 路由：`/api/learners`、`/api/courses/[courseId]/learning-summary`、`/api/courses/[courseId]/quiz-sessions/[sessionId]/next`、`/api/courses/[courseId]/kt-compare`（教师只读对照）

---

## 5. 掌握度与动态排序策略

### 5.1 固定参考题集与轻量版本标识

对课程内 `confirmed` KC `c`，取当前课程已发布且未撤回的末测题中主 KC 为 `c` 的子集作为 `R(c)`，在同一历史 `H` 下求均值：

$$
M(c, H; R) = \frac{1}{|R(c)|} \sum_{q \in R(c)} P_\theta(r_q = 1 \mid H, q, c)
$$

- **轻量集合版本 `referenceSetVersion`**（因 [QuizEditingService](../../lib/application/quiz-editing-service.ts#L100) 增删题更新 `slots` 但不改 `mapVersion`，单靠 `mapVersion` 无法感知参考集变化）：对 `courseId + mapVersion + 按 KC 分组的有序题目版本 ID 集合 + referencePolicyVersion` 取稳定 SHA-256 截断哈希，无需建表。
- **可比性约束**：本轮前后对比必须满足 **4 项一致**（相同模型版本、相同 `referenceSetVersion`、相同估计方法、相同历史筛选策略）。在查看练习小结时，基于当前参考题集重新计算 `H_start`（取自该答卷 `turn_index=0` 的 `history_cutoff`）与当前 `H_end`，并标注「按当前参考题集回算」；若前缀无法重建则显示「暂无可比估计」。
- **重叠披露**：统计并展示 `referenceCount` 与 `overlapCount`（其中多少道已被该学习者作答）。
- **无题 KC**：全库 43 个 KC 已有 42 个覆盖；对极少数无末测题的 KC，走中性难度探针并标注「初始估计」，或按排期直接显示「暂无参考题」，不与真实参考题混算。
- **数值语义**：`difficultyZ` 为训练集标准化标尺，不得直接换算为百分比；`pCorrect` 未经平台校准。

### 5.2 首版 `k=0` 动态排序规则

- 排除已发出、已作答与已撤回题目；多 KC 练习继续沿用原任务分配保证范围覆盖，KT 仅在剩余合格候选中排序，不额外引入掌握度权重或多目标优化。
- 优先选落在 `0.55～0.75` 区间内的候选，区间内按 `|pCorrect - 0.60|` 升序；无命中时取最接近 `0.60` 的可用题；平局按原稳定顺序。注：区间与 `0.60` 为工程初值，不宣称教学最优。

---

## 6. 异常处理、本轮固定降级与成本

**首版采用本轮固定降级**：智能练习某一轮选题超时、网络异常、或返回重复/缺失/越界 `versionId` 或非法概率（`NaN` / `<0` / `>1`）时，写入 `kt_decisions(degraded=true, degrade_reason=...)`，将 `Sheet.adaptiveDegraded = true`，**余下题目按原稳定顺序完成**。服务恢复后允许重新计算学习分析，新开练习恢复智能排序。

- 首题选题失败亦可正常进入作答；已锁定题不被迟到的成功响应替换。
- 服务离线仍记录真实判分与有效作答；缺失的末测答前预测**永不回填**。
- 数据库写入失败直接提示重试，**绝不**伪装成 KT 离线降级成功。
- 日志仅记录 `requestId`、版本、耗时与计数，不记录昵称、原始答卷或整段教材。5B / 5E 实测并记录本机首次加载、BGE 缓存未命中/命中及各接口延迟。

---

## 7. 分步实施、验收与答辩演示

| 阶段 | 建议时间 | 核心交付 | 完成标志 |
| --- | --- | --- | --- |
| **5A　对齐与准备** | 0.5～1 天 | 安装 `fastapi`/`uvicorn`；独立下载 `BAAI/bge-base-zh-v1.5` 至 `E:/hf_cache/bge-base-zh-v1.5` 并验证离线加载；固化 `model_manifest.json`（含 Fold 6 两个权重 SHA-256）；补充 1 份含独立答错记录的固定测试样例。 | 依赖就绪、BGE 离线加载成功、推理包清单与含错题样例就位。 |
| **5B　FastAPI 推理服务** | 1～1.5 天 | 在 `kt-research/service/` 实现 `/health`、`/kt/predict`、`/kt/mastery`、`/kt/recommend`；从 `config_snapshot.yaml` 实例化 `SemRaschKT`，复用 `BGEEncoder` 与内存缓存；完成 `forward` vs `forward_embeddings`、离线向量编码对照与因果测试。 | 同向量 FP32 容差 `<= 1e-5`；空历史、单题、长历史截断、同组屏蔽、占位标签不变、候选乱序对齐全通；记录本机加载与推理耗时。 |
| **5C　档案与学习分析** | 2～2.5 天 | 备份 `ai_teaching` 并在隔离库演练 `012_learner_knowledge_tracing.sql`；页头学习者切换与全链路隔离；`lib/kt/client.ts`、`LearningHistoryService`、`kt_decisions`；末测开卷 `H0` 预测；结果页与练习页「本课学习分析」（含 `referenceSetVersion` 与重叠披露）。 | 两档案互不串题串历史；匿名幂等不受影响；末测同组不互泄标签；KT 离线仍可完整答题交卷。 |
| **5D　动态排序与 A/B 对照** | 2～2.5 天 | 扩展 `Sheet` 4 字段与 `position_in_session`；实现两阶段幂等 `next`、本轮固定降级与练习小结前后回算；在设置页/练习中途/结果页增加默认收起的教师 A/B 同题对照面板（截止点锚定 `turn_index=0`）。 | 5～8 题均可正常做满；`fill()` 不误补题；已锁题不漂移；教师对比不写入作答或曝光。 |
| **5E　验收与答辩交付** | 1～1.5 天 | 运行 `kt-research` 完整 `unittest` 与平台 `pnpm verify` + 隔离库 `pnpm test:db` + `pnpm test:e2e`（补齐 12-17 改动后的 DB/E2E 回归）；完成 KT 在线与离线降级真实联调；整理耗时表、预生成演示备份与更新 `07-development-status.md`。 | 双路径验收通过，无旧功能回归，可直接用于 3 分钟答辩演示。 |

### 7.1 必测验收场景

| 场景 / 输入变化 | 预期观察 |
| --- | --- |
| 同冻结权重、同离线向量、同历史与目标题 | 原始 `forward` 与在线 `forward_embeddings` / 服务前向在 `1e-5` 内一致 |
| 改变目标位占位标签，或打乱独立候选顺序 | 按 `versionId` 对齐后，每题预测保持一致（复用 [test_causal_mask.py](../../../冷启动知识追踪研究/kt-research/tests/test_causal_mask.py) 思路） |
| 把同一末测另一道题从答对改为答错 | 开卷已保存的答前预测不变；交卷后新请求才可见变化 |
| 同一模型、同一批新题、不同历史（A vs B） | `difficultyZ` 相同，个人 `pCorrect` 允许不同；照实记录 |
| 仅生成候选、看解析、刷新页面、重复提交 | 不增加有效作答；历史不变时参考题估计不变 |
| 首次看提示答对，第二次独立答对 | **两次**均不新增独立 KT 证据 |
| 末测空白交卷解锁解析后重做 | 不误判为独立首答 |
| 智能模式已生成 6 题，仅下发第 1 题 | 前端 `fill()` 不继续调用生成模型；`position_in_session` 记录实际作答序号 |
| 两个 `next` 并发到达 | 只写入一条 `kt_decisions`，返回同一道已锁定题 |
| KT 超时降级后原响应迟到 | 已锁定下一题保持不变，本轮余下题按稳定顺序完成 |
| 教师撤回历史题同时新增其他作答（有效数不变） | `history_cutoff` 的 `attemptId[]` / `historyHash` 可检测到历史变化 |
| 先完成练习，再删除一题末测参考题（4→3） | `referenceSetVersion` 变化，不直接混比不同参考集预测；历史作答仍还原旧快照 |
| A 已答 1 题后重新打开教师 A/B 对照 | 使用 `turn_index=0` 历史截止点，避免当前批答案污染 |
| 切换档案、匿名访客重复 `start` | 互不串题串错题；匿名请求幂等正常 |
| KT 服务未启动、中断或恢复；或 DB 写入失败 | KT 异常触发降级且缺失预测永不回填；DB 失败提示重试，不伪装成 KT 降级 |

### 7.2 约三分钟答辩演示剧本

库内已有两份 6 题练习的实测生成与复核耗时分别为 `21.7s`（8 次调用 / `32,656` tokens）与 `81.9s`（12 次调用 / `38,682` tokens），现场调用 LLM 出题存在超时风险。演示主课选用《栈与队列：受限插入删除的两种线性结构》（真实 3 个 KC 及末测覆盖：`受限线性结构的插入删除端约束` 2 题、`操作序列推演与指针状态` 1 题、`典型应用场景与边界错误处理` 1 题），采用**预生成真实未作答候选题 + 现场实时 KT 推理**：

| 时间 | 演示内容 |
| --- | --- |
| **0～30 秒** | 打开《栈与队列》，展示课程讲解、互动页、3 个 KC 分层与末测 4 题，简述冻结算法研究结果 |
| **30～70 秒** | 切换「学习者 A（演示）」完成末测，展示真实判分、答前预测留痕与「本课学习分析」（含重叠与证据量说明） |
| **70～110 秒** | 打开提前生成、尚未作答的 6 道真实候选题，现场触发 KT 实时推理，展示基于刚完成末测历史的新题冷启动预测与难度估计 |
| **110～145 秒** | 提交第 1 题，展示历史更新与剩余 5 道候选实时重新排序并锁定下一题 |
| **145～180 秒** | 打开默认收起的教师 A/B 同题对照面板（锚定发卷前截止点），对比 A 与 B 在相同难度下的不同预测与推荐顺序 |

### 7.3 研究边界

- 明确区分**公开数据集五折三种子的冻结研究结果**与**平台部署的单份冻结权重（Fold 6, seed 42）**。
- 平台新建题不自动等同于研究实验中严格留出的新题或新知识点；空历史首题预测缺乏冻结主实验直接背书。
- 已见参考题的预测变化仅作工程解释，不用于证明未见题泛化或真实学习增益；后者需另行设计教学对照实验。
