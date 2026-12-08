# CLAUDE.md -- Project Guide for AI Tools

This file is the source of truth for AI coding tools (Claude Code, Cursor, GitHub Copilot) working on TOPC 全链路辅助学习. It captures project conventions, architecture decisions, and common patterns so AI tools can produce code that fits.

> **运行时已变更（优先看这里）**：现在的实际形态是 `React (Vite)` → **`study-api` BFF（FastAPI）** → `PostgREST / PostgreSQL`，生成逻辑在 `study-api/app/edge_bridge.py`，**Supabase Edge Functions 已下线**（原 Deno 实现归档在 `archive/edge-functions/`）。
>
> 以此为准的文档：[`README.md`](README.md)、[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)、[`docs/API.md`](docs/API.md)、[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)、[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)。新增生成能力时，写 `edge_bridge` handler 并注册进 `HANDLERS`，前端继续走 `/study-api/pg/functions/v1/<name>`。

## Project Overview

**TOPC 全链路辅助学习** turns any topic into a personalized, project-based learning path. Users describe what they want to learn, pick pace and depth, and the app generates a full multi-step path with on-demand lesson content, mental-model images, audio narration, and an AI tutor. Backend is the `study-api` FastAPI BFF (generation lives in `study-api/app/edge_bridge.py`), fronting PostgREST/PostgreSQL and BookGraph.

### Tech Stack

- **Frontend**: Vite + React 18 + TypeScript
- **Styling**: Tailwind CSS 3 + shadcn/ui (Radix primitives) + `tailwindcss-animate`
- **Animation**: Framer Motion
- **State**: Zustand + TanStack Query
- **Routing**: React Router DOM v6
- **Forms**: React Hook Form + Zod
- **Markdown**: `react-markdown` + `react-syntax-highlighter` + `remark-gfm` + `rehype-raw`
- **Backend**: Supabase (PostgreSQL, Auth, Edge Functions)
- **Text AI**: OpenRouter primary + OpenAI fallback via `_shared/ai-provider`
- **Image AI**: Replicate (mental model and presentation images)
- **Voice AI**: OpenAI TTS + Realtime Speech
- **Deployment**: Static hosting (Netlify / Vercel) + Supabase backend

## Agent Team Quick Reference

See [AGENTS.md](AGENTS.md) for the full agent specification. TL;DR:

| Task type | Agent |
|---|---|
| Database schema changes | `database-schema` |
| New login / signup flow | `auth-ui` |
| New text generation endpoint | `ai-generation` |
| New image / audio / voice endpoint | `media-generation` |
| Supabase client helpers | `api-client` |
| New top-level page / route | `frontend-pages` |
| Learning path / step / content UI | `learning-domain` |
| Personalization / recommendations | `personalization` |
| Audio / podcast / presentation UI | `media-ui` |
| Landing page section | `landing-ui` |
| shadcn/ui primitives | `ui-primitives` |

## When Tasks Span Multiple Agents

Order of operations: **Database -> Edge Function -> API client -> Domain hooks -> Page -> Landing UI**.

Example: adding a new "Generate quiz" feature.

1. `database-schema` adds a `quizzes` table tied to `learning_steps`
2. `ai-generation` adds a handler in `study-api/app/edge_bridge.py` and registers it in `HANDLERS`
3. `api-client` (optional) adds a typed helper around `supabase.functions.invoke("generate-quiz", ...)`（仍走 `/study-api/pg/functions/v1/*`）
4. `learning-domain` adds a `useQuiz` hook and a `<QuizPanel>` component in `src/components/content/`
5. `frontend-pages` wires the panel into `src/pages/ContentPage.tsx`

## Shared Conventions

### Import Aliases

Always use `@/` which maps to `src/`:

```typescript
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/auth";
```

Never use relative `../../../` imports.

### Supabase Client Usage

There is exactly **one** Supabase client for the frontend, exported from `@/integrations/supabase/client`:

```typescript
import { supabase } from "@/integrations/supabase/client";

// Read
const { data, error } = await supabase
  .from("learning_paths")
  .select("*")
  .eq("user_id", userId);

// Invoke edge function
const { data, error } = await supabase.functions.invoke("generate-learning-content", {
  body: { pathId, stepIndex, topic },
});

// Auth
const { data: { user } } = await supabase.auth.getUser();
```

