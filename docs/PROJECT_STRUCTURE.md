# 项目结构

本文件是目录划分的**唯一清单**。新增顶层目录或改变模块职责时同步更新这里。
运行时与请求链路见 [`ARCHITECTURE.md`](ARCHITECTURE.md)，接口见 [`API.md`](API.md)。

## 顶层

```text
ai-learning/
├── src/                     前端（Vite + React + TS）
├── study-api/               BFF（FastAPI），唯一对外的业务 API
├── services/code-sandbox/   文章内代码运行沙箱（独立服务，:5010）
├── supabase/migrations/     数据库迁移，建表来源（按文件名时间前缀顺序执行）
├── curriculum/packs/        学习规划内容包（JSON）
├── scripts/                 运维与数据脚本（按用途分三个子目录）
├── deploy/                  nginx 配置与一次性 SQL 补丁
├── archive/edge-functions/  已下线的 Supabase Edge 实现（仅存档，不部署）
├── docs/                    文档
├── public/                  静态资源（图片、视频、favicon）
├── .github/workflows/       CI
├── index.html               前端入口 HTML
├── vite.config.ts           构建 + 开发期反代（/bg-api、/sandbox-api）
├── tailwind.config.ts / postcss.config.js / components.json   CSS 与 shadcn 配置
├── tsconfig*.json           TS 配置（app / node 分离）
├── eslint.config.js         ESLint
├── docker-compose.study.yml 全栈编排（web + api + rest）
├── package.json             前端依赖与脚本
├── .env.example             前端 + compose 插值模板（复制为 .env）
├── .env.local.example       BFF 运行时模板（复制为 .env.local）
├── CLAUDE.md / AGENTS.md    AI 工具协作约定
└── README.md / LICENSE
```

不纳入版本库（`.gitignore`）：`node_modules/`、`dist/`、`logs/`、`.env`、`.env.local`、
`services/code-sandbox/.venv/`、`supabase/.temp/`。

## `src/`（前端）

```text
src/
├── App.tsx                  路由表 + Provider 装配
├── main.tsx                 入口
├── pages/                   每个路由一个文件（见下表）
├── components/              按领域划分的 UI
├── hooks/                   按领域划分的数据/状态 hooks
├── utils/                   纯函数与领域逻辑（生成链路、格式处理）
├── integrations/            后端客户端封装
│   ├── study-api/           BFF 客户端（BASE = "/study-api"）
│   ├── supabase/            PostgREST 客户端（走 /study-api/pg）+ functions 名称常量
│   └── topc-auth/           TOPC 登录态与当前用户
├── i18n/                    中英文文案与语言设置
├── contexts/                React Context
├── store/                   Zustand 全局 store
├── styles/                  全局 CSS（base / content / 主题变量）
├── theme/                   UI 主题切换
└── lib/                     零散工具
```

### `pages/` 与路由

| 路由 | 文件 | 说明 |
|---|---|---|
| `/` | `HomePage.tsx` | 首页 |
| `/archive` | `ArchivePage.tsx` | 「档案」叙事页 |
| `/sign-in` `/sign-up` `/signup-success` `/forgot-password` | `SignIn.tsx` `SignUp.tsx` `SignUpSuccess.tsx` `ForgotPassword.tsx` | 账号流程（共用 `AuthPage.tsx` 布局） |
| `/projects` | `ProjectsPage.tsx` | 我的学习路径 |
| `/community` | `Community.tsx` | 社区 |
| `/book-learning` | `BookLearningPage.tsx` | 书籍学习（同步书目、切章） |
| `/curriculum` `/curriculum/:trackId` | `CurriculumPage.tsx` `CurriculumTrackPage.tsx` | 学习规划轨道 |
| `/plan` | `PlanPage.tsx` | 路径规划与大纲确认 |
| `/content/:pathId` `/content/:pathId/step/:index` | `ContentPage.tsx` | 课时正文 |
| `/content/:pathId/assessment` | `TutorialAssessmentPage.tsx` | 课后测 |
| `/s/:token` `/share/article/:token` | `ShareArticlePage.tsx` | 只读分享 |
| `/pricing` | `PricingPage.tsx` | 订阅 |
| `/profile` `/settings` `/capability` | `ProfilePage.tsx` `SettingsPage.tsx` `CapabilityMapPage.tsx` | 个人中心、能力图谱 |
| `/admin/generate-topics` | `AdminGenerateTopics.tsx` | 管理端工具 |

`AuthPage.tsx` 是登录/注册共用的布局组件，不单独占路由。

### `components/` 主要分组

