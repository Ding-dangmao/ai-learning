# 架构说明

本文描述 `ai-learning` 当前的运行形态。接口细节见 [`API.md`](API.md)，部署步骤见 [`DEPLOYMENT.md`](DEPLOYMENT.md)。

## 1. 全景拓扑

```text
                         ┌──────────────────────────────┐
  浏览器 :3333 ─────────▶│ 前端 SPA（Vite build / nginx）│
                         └──────────────┬───────────────┘
                                        │ /study-api/*  /bg-api/*  /sandbox-api/*
                                        ▼
                         ┌──────────────────────────────┐
                         │ study-api BFF（FastAPI :3340）│
                         └───┬─────────┬──────────┬─────┘
             /pg/rest|functions│         │/bookgraph│直连
                              ▼         ▼          ▼
                    ┌──────────────┐ ┌─────────┐ ┌───────────────┐
                    │ PostgREST    │ │BookGraph│ │ PostgreSQL     │
                    │ :3000(内网)  │ │ :8088   │ │ topc_learn     │
                    └──────┬───────┘ └────┬────┘ └───────────────┘
                           │              │
                           ▼              ▼
                    PostgreSQL topc_learn  书目/知识包/统一鉴权
                    （同一实例，只读账号 study_rest）
```

端口与职责：

| 服务 | 端口 | 说明 |
|---|---|---|
| 前端 dev server / 静态站 | 3333 | `vite` dev 与 nginx 都用 3333（`strictPort`） |
| study-api（BFF） | 3340 | 唯一对外业务 API；`/health` 免鉴权 |
| PostgREST | 3000 | 仅 compose 内网暴露，供 BFF 的 `/pg/rest/*` 透传 |
| BookGraph | 8088 | 书目/知识包/图片 + `GET /api/auth/me` 统一鉴权 |
| code-sandbox | 5010 | 文章内代码运行，BFF 不代理，由前端/nginx 直连 |

浏览器**永远不直连数据库**，也不持有 DB 凭据。前端只认三个同源前缀：`/study-api`、`/bg-api`、`/sandbox-api`，本地开发由 `vite.config.ts` 反代，生产由 `deploy/nginx-study.conf` 反代。

## 2. 请求链路

### 2.1 鉴权

```text
前端  Authorization: Bearer <TOPC token>
  → nginx /vite 反代（原样透传该头）
  → study-api current_user()（app/auth.py）
  → GET {TOPC_AUTH_ME_URL}（默认 BookGraph /api/auth/me）
  ⇐ 200 {user_id, username, ...} → 注入 x-topc-user-id / x-topc-username
```

`GET /health` 与 `GET /egg/settings` 不要求登录；其余全部需要。校验服务不可用返回 503，token 无效返回 401。

### 2.2 三类转发

| 路径 | 目标 | 说明 |
|---|---|---|
| `/pg/rest/v1/*` | PostgREST | 原样透传方法与查询串，不包响应壳 |
| `/pg/functions/v1/<name>` | `edge_bridge.dispatch` | 名字即历史 Edge 函数名，BFF 内实现 |
| `/bookgraph/*` | BookGraph | 目前是书籍图片字节流（带 `X-Bridge-Key`） |

## 3. 模块职责

完整目录清单见 [`PROJECT_STRUCTURE.md`](PROJECT_STRUCTURE.md)，这里只记录职责分工与不该放东西的地方。

### 3.1 前端（`src/`）

| 目录 | 职责 |
|---|---|
| `pages/` | 路由页，一页一文件；布局类页面（`AuthPage`）不占路由 |
| `components/content/` | 正文渲染主战场：display-modes、blocks（可运行代码、页内小测、交互可视化）、selection-ask、assessment |
| `components/ui/` | **仅此目录**放 shadcn 原子组件 |
| `utils/learning/` | 生成链路：`generateLearningPlan`、`generateStepContent(WithRetry)`、书籍切章、事件上报、配额、视觉化闸门；纯逻辑不放 JSX |
| `utils/curriculum/` | 轨道 API 与类型 |
| `integrations/` | 三个后端客户端：`study-api`（业务）、`supabase`（PostgREST + 函数名常量）、`topc-auth`（登录态） |

### 3.2 BFF（`study-api/app/`）

