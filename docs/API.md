# TOPC 全链路辅助学习 接口文档

本项目由**前端（Vite + React）**、**BFF（study-api，FastAPI）**、**数据面（PostgREST）** 三部分组成。
浏览器**只与 BFF 通信**，BFF 负责鉴权、聚合 BookGraph、调度生成逻辑。

> 文档入口：[`README.md`](README.md) ｜ 拓扑与模块：[`ARCHITECTURE.md`](ARCHITECTURE.md) ｜ 本地联调：[`DEVELOPMENT.md`](DEVELOPMENT.md)

- **BFF 地址**：`http://<host>:3340`
- **在线文档**：`GET /docs`、`GET /openapi.json`（仅覆盖 BFF 原生接口）
- **内容类型**：除图片流外均为 `application/json`

---

## 1. 架构与请求路径

```text
浏览器 (React)
   │  Bearer <TOPC token>
   ▼
study-api (BFF, :3340)
   ├── POST /ai/*              → 原生 AI 辅助
   ├── /profiles|sessions|egg|share → 原生业务接口（直连 PostgreSQL）
   ├── /pg/rest/v1/*           → PostgREST 透传（topc_learn 数据库）
   ├── /pg/functions/v1/<name> → 生成类 Edge 函数（本地实现，非真 Supabase）
   └── /bookgraph/*            → BookGraph 图片/知识代理（带 X-Bridge-Key）
```

**前端不直连数据库**：所有读写都经过 BFF，BFF 在转发时注入
`x-topc-user-id` / `x-topc-username` 供行级过滤。

---

## 2. 约定

### 2.1 统一响应包

BFF 原生接口返回：

```json
{ "code": 0, "message": "ok", "data": {} }
```

`/pg/*` 透传接口**不包一层**，原样返回上游的 JSON 数组/对象与状态码（PostgREST 语义）。

### 2.2 鉴权

除 `GET /egg/settings`、`GET /health` 外，**所有接口都要求**：

```http
Authorization: Bearer <TOPC token>
```

BFF 会把 token 转发到 BookGraph 的 `GET /api/auth/me` 校验：

- 校验失败 → `401 {"detail":"会话无效或已过期"}`
- 鉴权服务不可用 → `503 {"detail":"鉴权服务不可用: ..."}`

### 2.3 错误格式

| 场景 | 状态码 | 响应 |
|---|---|---|
| 缺少/非法 token | 401 | `{"detail":"缺少 Authorization"}` |
| 参数校验失败 | 422 | FastAPI 标准错误体 |
| 业务拒绝 | 400 | `{"detail":"..."}` |
| 上游异常 | 502 | `{"detail":"upstream error: ..."}` |

---

## 3. BFF 原生接口

### 3.1 AI 辅助

#### `POST /ai/related-topics`

基于给定内容推荐 4 个延伸主题（用于「深入学习」入口）。

请求：

```json
{
  "content": "当前内容正文（最多取 6000 字）",
  "topic": "当前主题",
  "title": "内容标题（可选）",
  "language": "zh",
  "languageName": "Chinese"
}
```

响应 `data`：

```json
{
  "topics": [
    { "id": "t1", "title": "主题标题", "description": "为什么相关", "similarity": 0.92 }
  ]
}
```

### 3.2 用户档案

#### `GET /profiles/me`

返回当前用户的完整画像（`user_profiles`），并确保 `profiles` 社区行存在。
`data` 为字段字典，键见下方白名单。

#### `PATCH /profiles/me`

请求：

```json
{ "updates": { "display_name": "新名字", "preferred_pace": "moderate" } }
```

`updates` 中**只接受白名单字段**（不合法字段会被静默丢弃；全部非法则 `400 无有效字段`）：

```text
avatar_url, bio, business_context, content_complexity, current_tools,
daily_learning_time_minutes, default_code_language, default_content_complexity,
default_content_length, default_content_style, default_learning_approach,
default_preferred_examples, display_name, experience_level, function,
goals_long_term, goals_short_term, immediate_challenge, industry,
last_learning_date, learning_goals, learning_streak_days, learning_style,
longest_streak_days, notification_preferences, onboarding_completed,
onboarding_completed_at, preferred_formats, preferred_learning_times,
preferred_pace, role, skill_ai_reasoning, skill_apps, skill_automation,
skill_data, time_horizon, timezone, total_learning_time_minutes,
total_paths_completed, total_steps_completed, content_style_setup_version,
product_guide_version, background, skill_self_assessment, target_level
```