The client uses the anon key from `import.meta.env.VITE_SUPABASE_ANON_KEY`. Row Level Security enforces per-user data isolation.

### Auth Pattern

Every page that needs the user reads it from `useAuth`:

```typescript
import { useAuth } from "@/hooks/auth";

function MyPage() {
  const { user, loading, session } = useAuth();
  if (loading) return <Loader />;
  if (!user) {
    // Either render a marketing view or navigate to /sign-in
    return <SignedOutView />;
  }
  // ...
}
```

The `AuthProvider` caches the session in `localStorage` (`topc_learn_auth_session`) so the app hydrates instantly on the second visit. Cached sessions are verified in the background.

### 生成函数 Pattern（当前实现）

生成逻辑不再走 Deno Edge，统一在 `study-api/app/edge_bridge.py`：

1. 写一个 `async def _my_feature(body: dict[str, Any], user: UserCtx) -> Response` handler
2. 用 `_json(...)` / `_err(...)` 产出响应，重活交给 `llm.chat_json(...)`
3. 注册进模块底部的 `HANDLERS` 字典（键名即前端调用的函数名）
4. 前端继续 `functions.invoke("<name>", { body })` → 命中 `/study-api/pg/functions/v1/<name>`

```python
async def _my_feature(body: dict[str, Any], user: UserCtx) -> Response:
    prompt = build_prompt(body)
    data = await chat_json(prompt, model=os.getenv("OPENAI_MODEL"))
    return _json({"result": data})
```

- LLM 凭据在 study-api 环境（`OPENAI_API_KEY` / `OPENAI_BASE_URL`），不是 Supabase secrets
- 需要登录态的接 `user: UserCtx` 参数，由 `auth.current_user` 注入
- 未注册的名字返回 404；不要新增前端专用 REST 别名

> 原 Deno 实现（`archive/edge-functions/<name>/index.ts`，使用 `createAIClient()` / `getAuthContext()`）
> 仅作提示词与逻辑参考，**不再部署、不再扩展**。

### TypeScript Rules

- Use `strict` mode (enabled in `tsconfig.json`)
- Avoid `any` -- use `unknown` and narrow when you don't know the type
- Type component props explicitly
- Use the auto-generated types from `@/integrations/supabase/types` when reading from Supabase:
  ```typescript
  import { Database } from "@/integrations/supabase/types";
  type LearningPath = Database["public"]["Tables"]["learning_paths"]["Row"];
  ```
- Edge functions often include `// @ts-nocheck` because they target Deno. Frontend code must not use this.

### File Naming

- React components: `PascalCase.tsx` (e.g. `LearningStep.tsx`)
- Hooks: `useCamelCase.ts` or `useCamelCase.tsx` (e.g. `useLearningPath.ts`)
- Page components: `PascalCase.tsx` under `src/pages/`
- Utility modules: `camelCase.ts` under `src/lib/` or `src/utils/`
- 生成函数名：`kebab-case`，注册在 `study-api/app/edge_bridge.py` 的 `HANDLERS`

### Styling Conventions

- **Tailwind classes only**. No inline styles. No CSS-in-JS. No CSS modules.
- **Responsive**: mobile-first. Base classes are for mobile, add `sm:`, `md:`, `lg:` for larger screens.
- **Dark mode**: `html.dark` + Tailwind `dark:` 前缀（见 `src/styles/ui-themes.css`），无第三方主题库。
- **Icons**: Lucide React only. Import individual icons: `import { Loader2 } from "lucide-react";`
- **Brand gradient**: `bg-gradient-to-r from-[#6654f5] via-[#ca5a8b] to-[#f2b347]` -- the project signature. Use for CTAs and headline accents. (Note: `ca5a8b` is the in-app stop; the static brand reference is `b84d8f`.)

### Form Pattern

仓库没有引入表单库（react-hook-form / zod 已移除）：受控组件 + 本地 `useState` 校验，
提交时调用 `src/utils/` 里的请求函数，失败用 toast 提示。

