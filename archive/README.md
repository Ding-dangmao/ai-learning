# archive

**只为留档，不参与构建、不部署、不接受新功能。**

## `edge-functions/`

早期基于 Supabase Edge Functions（Deno）的实现，包含 30+ 个生成函数与 `_shared/`
公共模块（CORS、鉴权、AI provider、BookGraph 桥接）。

现已由 `study-api/app/edge_bridge.py` 在 BFF 内重新实现，函数名保持不变：
前端仍然调用 `/study-api/pg/functions/v1/<name>`，由 BFF 的 `HANDLERS` 分发。

保留原因：

- 提示词与分轮写作策略的历史参考
- 迁移时可对照请求/响应字段

注意事项：

- 修改生成逻辑请改 `study-api/app/edge_bridge.py`，**不要改这里**
- `config.toml`、`deno.json` 仅描述原 Edge 运行时，删除即可
- 这里的代码引用的 Supabase secrets（`Deno.env.get`）在 BFF 里已改为环境变量
