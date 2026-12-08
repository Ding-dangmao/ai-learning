# scripts

按用途分三个子目录。都是**手动执行**的运维/数据脚本，不参与前端构建。

| 目录 | 用途 | 入口 |
|---|---|---|
| `curriculum/` | 学习规划内容包：校验、导入 draft、发布、归档；同步 Redis 轨道概览 | `npm run curriculum:validate` / `:import` / `:publish` / `:archive`、`npm run curriculum:sync-redis-overview` |
| `media/` | 压缩 `public/videos/` 背景视频，保留原片备份 | `npm run optimize:videos[:high\|:low]` |
| `maintenance/` | 一次性维护：社区话题生成、心智模型触发、包体分析 | 直接 `node` / `tsx` 执行 |

## 约定

- 脚本要能重复执行，写库前先查重；破坏性操作必须有 `--dry-run` 或显式确认。
- 相对路径从脚本自身位置推算（`__dirname` / `$(dirname "$0")`），**不要写死绝对路径**，
  否则移动目录或换机器就失效。
- `maintenance/` 里的脚本直接用 `@supabase/supabase-js` 连库，属于绕过 BFF 的运维入口；
  不要把它们接进前端，也不要在里面写业务逻辑。

## 细说明

- `curriculum/` 的字段与上线流程：[`../docs/CURRICULUM_PUBLISH.md`](../docs/CURRICULUM_PUBLISH.md)
- `media/` 的压缩参数与用法：[`media/README.md`](media/README.md)