```tsx
function MyForm() {
  const [topic, setTopic] = useState("");
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) {
      setError("Required");
      return;
    }
    setError(null);
    await createPath({ topic });
  };

  return (
    <form onSubmit={onSubmit}>
      <input value={topic} onChange={(e) => setTopic(e.target.value)} />
      {error && <p className="text-sm text-destructive">{error}</p>}
      <button type="submit">Submit</button>
    </form>
  );
}
```

## Environment Variables

Two separate environments:

### 前端（`.env`）

只有 `VITE_` 前缀会进浏览器：

```bash
VITE_SUPABASE_ANON_KEY=your-anon-key
BOOKGRAPH_PROXY_TARGET=http://127.0.0.1:8088
SANDBOX_PROXY_TARGET=http://127.0.0.1:5010
```

### BFF（`.env.local`，由 study-api 读取）

```bash
STUDY_DATABASE_URL=postgresql://...
STUDY_LEGACY_DATABASE_URL=postgresql://...
PGRST_URL=http://study-rest:3000
TOPC_AUTH_ME_URL=http://host.docker.internal:8088/api/auth/me
BOOKGRAPH_BASE_URL=http://host.docker.internal:8088
BOOKGRAPH_BRIDGE_KEY=...
OPENAI_API_KEY=...
OPENAI_BASE_URL=...
OPENAI_MODEL=...
```

真实密钥只放部署机，两文件都被 `.gitignore` 忽略。任何 secret 都不得写进 `src/`。

## Project Structure Quick Reference

完整清单见 [`docs/PROJECT_STRUCTURE.md`](docs/PROJECT_STRUCTURE.md)。要点：

```
src/                     前端
  pages/                 路由页（一页一文件）
  components/            按领域分组；ui/ 只放 shadcn 原子件
  hooks/ utils/          按领域分组；utils/learning 是生成链路
  integrations/          study-api / supabase / topc-auth 三个客户端
study-api/app/           BFF（edge_bridge.py = 生成总线，HANDLERS 注册表）
services/code-sandbox/   代码沙箱（:5010）
supabase/migrations/     建表来源
curriculum/packs/        课程内容包
scripts/{curriculum,media,maintenance}/
deploy/                  nginx 配置 + SQL 补丁
archive/edge-functions/  已下线的 Deno Edge 实现（只读参考）
docs/                    文档
```

## Common Tasks

### Running the App

```bash
npm install
cp .env.example .env         # 按需改代理目标
npm run dev                  # Dev server at http://localhost:3333
npm run build                # Production build
npx tsc --noEmit             # Type check
```

### Adding a shadcn/ui Component

```bash
npx shadcn-ui@latest add <component-name>
```

Components land under `src/components/ui/` and are immediately importable via `@/components/ui/<component>`.

### 部署

```bash
npm ci && npm run build                       # 构建前端到 dist/
npm run serve:prod                            # docker compose -f docker-compose.study.yml up -d
curl http://127.0.0.1:3340/health             # BFF
```

详见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)。Edge 函数已不再部署。

### Regenerating Supabase Types

```bash
npx supabase gen types typescript --project-id your-project-id > src/integrations/supabase/types.ts
```

## Things Not To Do

- Do not put the OpenAI / OpenRouter / Replicate keys in `.env` (they would leak to the browser). Put them in Supabase secrets.
- Do not call OpenAI, OpenRouter, or Replicate directly from the frontend. Always go through an edge function.
- Do not add relative `../../../` imports. Use `@/` aliases.
- Do not use `any` without a comment explaining why (except edge functions that target Deno with `@ts-nocheck`).
- Do not add inline styles. Use Tailwind classes.
- Do not introduce new UI libraries (Ant Design, Chakra, MUI, etc.). Stick with shadcn/ui + Radix.
- Do not commit `.env`, generated `dist/`, `.claude/`, `.cursor/`, or `.mcp.json`. `.gitignore` should already block these.
- Do not add personal names to asset filenames. Use generic descriptive names.
- Do not re-introduce tracking widgets, SSO redirects to external services, or hardcoded commercial URLs.

## Branding

Keep the branding consistent across:

- README header and footer
- `MainNav.tsx` (product name / tagline in the mobile menu header)
- The signature gradient `#6654f5 -> #b84d8f -> #f2b347`
- `package.json` author field
- `LICENSE` copyright line

The app is MIT-licensed. Forks and derivatives are welcome and don't need to keep the branding.