| 目录 | 职责 |
|---|---|
| `content/` | 正文渲染主体，内部再分：`display-modes`（文本/对话/图片）、`blocks`（可运行代码、页内小测、交互可视化）、`selection-ask`（划词提问）、`assessment`、`deep-dive`、`questions`、`layout`、`loading`、`navigation`、`modals`、`ai-insights`、`margin-notes`、`audio`、`common` |
| `home/` | 首页各段落；`home/archive/` 为「档案」页的叙事组件 |
| `ui/` | shadcn/ui 原子组件（仅此目录允许放通用原子件） |
| `audio/`、`presentation/` | 语音对话浮层、演示模式 |
| `curriculum/` | 轨道导览、路线图、教学形态选择 |
| `journey/` | 建路径向导 |
| `plan/`、`learning/`、`learning-command-center/` | 规划页、课时页、命令面板 |
| `projects/`、`community/`、`profile/`、`auth/`、`navigation/`、`onboarding/`、`personalization/`、`quota/`、`subscription/`、`analytics/`、`ai/` | 对应领域的 UI |

### `utils/learning/`（生成链路核心）

`generateLearningPlan`、`generateStepContent(WithRetry)`、`ensureBookLearningPlan`、
`splitBookIntoModules`（书籍切章）、`emitLearningEvent`、`visualExplainerGate`（可视化闸门）、
配额与指纹等。属于纯逻辑，不放 JSX。

## `study-api/`（BFF）

```text
study-api/
├── app/
│   ├── main.py               应用装配、/health、日志
│   ├── auth.py               鉴权依赖（转发 BookGraph /api/auth/me）
│   ├── proxy.py              /pg/* 统一网关、BookGraph 图片代理
│   ├── ai.py                 原生 /ai/*
│   ├── profiles.py           /profiles/*
│   ├── sessions.py           /sessions/*
│   ├── egg.py                /egg/*
│   ├── share.py              /share/*
│   ├── edge_bridge.py        生成总线：functions/v1/<name> 的本地实现与 HANDLERS 注册表
│   ├── bookgraph.py          BookGraph 桥接（catalog / pack / retrieve / 图片）
│   ├── teaching_contract.py  教学契约：目标、字数、结构约束
│   ├── mastery_bridge.py     掌握度 / 技能画像 / 评估写回
│   ├── llm.py                OpenAI 兼容调用与重试
│   └── db.py                 数据库连接与查询辅助
├── Dockerfile
└── requirements.txt
```

**新增生成能力的落点**：`edge_bridge.py` 写 handler → 注册进 `HANDLERS` → 前端用
`functions/v1/<name>` 调用。不要新增前端专用 REST 别名。

## `services/code-sandbox/`

文章内代码运行沙箱，`main.py`（`/api/run`）+ `sandbox.py` / `security.py`（语言白名单与超时）
+ `sandbox_types.py`。独立进程，不接鉴权体系，由 nginx `/sandbox-api/` 直连。

## `scripts/`

| 目录 | 内容 | 调用方式 |
|---|---|---|
| `curriculum/` | `publish-pack.mjs`（validate/import/publish/archive）、`sync-redis-overview.mjs` | `npm run curriculum:*` |
| `media/` | `downsize-videos.{js,sh}`、`compress-videos/compress.cjs` | `npm run optimize:videos` |
| `maintenance/` | `generate-community-topics.ts`、`trigger-mental-models.ts`、`analyze-bundle-modules.js` | 手动执行，一次性 |

`maintenance/` 下的脚本直接用 `@supabase/supabase-js` 连库，属于绕过 BFF 的运维入口；
不要把它们接入前端，也不要在里面写业务逻辑。

## `supabase/` 与 `archive/`

- `supabase/migrations/*.sql`：**唯一建表来源**，按时间前缀顺序执行；不改历史文件。
- `archive/edge-functions/`：原 Deno Edge 实现 + `config.toml`，Supabase Edge 已下线，
  仅作提示词与逻辑参考，不部署、不参与构建。改生成逻辑请改 `study-api/app/edge_bridge.py`。
- `supabase/.env`、`.env.serve` 为本地 CLI 残留，已被忽略，可删。

## `deploy/`

| 文件 | 用途 |
|---|---|
| `nginx-study.conf` | 生产反代：`/study-api`、`/bg-api`、`/sandbox-api` + 静态与 SPA 回退 |
| `sql/*.sql` | 一次性数据库补丁（非迁移，需人工确认后执行） |

## 文档

文档索引见 [`README.md`](README.md)。本文件只描述目录，不重复接口与部署细节。