| 文件 | 职责 |
|---|---|
| `main.py` | 应用装配、`/health`、日志级别 |
| `auth.py` | `current_user` 依赖、BookGraph 鉴权、用户上下文注入 |
| `proxy.py` | `/pg/*` 统一网关、BookGraph 图片代理 |
| `ai.py` | 原生 `/ai/*`（延伸主题等） |
| `profiles.py` | `/profiles/me`、`sync-identity`、`sync-stats` |
| `sessions.py` | 学习会话创建/更新 |
| `egg.py` | 每日彩蛋：设置、领取、资格 |
| `share.py` | 路径分享创建/读取/撤销 + 分享页图片代理 |
| `edge_bridge.py` | **生成总线**：31 个 `functions/v1/<name>` 的历史实现；教学编排（`_ensure_teaching_orchestration`）、大纲、多轮正文、配图预留、测验、事件、订阅、TTS |
| `bookgraph.py` | BookGraph 桥接：catalog/overview/knowledge-pack/retrieve、图片选择与 alt 清洗 |
| `teaching_contract.py` | 教学契约：目标、字数、结构约束的提示词与校验 |
| `llm.py` | 文本模型调用（OpenAI 兼容）、截断重试 |
| `mastery_bridge.py` | 掌握度/技能画像/评估的写回 |
| `db.py` | psycopg 连接与查询辅助 |

### 3.3 其它

- `services/code-sandbox/`：独立的执行沙箱（`/api/run`），只允许白名单语言与超时，不接入鉴权体系。
- `archive/edge-functions/`：历史 Deno 实现，仅作参考，不再部署。
- `supabase/migrations/`：表结构来源，生产通过 SQL 补丁/迁移执行。

## 4. 生成链路（要点）

**路径（plan）**：前端 `POST /pg/functions/v1/generate-learning-journey`
→ BFF `_gen_plan`：读用户偏好与订阅配额 → `teaching_contract` 组装契约 → `llm.chat_json`
→ 若来自书籍/轨道：`_book_reserve_for_plan` 拉知识包、写入教学编排
→ 返回步骤列表，前端落库（`learning_paths` / `learning_steps`）。

**正文（step）**：`generate-learning-content`
→ 先 `_ensure_teaching_orchestration`（按 path 加锁、复用已有编排，失败标记会短时短路重试）
→ 分轮写作（`_gen_step_article_turns`），图位在写作前预留（`_reserve_path_figures`），避免同一张图跨步重复
→ 输出 Markdown + 配图引用 + 可运行代码块标记，前端渲染。

**课后测**：`trigger-tutorial-assessment`（生成/物化题目）→ `submit-assessment`（判分、落库）→ `mastery_bridge` 更新掌握度。

**书籍**：`sync-book-catalog` 写 `book_learning_catalog`；选书后按 TOC 顶层章节切 3～6 个模块（`splitBookIntoModules.ts`），每模块对应一条占位 `learning_paths`；见 [`BOOK_LEARNING.md`](BOOK_LEARNING.md)。

## 5. 数据

- 表结构以 `supabase/migrations/*.sql` 为准（`topc_learn` 库），按时间前缀顺序执行；`deploy/sql/` 放一次性补丁。
- 行级过滤依赖 BFF 注入的 `x-topc-user-id`（PostgREST 侧策略见迁移文件），前端不构造用户 id。
- 主要表族：
  - 学习内容：`learning_paths`、`learning_steps`、`mental_model_images`、`learning_sessions`
  - 书籍 / 轨道：`book_learning_catalog`、`book_learning_plans`、`book_learning_modules`、`curriculum_tracks`、`curriculum_nodes`、`curriculum_prereqs`、`curriculum_enrollments`
  - 评测与画像：`tutorial_assessments`、`assessment_*`、`user_knowledge_mastery`、`user_skill_profiles`、`user_learning_profiles`、`user_activity_trajectory`
  - 事件与行为：`learning_events`、`behavior_logs`、`progress_tracking`、`prompt_logs`、`work_outputs`
  - 配额与分享：`user_daily_article_quota`、`user_monthly_selection_quota`、`subscription_plans`、`user_subscriptions`、`tutorial_shares`、`article_shares`

## 6. 配置

三份环境文件，职责不重叠：

| 文件 | 读取方 | 内容 |
|---|---|---|
| `.env` | Vite（`VITE_*`）+ compose 插值 | 前端 API 前缀、代理目标、DB 连接串 |
| `.env.local` | study-api 容器 `env_file` / 本地 uvicorn | DB、BookGraph、OpenAI 兼容网关 |
| 仓库外 secrets | 部署机 | 真实密码、`OPENAI_API_KEY`、`BOOKGRAPH_BRIDGE_KEY` |

`.env` 与 `.env.local` 都被 `.gitignore` 忽略，仓库只留 `.env.example` 与 `.env.local.example` 两份模板。

## 7. 关键设计决策

1. **前端不直连数据面**：所有读写经 BFF，便于注入用户身份、统一错误与配额。
2. **Edge 函数内嵌到 BFF**：保持前端 `functions.invoke` 风格不变，降掉 Supabase Edge 运行时依赖；函数名即路由名。
3. **教学编排先落库再写作**：`_save_teaching_orchestration` 使正文生成可复用、可中断重试，避免每次重算契约。
4. **图位先预留**：写作前确定图 cluster 与使用上限，防止跨步骤重复配图。
5. **学习事件统一入口**：`ingest-learning-event` 幂等去重（`UNIQUE(user_id, event_id)`），画像只读事件表，原始业务表继续保存明细。
