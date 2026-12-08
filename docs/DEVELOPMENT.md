# 开发指南

面向本地开发与联调。部署见 [`DEPLOYMENT.md`](DEPLOYMENT.md)，接口见 [`API.md`](API.md)。

## 1. 环境准备

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | ≥ 18（推荐 20） | 前端构建与脚本 |
| Python | 3.12 | 仅本地直跑 BFF 时需要 |
| PostgreSQL | 14+ | 库名 `topc_learn`，需与 PostgREST 同源 |
| BookGraph | — | 默认 `http://127.0.0.1:8088`，提供书目/知识包/鉴权 |
| code-sandbox | — | 可选，默认 `http://127.0.0.1:5010` |

没有现成的 BookGraph 时，首页、登录后的路径生成都会失败（鉴权也走它）。至少需要 `/api/auth/me` 可用。

## 2. 三种启动方式

### A. 前端热更新 + 本机 BFF（日常开发）

```bash
npm install
cp .env.example .env                 # 前端 + compose 插值
cp .env.local.example .env.local     # BFF 运行时
npm run dev                   # :3333

# 另开一个终端
cd study-api
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
# 按第 3.2 节填好仓库根目录的 .env.local
uvicorn app.main:app --reload --host 0.0.0.0 --port 3340 --env-file ../.env.local
```

Vite 不代理 `/study-api`（前端代码直接请求相对路径），本地需要让浏览器能到达 3340。两种做法：

1. 把 `/study-api` 加进 `vite.config.ts` 的 `proxy`（临时改动，不要提交）；或
2. 用 `docker compose -f docker-compose.study.yml up -d study-api study-rest`，让 nginx 侧统一转发。

### B. 全栈 compose（最接近生产）

```bash
npm run build
npm run serve:prod
curl http://127.0.0.1:3333/ && curl http://127.0.0.1:3340/health
```

### C. 只改样式/静态页

`npm run dev` 足够，页面骨架不依赖 BFF；涉及鉴权的页面会停在登录态检查。

## 3. 环境变量

### 3.1 前端与 compose（`.env`）

| 变量 | 默认 | 说明 |
|---|---|---|
| `VITE_SUPABASE_ANON_KEY` | — | PostgREST 兼容入口的 anon key |
| `BOOKGRAPH_PROXY_TARGET` | `http://127.0.0.1:8088` | `/bg-api` 反代目标 |
| `VITE_BOOKGRAPH_API_BASE` | `/bg-api` | 前端拼接 BookGraph 请求用 |
| `SANDBOX_PROXY_TARGET` | `http://127.0.0.1:5010` | `/sandbox-api` 反代目标 |
| `PGRST_DB_URI` | — | **compose 必填**，PostgREST 连接串 |
| `STUDY_DATABASE_URL` | — | **compose 必填**，BFF 业务库 |
| `STUDY_LEGACY_DATABASE_URL` | — | **compose 必填**，旧表兼容 |

功能开关（`VITE_ENABLE_*`）在 `.env.example` 有注释，关闭后对应 UI 入口隐藏或退化：

| 变量 | 影响 |
|---|---|
| `VITE_ENABLE_VISUAL_EXPLAINER` | 交互可视化（walkthrough/explorer）是否可用 |
| `VITE_ENABLE_INLINE_QUIZ` | 步内小测 |
| `VITE_LITTLE_TUTOR_CHIPS` | 划词小导师快捷问句 |
| `VITE_ENABLE_CODE_SANDBOX` | 代码块「运行」按钮 |

### 3.2 BFF（`.env.local`，模板 `.env.local.example`）

| 变量 | 必填 | 说明 |
|---|---|---|
| `STUDY_DATABASE_URL` | 是 | 主业务库 |
| `STUDY_LEGACY_DATABASE_URL` | 是 | 旧表兼容库 |
| `PGRST_URL` | 是 | 默认 `http://study-rest:3000`；本机直跑填 `http://127.0.0.1:3000` |
| `TOPC_AUTH_ME_URL` | 建议 | 默认 BookGraph `/api/auth/me` |
| `BOOKGRAPH_BASE_URL` | 书籍功能必填 | BookGraph 根地址 |
| `BOOKGRAPH_BRIDGE_KEY` | 书籍功能必填 | 须与 BookGraph `BRIDGE_API_KEY` 一致 |
| `OPENAI_API_KEY` | 生成功能必填 | 兼容网关的 key |
| `OPENAI_BASE_URL` | 否 | 默认官方；自建网关填根路径（含 `/v1`） |
| `OPENAI_MODEL` / `OPENAI_MODEL_OUTLINE` / `OPENAI_MODEL_REASON` | 否 | 默认模型、大纲模型、推理模型 |

compose 会用 `.env` 里的同名变量覆盖容器内的 `STUDY_DATABASE_URL` / `STUDY_LEGACY_DATABASE_URL`，
并把 `PGRST_URL`、`TOPC_AUTH_ME_URL`、`BOOKGRAPH_BASE_URL` 默认指向容器可达地址；
`.env.local` 里的值主要服务本机 `uvicorn`。

两份模板：`.env.example`（前端 + compose 插值）、`.env.local.example`（BFF 运行时）。
**任何 real secret 都不要提交**。

## 4. 代码约定

- 导入一律用 `@/`（映射到 `src/`）。
- 新增页面在 `src/pages/` + `src/App.tsx` 注册路由；需要登录的页面在组件内用鉴权守卫，不要改全局路由层级。
- 新生成能力：先加 `study-api/app/edge_bridge.py` 的 handler，再注册进 `HANDLERS`，前端继续走 `functions/v1/<name>`，**不要**给 BFF 加前端专用的 REST 别名。
- 新增前端请求函数放在 `src/utils/` 对应领域目录，错误提示统一走 toast，不吞异常。
- 涉及数据库的改动：新增迁移文件到 `supabase/migrations/`（前缀日期递增），不要改历史迁移。
- 文案与注释：中文为主，标识符英文。

更细的分层与 agent 边界见仓库根目录 `CLAUDE.md` 与 `AGENTS.md`。

## 5. 自检

```bash
npx tsc --noEmit      # 类型
npm run lint          # ESLint
npm run build         # 生产构建
```

脚本类改动（如课程包）至少跑一次 `npm run curriculum:validate -- <pack.json>`。

## 6. 常见问题

| 现象 | 排查 |
|---|---|
| 页面一直卡在登录态 | BookGraph `/api/auth/me` 是否可达；`TOPC_AUTH_ME_URL` 是否指对 |
| 接口 401 `会话无效或已过期` | token 过期；清站点存储后重登 |
| 接口 503 `鉴权服务不可用` | BFF 到 BookGraph 网络不通（容器内用 `host.docker.internal`） |
| `/pg/*` 502 | `PGRST_URL` 指向错误或 PostgREST 未起；容器内不能用 `127.0.0.1` |
| 生成很慢 / 超时 | nginx 读超时是 600s（`deploy/nginx-study.conf`）；LLM 多轮写作本身需要时间 |
| 书籍功能报 bridge 错误 | `BOOKGRAPH_BASE_URL` + `BOOKGRAPH_BRIDGE_KEY` 与 BookGraph 配置不一致 |
| 代码块无法运行 | `services/code-sandbox` 未启动，或 `VITE_ENABLE_CODE_SANDBOX=false` |
| 端口被占 | Vite `strictPort`，先停掉占用 3333 的进程；BFF 固定 3340 |
| 构建后页面空白 | 先看浏览器控制台；修改过 `build.manualChunks` 需回退，当前刻意不拆 vendor |
