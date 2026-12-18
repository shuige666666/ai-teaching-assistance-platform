# AI Teaching Assistance Platform（AI 辅助教学平台）

本项目是一个基于 Next.js 与 MySQL 的全栈 AI 辅助教学平台。平台参考 [OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) 的结构化课程设计思路，独立实现了从**课程创建与教材导入 → 大纲与知识点审核 → 教学幻灯片、互动实验与测验生成 → 课堂分段讲解与智能对话 → 课末测验与专项巩固练习 → 课件导出与用量统计**的完整教学闭环。

---

## 报告成果资料索引

| 成果类别 | 对应说明与仓库直达链接 |
| :--- | :--- |
| **1. 可运行的基础系统** | 支持 `AI_MODE=mock`（零密钥本地一键演示）与 `AI_MODE=remote`（DeepSeek 真实生成），详见下方[快速启动指南](#快速启动指南)及 [部署、恢复与验收手册](docs/08-deployment-and-acceptance.md) |
| **2. 源代码** | 核心全栈源码位于 [`app/`](app/)、[`components/`](components/)、[`lib/`](lib/)，分层导读与模块职责见 [项目结构简介](项目结构简介.md) |
| **3. 数据库结构** | MySQL 12 张业务表 ER 关系图、字段/外键说明与 Course v7 数据契约见 [数据库结构说明](docs/database-schema.md)；版本化 SQL 迁移脚本见 [`migrations/`](migrations/)（`001`～`011`） |
| **4. 接口与设计文档** | 5 个前端页面与 21 个后端 API 清单见 [接口参考文档](docs/api-reference.md)；系统范围、需求、架构、领域模型与生成管线设计见 [`docs/`](docs/) |
| **5. 测试材料** | 单元测试与 MySQL 集成测试见 [`tests/`](tests/)（41 个单测文件 283 条用例 + 29 条数据库集成用例），端到端回归见 [`e2e/`](e2e/)，模型质量评测脚本与报告见 [`eval/`](eval/) 与[测试与评测材料](#测试与评测材料) |

---

## 核心功能一览

1. **主题与教材驱动建课**：输入一个教学主题即可规划 4～8 页课程，并设有一些自定义设置；支持上传 PDF（可指定页码范围）、Markdown 与 TXT 教材原文，依据教材内容生成课程，并在首页通过文件夹对课程库进行分类管理。
2. **大纲审核与知识点编排**：生成课程大纲的同时自动梳理「知识点 → 细分考点」结构与课程末尾测验的分配；正式生成页面前，教师可在审核页修改每页标题与要点、调整知识点归属，并设置 3～5 题的课末测验题量。
3. **PPT 式教学幻灯片与分段讲解**：自动生成 16:9 横屏教学幻灯片，支持文本、流程图示、代码块、数据图表与表格；课堂支持逐页或分段播放讲解文本，播到哪一段便自动高亮画布中对应的重点内容，并可选开启浏览器语音朗读。
4. **交互式教学实验**：根据教学需要穿插概念关系探索、过程参数模拟、互动挑战或 Python/JavaScript 编程实验，在隔离环境中安全运行并支持一键重置；若偶发脚本异常，可随时重新生成该页实验。
5. **课堂「智能对话」双模式助手**：课堂右侧内置对话工作区，支持两种模式随时切换：
   - **答疑讲解模式（默认）**：围绕当前页内容答疑解惑，支持查阅上传的教材原文并渲染数学公式，只读不改课件，在测验页自动隐藏题目答案以防泄题；
   - **课程修订模式**：通过自然语言指令对课件内容、讲稿或页序进行局部微调与整页重生成，删页、改题等关键操作需二次确认后生效。
6. **课程末测与独立专项巩固练习**：自动出题环节内置语义去重与独立盲解复核以保障题目质量；课堂最后一页为综合测验（支持标记待查、自动保存、统一交卷与教师预览调题）；学完课程后还可进入独立巩固练习，按全课、指定知识点或薄弱考点生成 5～8 道新题，支持查看提示、逐题即时解析与跳转回看对应讲解页。
7. **课件资源包导出与用量统计**：课堂支持一键打包导出可编辑的 PowerPoint（`.pptx`）课件与可独立打开的互动实验网页（`.html`）；「用量统计」页面可查看生成次数、成功率、模型调用与 Token 消耗趋势（删除课程后仍保留历史运行统计）。

---

## 页面截图展示

> 以下截图采集自本地真实运行环境（演示课程：《从零到闭环：AI Agent 开发的最小可运行体系》）。

### 1. 首页课程库、文件夹筛选与创建入口

![首页课程库](docs/screenshots/01-home-library.png)

### 2. 课程制作页：大纲审核与知识点编排

![大纲审核与知识点编排](docs/screenshots/02-generation-knowledge-map.png)

### 3. 课堂工作台：PPT 幻灯片与分段讲解联动

![课堂幻灯片与分段讲解](docs/screenshots/03-classroom-slide.png)

### 4. 课堂工作台：「智能对话」双模式侧栏（答疑讲解 / 课程修订）

![智能对话双模式侧栏](docs/screenshots/04-classroom-agent.png)

### 5. 课堂工作台：交互式教学实验

![交互式实验场景](docs/screenshots/05-classroom-interactive.png)

### 6. 课堂末测答题卡与统一交卷

![课堂末测](docs/screenshots/06-classroom-final-quiz.png)

### 7. 独立专项巩固练习

![独立巩固练习](docs/screenshots/07-practice-workspace.png)

### 8. 生成运行指标与用量统计面板

![用量统计面板](docs/screenshots/08-usage-dashboard.png)

---

## 技术栈与代码组织

- **前端与全栈框架**：Next.js 16.3.2（App Router）、React 19.2.8、TypeScript 5、Tailwind CSS 4
- **数据校验与持久化**：Zod 4.4、MySQL 8.0+（`mysql2` 连接池 + 原生参数化 SQL 与版本化迁移，无 ORM）
- **可视化与文档解析**：ECharts 6（幻灯片图表与用量趋势）、KaTeX / `react-markdown`（公式渲染）、`pptxgenjs` + `jszip`（PPTX/ZIP 导出）、`unpdf`（PDF 教材解析）、`parse5` + `sanitize-html`（富文本与互动 HTML 安全校验）
- **测试与质量保障**：Vitest 4.1（单元测试与真实 MySQL 集成测试）、Playwright 1.62（Chromium E2E 回归）、ESLint 9

```text
ai-teaching-assistance-platform/
├─ app/                  5 个页面入口与 21 个后端 API Route Handler
├─ components/           React 页面组件、SlideCanvas/互动宿主、智能对话侧栏与练习工作区
├─ lib/                  领域模型（Course v7）、应用服务、Agent 引擎、生成管线、AI 适配与仓储层
├─ migrations/           MySQL 版本化迁移脚本（001～011，共 12 张业务表）
├─ tests/                41 个单元/契约测试文件与 MySQL 集成测试
├─ e2e/                  Playwright 生产构建浏览器端到端回归测试
├─ eval/                 质量评测脚本、冻结测试集与评测量表
├─ scripts/              迁移执行器、导出结构校验、视觉核对与烟雾测试脚本
├─ docs/                 核心设计基线、数据库结构、接口清单、验收手册与阶段评测报告
├─ 项目结构简介.md        面向代码阅读的模块与调用链导读
└─ DEVELOPMENT.md        面向开发者与 AI 代理的详细演进历史与里程碑记录
```

---

## 快速启动指南

### 环境要求

- Node.js `>= 20.9`
- pnpm `11.x`（参见 `package.json` 中 `packageManager` 字段）
- MySQL `8.0+`

### 启动步骤（推荐先使用 `AI_MODE=mock` 零密钥验证）

```powershell
# 1. 安装依赖
pnpm install

# 2. 复制环境变量模板并填写本机 MySQL 连接串
Copy-Item .env.example .env.local
# 编辑 .env.local：设置 DATABASE_URL=mysql://用户名:密码@127.0.0.1:3306/ai_teaching
# 演示阶段保持 AI_MODE=mock，无需配置远端 API Key

# 3. 创建空库（如尚未创建）并执行幂等数据库迁移（应用 001～011）
pnpm db:migrate

# 4. 启动开发服务（或使用 pnpm build && pnpm start 启动生产服务）
pnpm dev
```

启动后访问 [http://localhost:3000](http://localhost:3000)。若需切换真实大模型生成，在 `.env.local` 中设置：

```env
AI_MODE=remote
AI_PROVIDER=deepseek
DEEPSEEK_API_KEY=你的密钥
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-v4-flash
```

> 所有模型密钥与数据库凭据仅在服务端读取，绝不暴露至客户端。详细部署、备份恢复与故障排查见 [部署、恢复与验收手册](docs/08-deployment-and-acceptance.md)。

---

## 测试与评测材料

### 1. 自动化测试与质量门命令

```powershell
pnpm lint          # ESLint 静态检查
pnpm test          # Vitest 41 个测试文件（领域模型、生成管线、Agent、播放状态机等）
pnpm test:db       # 真实 MySQL 仓储、事务与迁移集成测试（读取 .env.local）
pnpm build         # 生产构建与 TypeScript 严格类型校验
pnpm test:e2e      # Playwright 浏览器 E2E（强制 AI_MODE=mock，首次需 pnpm exec playwright install chromium）
pnpm verify:full   # 串联执行以上全部检查
```

### 2. 真实模型评测与验收报告

- **Stage 4.6 知识点分层与 v7 课程库重建报告**：[docs/stage-plans/stage-4.6-evaluation.md](docs/stage-plans/stage-4.6-evaluation.md)（包含 2 门全链路冒烟、6 门冻结公开课 `v3.1 / v3.2.4 / v3.3` 受控对照、Stage 5 离线样本映射校验以及 9 门正式 v7 课程真实 DeepSeek 建课与盲审结果）
- **Stage 4.5 出题质量与盲解复核评测**：[docs/stage-plans/stage-4.5-deepseek-evaluation.md](docs/stage-plans/stage-4.5-deepseek-evaluation.md)、[docs/stage-plans/stage-4.5-content-quality.md](docs/stage-plans/stage-4.5-content-quality.md)
- **系统级验收矩阵与恢复演练**：[docs/08-deployment-and-acceptance.md](docs/08-deployment-and-acceptance.md)
- **评测脚本与说明**：[eval/README.md](eval/README.md)（注：体积较大的原始运行日志与 MHTML 快照目录 `eval/runs/` 由 `.gitignore` 忽略，统计摘要与分析结论均已归档在上述报告文档中；如需原始归档文件可另行提供。）

---

## 文档导航

| 文档 | 内容说明 |
| --- | --- |
| [项目结构简介](项目结构简介.md) | `app/`、`components/`、`lib/`、`migrations/` 源码模块与调用链导读 |
| [数据库结构说明](docs/database-schema.md) | MySQL 12 张业务表结构、ER 图、迁移 `001`～`011` 与 Course v7 JSON 契约 |
| [接口参考文档](docs/api-reference.md) | 5 个前端路由与 21 个后端 API Route Handler 的入参、响应与错误语义 |
| [01. 项目范围与版本边界](docs/01-scope.md) | 项目设计边界与开放/排除范围说明（v0.3/v0.4 基线 + 后续增量索引） |
| [02. 系统需求规格说明](docs/02-requirements.md) | 核心用例与功能/非功能需求说明 |
| [03. 系统架构设计](docs/03-architecture.md) | Next.js 单体分层、OpenMAIC 裁剪决策、时序与安全边界 |
| [04. 领域模型与数据契约](docs/04-domain-model.md) | `Course → SceneOutline → Scene → Action` 聚合演进说明 |
| [05. AI 生成管线设计](docs/05-generation-pipeline.md) | 分层 Prompt、不可信边界校验、修复与重试预算机制 |
| [06. 复刻实施路线图](docs/06-roadmap.md) | M1～M12 及后续阶段的实施划分与退出标准 |
| [07. 当前开发状态](docs/07-development-status.md) | 已进入正式调用链的能力快照与各里程碑详细验证记录 |
| [08. 部署、恢复与验收手册](docs/08-deployment-and-acceptance.md) | 生产启动、数据库备份恢复、故障排查与验收矩阵 |
| [开发状态与演进历史](DEVELOPMENT.md) | 原开发者视角的当前状态速览、版本里程碑流水与本地调试笔记 |

---

## 参考系统与许可说明

本项目参考了开源项目 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC)（MIT License）的领域抽象、只读幻灯片元素思路、互动沙箱协议与部分 Prompt 结构，并在毕业设计范围内结合独立设计的 MySQL 聚合持久化、知识图谱映射、盲解出题质控与双模式智能对话完成了系统重实现。遵循 MIT License 保留对上游参考的来源声明；本项目独立维护，不代表与 OpenMAIC 官方项目兼容或获得官方背书。
