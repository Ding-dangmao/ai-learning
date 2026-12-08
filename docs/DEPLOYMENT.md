# 部署指南

适用于单机 Docker 部署（`docker-compose.study.yml` + `deploy/nginx-study.conf`）。架构见 [`ARCHITECTURE.md`](ARCHITECTURE.md)。

## 1. 组成

| 容器 | 镜像/构建 | 端口 | 说明 |
|---|---|---|---|
| `topc-study-web` | `nginx:1.27-alpine` | `3333:3333` | 托管 `dist/`，反代三个前缀 |
| `topc-study-api` | `./study-api`（FastAPI） | `3340:3340` | BFF |
| `topc-study-rest` | `postgrest/postgrest:v12.2.8` | 仅 `expose 3000` | 数据面，不对外 |

**不在 compose 内**、需自行保证可达的外部依赖：

- PostgreSQL（库 `topc_learn`，角色 `study_rest` 只读 + 业务账号读写）
- BookGraph（宿主 `:8088`，统一鉴权 `/api/auth/me`、书目/知识包 `/api/bridge/*`）
- code-sandbox（宿主 `:5010`，可选）
- LLM 兼容网关（`OPENAI_BASE_URL`）

容器通过 `host.docker.internal:host-gateway` 访问宿主机服务。

## 2. 首次部署

### 2.1 准备 `.env`

```bash
cp .env.example .env
```

必填三项（compose 只做插值，不提供默认值，缺了会直接报错退出）：

```bash
PGRST_DB_URI=postgresql://study_rest:<pwd>@host.docker.internal:5432/topc_learn
STUDY_DATABASE_URL=postgresql://<db_user>:<pwd>@host.docker.internal:5432/topc_learn
STUDY_LEGACY_DATABASE_URL=postgresql://<db_user>:<pwd>@host.docker.internal:5432/topc_learn
```

### 2.2 准备 `.env.local`（BFF）

```bash
cp .env.local.example .env.local
```

被 compose 以 `env_file` 注入，变量清单见 [`DEVELOPMENT.md`](DEVELOPMENT.md) 第 3.2 节。最低要求（容器内地址由 compose 覆盖为 `host.docker.internal` / `study-rest`）：

```bash
STUDY_DATABASE_URL=...
STUDY_LEGACY_DATABASE_URL=...
PGRST_URL=http://study-rest:3000
TOPC_AUTH_ME_URL=http://host.docker.internal:8088/api/auth/me
BOOKGRAPH_BASE_URL=http://host.docker.internal:8088
BOOKGRAPH_BRIDGE_KEY=<与 BookGraph BRIDGE_API_KEY 一致>
OPENAI_API_KEY=...
OPENAI_BASE_URL=...
OPENAI_MODEL=...
```

> 容器内不要写 `127.0.0.1` 指向宿主机服务。

### 2.3 建表

按时间顺序执行 `supabase/migrations/*.sql`（`topc_learn` 库）。历史 Supabase Edge 函数不参与部署，但迁移仍用于建表。一次性修补放 `deploy/sql/`，例如：

```bash
psql "$STUDY_DATABASE_URL" -f deploy/sql/20261127_restore_profile_fks.sql
```

### 2.4 构建并启动

```bash
npm ci
npm run build          # 产出 dist/
npm run serve:prod     # docker compose -f docker-compose.study.yml up -d --force-recreate
```

`dist/` 是只读挂载进 nginx 的，**重新构建后必须重建 web 容器**（`--force-recreate` 已包含）。

### 2.5 验证

```bash
curl -fsS http://127.0.0.1:3333/                     # 首页 HTML
curl -fsS http://127.0.0.1:3333/study-api/health     # nginx → BFF
curl -fsS http://127.0.0.1:3340/health               # 直连 BFF
curl -fsS http://127.0.0.1:3333/bg-api/api/health    # BookGraph（若提供 health）
docker compose -f docker-compose.study.yml ps
```

浏览器侧再确认一次：登录 → 生成路径 → 打开课时（这条链路覆盖鉴权、`/pg/*`、生成总线）。

## 3. nginx 路由约定

| location | 转发 | 备注 |
|---|---|---|
| `/study-api/` | `study-api:3340/`（去掉前缀） | 读写超时 600s，生成链路需要 |
| `/bg-api/` | `host.docker.internal:8088/`（去前缀） | 透传 `Authorization` |
| `/sandbox-api/` | `host.docker.internal:5010`，重写为 `/api/*` | 超时 15s |
| `/assets/` | 静态 | 一年 immutable |
| `/images/` | 静态 | 7 天 |
| `/` | SPA 回退 `index.html` | 禁止缓存 HTML |

`resolver 127.0.0.11` 依赖 Docker 内嵌 DNS；改用其他网络时同步调整。

## 4. 更新与回滚

**更新**：

```bash
git pull
npm ci && npm run build
npm run serve:prod
```

只改 `study-api/` 时也必须 `--force-recreate`（镜像需重建）。

**回滚**：保留上一版 `dist/` 与 git tag。

```bash
git checkout <上一个可用 tag>
npm ci && npm run build
npm run serve:prod
```

数据库迁移不回滚，回滚前确认新迁移是向后兼容的（只加列/加表）。

## 5. 上线检查清单

- [ ] `.env` 三项连接串指向真实库，密码未入库
- [ ] `.env.local` 的 `PGRST_URL` 用服务名、BookGraph 用 `host.docker.internal`
- [ ] `BOOKGRAPH_BRIDGE_KEY` 与 BookGraph 侧一致
- [ ] 迁移已按序执行，`study_rest` 角色能读所需表
- [ ] `npm run build` 无报错
- [ ] `curl 3333/study-api/health` 返回 `{"status":"ok"}`
- [ ] 登录 → 生成路径 → 打开课时 → 课后测 全链路走通
- [ ] 代码沙箱若启用：`/sandbox-api/api/health` 可达
- [ ] 磁盘保留上一版 `dist/` 以便回滚
