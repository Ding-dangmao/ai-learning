# Agent Coordination Protocol

This file defines the specialist agent architecture for TOPC 全链路辅助学习. Each agent owns a specific domain of the codebase. When using AI tools like Claude Code, invoke the right agent for the task at hand.

## Agent Roster

| Agent | Domain | Key Files |
|---|---|---|
| `database-schema` | 数据库 schema、RLS、迁移、生成的类型 | `supabase/migrations/`, `src/integrations/supabase/types.ts` |
| `auth-ui` | Auth pages, session context, auth forms | `src/pages/AuthPage.tsx`, `src/pages/SignIn.tsx`, `src/pages/SignUp.tsx`, `src/pages/SignUpSuccess.tsx`, `src/pages/ForgotPassword.tsx`, `src/components/auth/`, `src/hooks/auth/` |
| `ai-generation` | BFF 生成逻辑、提示词、LLM 调用 | `study-api/app/edge_bridge.py`, `study-api/app/llm.py`, `study-api/app/teaching_contract.py` |
| `media-generation` | 图像 / 语音 / 实时语音的生成实现 | `study-api/app/edge_bridge.py`（`_mental_model_images` / `_openai_tts` / `_realtime_speech`） |
| `api-client` | 后端客户端、函数名常量、类型 | `src/integrations/study-api/`, `src/integrations/supabase/`, `src/lib/` |
| `frontend-pages` | Top-level routes and page logic (except auth) | `src/pages/HomePage.tsx`, `src/pages/ProjectsPage.tsx`, `src/pages/Community.tsx`, `src/pages/PlanPage.tsx`, `src/pages/ContentPage.tsx`, `src/pages/AudioPage.tsx`, `src/pages/PodcastPage.tsx`, `src/pages/SettingsPage.tsx`, `src/pages/ProfilePage.tsx`, `src/pages/AdminGenerateTopics.tsx`, `src/pages/NotFound.tsx` |
| `learning-domain` | Learning path / step / content generation UI + hooks | `src/components/learning/`, `src/components/content/`, `src/components/journey/`, `src/components/plan/`, `src/hooks/content/`, `src/hooks/journey/`, `src/hooks/learning-steps/`, `src/hooks/projects/`, `src/store/learningCommandStore.ts` |
| `personalization` | Learning DNA, skill gaps, recommendations, insights | `src/components/personalization/`, `src/components/home/personalization/`, `src/contexts/PersonalizationDiscoveryContext.tsx`, `src/hooks/personalization/`, `src/hooks/recommendations/`, `src/hooks/analytics/` |
| `media-ui` | Audio / podcast / presentation / realtime voice UI | `src/components/audio/`, `src/components/audio-page/`, `src/components/podcast/`, `src/components/presentation/`, `src/hooks/audio/`, `src/hooks/podcast/`, `src/hooks/realtime-speech/` |
| `landing-ui` | Landing page sections and marketing components | `src/components/home/`, `src/components/navigation/`, `src/components/common/VideoBackground.tsx` |
| `ui-primitives` | shadcn/ui primitives and design system | `src/components/ui/`, `tailwind.config.ts`, `src/index.css`, `src/App.css`, `components.json` |

## Ownership Boundaries

Each agent **owns** a set of files (exclusive write) and **reads** other files for context. When crossing boundaries, coordinate through the shared contract points below.

### Shared Contract Points

Changes to these files require coordination across multiple agents:

- **`src/integrations/supabase/types.ts`** -- generated types, regenerated from the database schema. `database-schema` owns, all other agents read.
- **`src/integrations/supabase/client.ts`** -- the singleton Supabase client. Reads env vars, no mutation from feature agents.
- **`package.json`** -- dependencies shared across everything. Requires justification in PR.
- **`src/App.tsx`** -- routing and top-level providers. Any new page must be registered here.
- **`study-api/app/edge_bridge.py`** -- 生成函数注册表（`HANDLERS`）。新增函数名需与前端调用一致。
- **`study-api/app/auth.py`** -- 鉴权依赖，所有需要登录态的 handler 依赖它。

## Feature Implementation Checklist

When adding a new feature, work through these domains in order:

1. **`database-schema`** -- If the feature needs a new table or column, add a migration first and regenerate types.
2. **`ai-generation`** / **`media-generation`** -- If the feature calls an AI model, write the edge function and deploy it.
3. **`api-client`** -- Add any shared frontend helper functions for the new endpoint.
4. **`learning-domain`** / **`personalization`** / **`media-ui`** -- Add the UI components and hooks that invoke the endpoint.
5. **`frontend-pages`** -- Register or update the page that hosts the feature.
6. **`landing-ui`** / **`ui-primitives`** -- Update shared components if the feature needs new UI primitives or landing-page sections.
7. **`auth-ui`** -- Only touch auth if the feature changes authentication behavior.

## Coordination Patterns

### Adding a New Generation Endpoint

1. `ai-generation` adds a handler in `study-api/app/edge_bridge.py` and registers it in `HANDLERS`
2. `ai-generation` uses the shared AI provider: `import { createAIClient } from "../_shared/ai-provider/index.ts"`
3. 不需要额外注册：函数名就是 `/pg/functions/v1/<name>` 的路径
4. `ai-generation` deploys with `npx supabase functions deploy generate-<feature>`
5. `learning-domain` or `personalization` calls `supabase.functions.invoke("generate-<feature>", { body })` from the UI

### Adding a New Protected Page

1. `frontend-pages` creates the page file under `src/pages/`
2. `frontend-pages` adds a route in `src/App.tsx`
3. `frontend-pages` uses `useAuth()` to gate user-only content and redirect to `/sign-in` when there is no session
4. If the page needs new UI primitives, coordinate with `ui-primitives`

### Modifying the Landing Page

1. `landing-ui` updates the section component in `src/components/home/`
2. `landing-ui` updates `src/pages/HomePage.tsx` if a new section is added or removed
3. Images/videos live in `public/images/` and `public/videos/` -- keep generic filenames (no personal names)

## Communication Pattern

Agents don't talk directly. They communicate through:

- **Database schema** -- the shared contract in `src/integrations/supabase/types.ts`
- **Routes** -- the shared contract in `src/App.tsx`
- **Component APIs** -- TypeScript types at component boundaries
- **生成函数契约** -- 请求/响应结构以 `study-api/app/edge_bridge.py` 的 handler 为准，接口文档 `docs/API.md`
- **This file** -- when changing ownership or adding new agents

## New Agent Definition Process

If you need a new agent domain, open an issue describing:

1. What files would the agent own?
2. What files would it read?
3. What contract points does it touch?
4. How does it coordinate with existing agents?