#### `POST /profiles/sync-identity`

```json
{ "display_name": "展示名" }
```

同步 `profiles.username` 与用户表展示名，保证社区页不出现空白作者。

#### `POST /profiles/me/sync-stats`

重算并回写学习统计（时长、连续天数、完成路径/步骤数）。

### 3.3 学习会话

#### `POST /sessions`

记录一次学习会话开始。

```json
{
  "path_id": "路径 ID",
  "step_id": "步骤 ID",
  "content_mode": "tutorial",
  "referrer_source": "home",
  "device_type": "desktop",
  "started_at": "2026-12-08T09:00:00Z"
}
```

#### `PATCH /sessions/{session_id}`

更新会话统计，**仅接受**以下字段：

```text
ended_at, duration_seconds, active_seconds, audio_played, audio_completed,
interactions_count, content_scrolled_percent
```

### 3.4 彩蛋（每日一题）

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/egg/settings` | 开关、解锁小时、白名单（**无需登录**） |
| `GET` | `/egg/claim` | 查询当前用户今日领取状态 |
| `POST` | `/egg/claim` | 领取（未到解锁时间会拒绝） |
| `GET` | `/egg/eligibility` | 是否具备领取资格 |

### 3.5 分享

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/share/tutorials` | 生成整条路径的分享链接，返回 `token` |
| `POST` | `/share/articles` | （旧版）单步分享，内部仍按路径分享处理 |
| `GET` | `/share/tutorials/{token}` | 只读获取分享内容（**无需登录**） |
| `GET` | `/share/articles/{token}` | 同上（旧路径） |
| `POST` | `/share/tutorials/{token}/revoke` | 撤销分享 |
| `POST` | `/share/articles/{token}/revoke` | 同上（旧路径） |
| `GET` | `/share/{tutorials\|articles}/{token}/images/{book_id}/{block_id}` | 分享页内图片代理 |

创建教程分享：

```json
{ "path_id": "学习路径 ID", "reading_style": { "fontSize": 18 } }
```

---

## 4. 数据面透传 `/pg/*`

### 4.1 `rest/v1/*` → PostgREST

`/pg/rest/v1/<table>?...` 直接转发到 PostgREST（`topc_learn` 库），
保留 `Prefer`、`Range`、`Content-Profile` 等头，并注入 `x-topc-user-id`。

```bash
# 查我的学习路径
curl "http://host:3340/pg/rest/v1/learning_paths?select=*" \
  -H "Authorization: Bearer <token>"

# 带分页
curl "http://host:3340/pg/rest/v1/learning_steps?select=*&limit=20&offset=40" \
  -H "Authorization: Bearer <token>"
```

- 支持 `GET/POST/PUT/PATCH/DELETE`
- 返回状态码与上游一致（如 `201` + `Location`、`206` + `Content-Range`）
- `OPTIONS` 直接返回 `204`
- 路径含 `..` → `400 bad rest path`

### 4.2 `functions/v1/*` → 生成类 Edge 函数

`/pg/functions/v1/<name>` 由 BFF 本地实现（不再依赖 Supabase Edge），
注册表在 `study-api/app/edge_bridge.py` 的 `HANDLERS`：**函数名即路由名**，
请求体为 JSON 对象，响应为函数自定义结构；未注册的名字返回 `404 {"detail":"Unknown function: <name>"}`。

| 函数名 | 作用 |
|---|---|
| `generate-learning-journey` | 生成整条学习路径 |
| `generate-learning-content` | 生成单步教程正文（含配图/代码分配） |
| `generate-related-topics` / `generate-deep-dive-topics` | 推荐延伸主题 |
| `generate-deep-dive-content` | 生成拓展阅读内容 |
| `chat-tutor` | 学习助手对话 |
| `learning-modes-transform` | 学习模式改写（讲解/练习/速览） |
| `generate-ai-insight` | 生成 AI 洞察 |
| `generate-daily-community-topics` | 社区每日话题 |
| `get-recommended-topics` / `get-predictive-recommendations` | 推荐主题 |
| `trigger-tutorial-assessment` | 触发生成课后测 |
| `generate-tutorial-assessment` | 生成题目 |
| `submit-assessment` / `evaluate-assessment` | 提交并评估作答 |
| `get-capability-map` | 能力图谱 |
| `ingest-learning-event` | 上报学习事件 |
| `aggregate-learner-profile` | 聚合学习者画像 |
| `get-user-learning-profile` / `get-skill-gaps` / `get-prompt-insights` | 画像/差距/洞察 |
| `update-knowledge-mastery` / `update-skill-profile` | 更新掌握度/技能 |
| `get-subscription` / `set-subscription` | 订阅查询与设置 |
| `generate-path-mental-models` | 路径心智模型 |
| `generate-mental-model-images` | 心智模型配图 |
| `generate-presentation-image` | 演示配图 |
| `openai-tts` / `text-to-speech` / `realtime-speech` | 语音合成 |
| `sync-book-catalog` | 同步 BookGraph 书目 |
| `fetch-book-knowledge-pack` | 拉取 BookGraph 知识包 |
| `generate-podcast-transcript` / `create-podcast` / `check-podcast-status` | 播客（占位实现，返回 503） |

