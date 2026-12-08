# ai-learning 文档

本目录按用途分层。入口是 [`../README.md`](../README.md)，接口细节看 [`API.md`](API.md)。

## 总览

| 文档 | 内容 |
|---|---|
| [`PROJECT_STRUCTURE.md`](PROJECT_STRUCTURE.md) | **目录清单**：顶层划分、`src/` 页面与组件分组、BFF 模块、脚本与归档说明 |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | 服务拓扑、端口、请求链路、数据表来源、关键设计决策 |
| [`API.md`](API.md) | BFF 完整接口：鉴权、统一响应包、原生接口、`/pg/*` 透传、BookGraph 集成、前端调用清单 |
| [`DEVELOPMENT.md`](DEVELOPMENT.md) | 本地开发、环境变量矩阵、代码约定、常见问题排查 |
| [`DEPLOYMENT.md`](DEPLOYMENT.md) | Docker compose 部署、nginx 反代、数据库迁移、验证与回滚 |

## 专题

| 文档 | 内容 |
|---|---|
| [`BOOK_LEARNING.md`](BOOK_LEARNING.md) | 书籍学习：BookGraph 书目同步、按 TOC 切模块、知识包注入、图片代理 |
| [`CURRICULUM_PUBLISH.md`](CURRICULUM_PUBLISH.md) | 学习规划（`/curriculum`）：内容包 schema、draft → 冒烟 → publish 流程、边界规则 |
| [`BORROW_HIGH_PRIORITY_V1.md`](BORROW_HIGH_PRIORITY_V1.md) | 受限交互可视化、划词小导师、步内小测的闸门与回退策略 |
| [`LEARNING_EVENT_SCHEMA_V1.md`](LEARNING_EVENT_SCHEMA_V1.md) | 统一学习事件 schema、写入方、幂等规则 |

## 约定

- **接口以代码为准，文档随代码更新**：改 `study-api/app/*` 路由或 `/pg/functions/v1/*` 名字时，同一次提交内更新 `API.md`。
- **部署以 `docker-compose.study.yml` + `deploy/nginx-study.conf` 为准**，`DEPLOYMENT.md` 只描述用法，不复制大段配置。
- 历史 Supabase Edge 相关说明仅在「历史实现」语境下保留；当前生成逻辑在 `study-api/app/edge_bridge.py`。

## 在线文档

BFF 启动后：

- Swagger UI：`http://<host>:3340/docs`
- OpenAPI：`http://<host>:3340/openapi.json`

仅覆盖 BFF 原生路由；`/pg/*` 透传与 `/bookgraph/*` 代理不在其中，见 [`API.md`](API.md) 第 4、5 节。
