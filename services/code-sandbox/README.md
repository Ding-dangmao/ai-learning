# TOPC 文内代码沙箱

从 `traditional-knowledge-hub` 迁出的轻量执行侧车，供文章 markdown 代码块「运行」基础语法示例。

## 启动

```bash
./start.sh
# 默认 http://0.0.0.0:5010
# GET  /api/health
# POST /api/run  { "language": "python"|"js"|"cpp"|..., "code": "..." }
```

## 前端

- Vite / nginx 将 `/sandbox-api/` 反代到本服务 `/api/`
- Feature flag：`VITE_ENABLE_CODE_SANDBOX=true`（默认开）

## 安全

- 静态策略（`security.py`）+ 超时 / 并发 / 输出截断
- 有 `bwrap` 时优先 bubblewrap 隔离；否则 rlimit
- 可设 `SANDBOX_MODE=docker`（需本机 Docker 与镜像）

## 运维注意

- Nginx（`topc-study-web`）经 `host.docker.internal:5010` 反代；本机 UFW 需放行 **5010/tcp**，否则容器侧会 504。
- 文章内可点「运行」的语言：`python` / `js` / 基础 `cpp|c` / `sql`；含 Winsock 等 Windows API 的 C/C++ 块不显示运行。