> 新增生成能力：在 `edge_bridge.py` 写 handler 并注册进 `HANDLERS`，前端继续用
> `functions/v1/<name>` 调用；不要为此另加 REST 别名。

调用示例：

```bash
curl -X POST "http://host:3340/pg/functions/v1/generate-learning-journey" \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"topic":"Rust 所有权","pace":"moderate"}'
```

---

## 5. BookGraph 集成

BFF 作为**唯一出口**访问 BookGraph，服务端持有 `X-Bridge-Key`（浏览器不接触）。

### 5.1 使用的 BookGraph 接口

| BookGraph 接口 | BFF 用途 |
|---|---|
| `GET /api/bridge/catalog` | 同步书目 |
| `GET /api/bridge/books/{id}/overview` | 书籍总览 |
| `GET /api/bridge/books/{id}/toc` | 目录树（划模块） |
| `POST /api/bridge/books/{id}/knowledge-pack` | 生成教程时取知识点/代码/插图 |
| `POST /api/bridge/books/{id}/retrieve` | 按问题检索依据 |
| `GET /api/books/{id}/images/{block_id}` | 图片字节流 |
| `POST /api/search/images` | 插图检索 |

### 5.2 BFF 暴露的图片代理

```http
GET /bookgraph/books/{book_id}/images/{block_id}
Authorization: Bearer <token>
```

返回原始图片字节（`Cache-Control: private, max-age=3600`），供教程内嵌。

---

## 6. 前端调用清单

| 场景 | 接口 |
|---|---|
| 登录态校验 | `GET /profiles/me`（内部转发 BookGraph `/api/auth/me`） |
| 生成学习路径 | `POST /pg/functions/v1/generate-learning-journey` |
| 生成教程正文 | `POST /pg/functions/v1/generate-learning-content` |
| 学习助手 | `POST /pg/functions/v1/chat-tutor` |
| 课后测 | `POST /pg/functions/v1/trigger-tutorial-assessment` → `submit-assessment` |
| 学习统计 | `POST /sessions` + `PATCH /sessions/{id}` + `POST /profiles/me/sync-stats` |
| 分享 | `POST /share/tutorials` → `GET /share/tutorials/{token}` |

---

## 7. 本地启动

```bash
# 前端（Vite，默认 :3333，strictPort）
npm install && npm run dev

# BFF（FastAPI，默认 :3340）
cd study-api && pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 3340

# 全部服务（PostgREST + BFF + web）
npm run build && docker compose -f docker-compose.study.yml up -d
```

浏览器请求统一带 `/study-api` 前缀（前端 `src/integrations/study-api/client.ts` 固定 `BASE = "/study-api"`）。
本地 `vite.config.ts` 只反代 `/bg-api`、`/sb`、`/sandbox-api`，
因此本地联调 `/study-api` 时需临时加入 Vite `proxy`，或直接走 compose 里的 nginx（`http://127.0.0.1:3333`）。

BFF 关键环境变量：

| 变量 | 说明 |
|---|---|
| `TOPC_AUTH_ME_URL` | 鉴权校验地址，默认 BookGraph `/api/auth/me` |
| `PGRST_URL` | PostgREST 地址，默认 `http://study-rest:3000` |
| `STUDY_DATABASE_URL` / `STUDY_LEGACY_DATABASE_URL` | 业务库直连（profiles/sessions/egg 用） |
| `BOOKGRAPH_BASE_URL` / `BOOKGRAPH_BRIDGE_KEY` | BookGraph 地址与桥接密钥 |
