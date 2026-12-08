# TOPC 全链路辅助学习

> 输入一个主题 → 生成多步骤、项目式的学习路径；课时正文、配图、音频、测验、书籍对齐内容按需生成。

运行形态、接口与部署方式以本 README 与 [`docs/`](docs/README.md) 为准。

---

## 当前架构（重要）

浏览器**只与 BFF 通信**，不直连数据库：

```text
浏览器 (React + Vite)
   │  Authorization: Bearer <TOPC token>
   ▼
study-api（FastAPI BFF，:3340）
   ├── /ai/*                      原生 AI 辅助接口
   ├── /profiles|sessions|egg|share  原生业务接口（直连 PostgreSQL）
   ├── /pg/rest/v1/*              → PostgREST（topc_learn 库）
   ├── /pg/functions/v1/*         生成类「Edge 函数」（BFF 本地实现）
   └── /bookgraph/*               BookGraph 图片 / 知识代理（X-Bridge-Key）

数据面：PostgREST（:3000，仅内网暴露） → PostgreSQL（topc_learn）
外部依赖：BookGraph（:8088，书目/知识包/统一账号）、代码沙箱（:5010）
```

- 鉴权：BFF 把 token 转发到 BookGraph `GET /api/auth/me` 校验（`TOPC_AUTH_ME_URL`）。
- **Supabase Edge Functions 已下线**，生成逻辑由 `study-api/app/edge_bridge.py` 承接；原 Edge 实现在 `archive/edge-functions/` 存档，`supabase/migrations/` 为建表来源。
- 前端开发环境下 `/bg-api`、`/sandbox-api` 由 Vite 反代；生产由 nginx 反代（见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)）。

详细的请求链路、模块划分与端口见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)，完整目录清单见 [`docs/PROJECT_STRUCTURE.md`](docs/PROJECT_STRUCTURE.md)。

---

## 功能

| 能力 | 入口 | 说明 |
|---|---|---|
| 学习路径生成 | `/plan` | 主题 → 有序步骤、时长、前置知识；支持大纲确认与改稿 |
| 课时正文生成 | `/content/:pathId/step/:index` | 打开即生成，带配图、代码块、页内小测 |
| 学习助手 | 内容页侧栏 | 基于当前步骤上下文的流式对话 |
| 划词提问 | 内容页选中文本 | 配额受限的选区追问 |
| 深度学习 / 延伸主题 | 内容页 | 深挖卡片、相关主题推荐 |
| 课后测 | `/content/:pathId/assessment` | 生成题目 → 提交 → 评估，结果落库 |
| 书籍学习 | `/book-learning` | 从 BookGraph 同步书目，按 TOC 切模块，按知识包生成 |
| 学习规划（课程包） | `/curriculum`、`/curriculum/:trackId` | 管理员编排节点 + 前置，按 pedagogy 形态生成 |
| 能力图谱 | `/capability` | 掌握度、技能差距 |
| 音频 / 演示 | `/content` 内切换 | TTS 朗读、「音频」模式、演示模式 |
| 社区 | `/community` | 每日公开学习路径流 |
| 分享 | `/s/:token` | 整条路径只读分享（含图片代理） |
| 订阅 | `/pricing` | 每日文章/追问配额分档 |

---

## 技术栈

| 层 | 选型 |
|---|---|
| 前端 | Vite 5 + React 18 + TypeScript 5 |
| 样式/组件 | Tailwind CSS 3 + shadcn/ui（Radix）+ Framer Motion |
| 状态/数据 | Zustand + TanStack Query |
| 路由/表单 | React Router v6 + React Hook Form + Zod |
| BFF | FastAPI（Python 3.12）+ httpx + psycopg |
| 数据面 | PostgREST v12 + PostgreSQL（Supabase 兼容表结构） |
| 文本 AI | OpenAI 兼容接口（`OPENAI_BASE_URL` 可指向任意兼容网关） |
| 图像 / 语音 | 复用 OpenAI / 兼容网关能力 |
| 外部服务 | BookGraph（书目、知识包、统一鉴权）、code-sandbox（文章内代码运行） |

---

## 目录

```text
src/                     前端：路由页、组件、hooks、utils
study-api/               BFF：FastAPI 应用（auth / proxy / edge_bridge / bookgraph / llm …）
services/code-sandbox/   文章内代码运行沙箱（FastAPI，:5010）
supabase/migrations/     数据库迁移（建表来源，按序执行）
curriculum/packs/        学习规划内容包（JSON，脚本导入）
scripts/
  curriculum/            课程包校验/导入/发布
  media/                 视频素材压缩
  maintenance/           一次性维护脚本（社区话题、心智模型、包体分析）
deploy/                  nginx 配置、SQL 补丁
archive/edge-functions/  已下线的 Supabase Edge 实现（仅存档，不部署）
docs/                    架构 / 接口 / 开发 / 部署 / 专题文档
```

完整结构（含 `src/` 与 `study-api/` 的内部划分）见 [`docs/PROJECT_STRUCTURE.md`](docs/PROJECT_STRUCTURE.md)。

---

## 快速开始（本地）

### 1. 依赖

- Node.js 18+（推荐 20）、npm
- Python 3.12（仅本地直跑 BFF 时需要；用 Docker 可跳过）
- 可访问的 PostgreSQL（库名 `topc_learn`）、BookGraph（:8088）

### 2. 前端

```bash
npm install
cp .env.example .env                    # 前端 + compose 插值
cp .env.local.example .env.local        # BFF 运行时（OpenAI / BookGraph / DB）
npm run dev                             # http://localhost:3333
```

Vite 开发代理（`vite.config.ts`）：

