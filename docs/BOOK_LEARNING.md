# 书籍学习（BookGraph Bridge）

TOPC 通过 BookGraph `/api/bridge` 同步教材书目与图谱概览，按目录自动切分为多个学习项目，并支持自定义选章创建；生成路径/课时时按需拉取知识储备并注入提示词。

## 配置

`BOOKGRAPH_*` 现在配在 **study-api** 的环境里（`.env.local` / compose `env_file`），不再是 Supabase secrets：

```bash
BOOKGRAPH_BASE_URL=http://host.docker.internal:8088   # 容器内访问宿主机 BookGraph
BOOKGRAPH_BRIDGE_KEY=<your-bridge-key>
```

- 本机直跑 BFF 时用 `http://127.0.0.1:8088`；容器内必须用 `host.docker.internal`。
- 若 DNS 解析不到 `host.docker.internal`，可改用 Docker 网关 IP（如 `http://182.17.0.1:8088`）。
- `BOOKGRAPH_BRIDGE_KEY` 必须与 BookGraph 的 `BRIDGE_API_KEY` 一致。

迁移（建表来源，按序执行）：

- `supabase/migrations/20261116_book_learning.sql`（`book_learning_catalog`、`learning_path_book_context`）
- `supabase/migrations/20261116_book_learning_plan.sql`（`book_learning_plans`、`book_learning_modules`）

## 流程

1. 打开 `/book-learning`，点击「同步书目」→ Edge `sync-book-catalog`（overview 含 `toc`）
2. **登录用户选中某书**后，若尚无本书规划则自动按顶层目录切分为 **3～6** 个项目模块，写入 `book_learning_plans` / `book_learning_modules`，并为每模块创建占位 `learning_paths` + `learning_path_book_context`（不立刻跑 LLM）
3. 在「本书学习规划」中点「生成路径」→ 走现有 `/plan` + `generateLearningPlan`；已有步骤则「进入项目」
4. 「重新规划」仅重建尚无 `learning_steps` 的自动模块，保留自定义模块与已展开路径
5. **自定义创建项目**：勾选章节 + 提示词 + 内容风格 → 追加 `source=custom` 模块并进入 `/plan`
6. Plan 阶段按 `chapter_ids` 拉取 knowledge-pack；课时内容按步骤标题 + 所选目录做书内 retrieve
7. 有插图的书：pack/retrieve 附带「本章图片目录」（图名 + 可嵌入 URL）；生成课时时可引用 1–3 张图内嵌 Markdown，前端经 `/study-api/bookgraph/books/{id}/images/{block_id}` 代理展示
8. Bridge 不可达时返回明确错误，不会静默空提示词

## 切分规则

- 输入：TOC 顶层章（`level<=1`）
- 章数 ≤6：一章一模块；章数 >6：均分为最多 6 个相邻章组
- 实现：`src/utils/learning/splitBookIntoModules.ts`

## Edge Functions

前端仍调用 `/study-api/pg/functions/v1/*`；**实际由 study-api `edge_bridge` 处理**（Supabase Edge 已下线，原 Deno 实现归档在 `archive/edge-functions/`）。

- `sync-book-catalog` — 调 BookGraph `/api/bridge/catalog` + overview，写入 `book_learning_catalog`
- `fetch-book-knowledge-pack`（`mode: pack | retrieve`）
- 其它生成类函数由 study-api LLM 兼容层承接；未注册的函数名返回 404

需登录（Bearer TOPC token）。`BOOKGRAPH_BASE_URL` / `BOOKGRAPH_BRIDGE_KEY` 配在 study-api 环境（`.env.local` / compose）。

相关：桥接实现 `study-api/app/bookgraph.py`，切章 `src/utils/learning/splitBookIntoModules.ts`，接口速查 [`API.md`](API.md) 第 5 节。