| 前缀 | 目标 | 用途 |
|---|---|---|
| `/bg-api` | `BOOKGRAPH_PROXY_TARGET`（默认 `http://127.0.0.1:8088`） | BookGraph |
| `/sandbox-api` | `SANDBOX_PROXY_TARGET`（默认 `http://127.0.0.1:5010`） | 代码沙箱（转发到 `/api`） |

### 3. BFF

```bash
cd study-api
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 3340 --env-file ../.env.local
curl http://127.0.0.1:3340/health   # {"status":"ok"}
```

必需环境变量（放仓库根目录的 `.env.local`，模板见 `.env.local.example`）：

| 变量 | 说明 |
|---|---|
| `STUDY_DATABASE_URL` | 业务库直连（profiles / sessions / egg 等） |
| `STUDY_LEGACY_DATABASE_URL` | 兼容旧表的直连库 |
| `PGRST_URL` | PostgREST 地址，默认 `http://study-rest:3000` |
| `TOPC_AUTH_ME_URL` | 鉴权校验地址，默认 BookGraph `/api/auth/me` |
| `BOOKGRAPH_BASE_URL` / `BOOKGRAPH_BRIDGE_KEY` | BookGraph 地址与桥接密钥（须与 `BRIDGE_API_KEY` 一致） |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` | 文本生成与改写 |
| `OPENAI_MODEL_OUTLINE` / `OPENAI_MODEL_REASON` | 大纲 / 推理专用模型（可选） |

### 4. 一键起（前端 + BFF + PostgREST）

先把 `PGRST_DB_URI`、`STUDY_DATABASE_URL`、`STUDY_LEGACY_DATABASE_URL` 写进 `.env`，然后：

```bash
npm run build                       # 产出 dist/
npm run serve:prod                  # docker compose -f docker-compose.study.yml up -d
curl http://127.0.0.1:3333/         # 前端
curl http://127.0.0.1:3340/health   # BFF
```

详见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)。

---

## 常用脚本

| 命令 | 作用 |
|---|---|
| `npm run dev` / `npm run build` / `npm run preview` | 开发 / 构建 / 预览 |
| `npm run lint` | ESLint |
| `npm run serve:prod` / `npm run serve:prod:down` | compose 起停全栈 |
| `npm run curriculum:validate -- <pack.json>` | 校验课程内容包 |
| `npm run curriculum:import -- <pack.json>` | 导入为 draft 轨道 |
| `npm run curriculum:publish -- <slug>` | 上线轨道 |
| `npm run curriculum:archive -- <slug>` | 归档（隐藏） |
| `npm run curriculum:sync-redis-overview` | 同步 Redis 轨道概览 |
| `npm run optimize:videos` | 压缩素材视频 |

课程包上线流程见 [`docs/CURRICULUM_PUBLISH.md`](docs/CURRICULUM_PUBLISH.md)。

---

## 文档

入口：[`docs/README.md`](docs/README.md)

| 文档 | 内容 |
|---|---|
| [`docs/PROJECT_STRUCTURE.md`](docs/PROJECT_STRUCTURE.md) | 目录清单：顶层划分、页面/组件分组、BFF 模块、脚本与归档 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 服务拓扑、端口、请求链路、数据表来源 |
| [`docs/API.md`](docs/API.md) | BFF 完整接口：鉴权、响应包、原生接口、`/pg/*` 透传、BookGraph 集成 |
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) | 本地开发、环境变量、代码约定、排查清单 |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Docker 部署、nginx、迁移、验证与回滚 |
| [`docs/BOOK_LEARNING.md`](docs/BOOK_LEARNING.md) | 书籍学习：书目同步、切章、知识包注入 |
| [`docs/CURRICULUM_PUBLISH.md`](docs/CURRICULUM_PUBLISH.md) | 学习规划内容包与上线流程 |
| [`docs/BORROW_HIGH_PRIORITY_V1.md`](docs/BORROW_HIGH_PRIORITY_V1.md) | 交互可视化 / 划词小导师 / 步内小测的设计约束 |
| [`docs/LEARNING_EVENT_SCHEMA_V1.md`](docs/LEARNING_EVENT_SCHEMA_V1.md) | 统一学习事件 schema 与幂等规则 |

---

## 与 AI 工具协作

- **`CLAUDE.md`** —— 项目约定、架构决策与常见模式（Claude Code / Cursor 等自动读取）。
- **`AGENTS.md`** —— 按领域划分的 agent 边界与协作顺序。
- 提交前请跑 `npx tsc --noEmit` 与 `npm run build`。

---

## 贡献

1. 新建分支：`git checkout -b feature/xxx`
2. 修改后用 `npx tsc --noEmit`、`npm run lint`、`npm run build` 自检
3. 涉及接口变更时同步更新 `docs/API.md`
4. 提 PR，说明动机、影响面与验证方式

---

## 许可

[MIT](LICENSE) © 2026 ai-learning

---

## 致谢

**界面**：本项目的 UI 界面基于 [LearnFlow](https://github.com/Enterprise-DNA-OS/ai-learning-path-generator)（[Enterprise DNA](https://www.enterprisedna.co)，MIT 许可）的开源前端改造而来 —— 页面结构、组件组织、视觉风格与大量交互细节沿用其设计，本仓库在此基础上重构了后端形态、生成链路与内容层。谨向原作者致谢。

其它依赖：

- UI 组件：shadcn/ui、Radix UI
- 图标 / 动画 / 图表：Lucide、Framer Motion、Recharts
- 书籍解析与知识图谱：BookGraph（MinerU / Docling-Graph / PostgreSQL）
