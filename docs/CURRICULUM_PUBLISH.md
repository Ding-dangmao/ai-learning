# 学习规划上推流程（Curriculum Publish）

> 文档入口 [`README.md`](README.md) ｜ 接口 [`API.md`](API.md) ｜ 本地脚本与自检 [`DEVELOPMENT.md`](DEVELOPMENT.md)

目标：**上新轨道只改数据，不改前端页面**。  
`/curriculum` 与 `/curriculum/:slug` 已按 `curriculum_*` 表动态渲染；禁止再为某本书/某主题写页面特例。

## 硬规则

1. **只走学习规划表**：`curriculum_tracks` → `curriculum_nodes` → `curriculum_prereqs`。
2. **禁止改书籍学习 UI** 来承载「偏理论 / 伪代码 / 偏实践」等教学形态；书籍学习只负责选书/切章。
3. **禁止为单条轨道加 React 分支**（特殊卡片、特殊路由、硬编码 slug 列表）。
4. **先 draft 冒烟，再 published 上线**；已有报名的轨道慎做破坏性重建。
5. **教学形态写进数据**：
   - 固定形态：`curriculum_tracks.pedagogy`
   - **一书多形态（推荐）**：`pedagogy_options: ["theory","pseudocode","practice"]`，用户开启规划时选择，写入 `curriculum_enrollments.preferred_pedagogy`
   - **禁止**把同一本书拆成三张 published 卡片

## 标准流程（5 步）

```text
选题骨架 → 写内容包 JSON → validate → import(draft) → 冒烟 → publish
```

| 步骤 | 做什么 | 产出 |
|------|--------|------|
| 1. 选题骨架 | 定 slug、标题、难度、预估小时、节点顺序、每节点目标与前置教程提示词；可选 BookGraph `source_refs` | 大纲 |
| 2. 写内容包 | 按 `curriculum/packs/*.json` schema 落盘（见示例） | 内容包文件 |
| 3. 校验 | `npm run curriculum:validate -- <pack.json>` | 无错误 |
| 4. 导入 draft | `npm run curriculum:import -- <pack.json>`（默认 `status=draft`） | DB 中 draft 轨道 |
| 5. 冒烟后上线 | 打开草稿详情核对节点/前置 → `npm run curriculum:publish -- <slug>` | `status=published`，列表可见 |

回滚：`npm run curriculum:archive -- <slug>`（列表隐藏，报名数据保留）。

## 内容包放哪

```text
curriculum/packs/
  _example.mini-track.json   # schema 示例
  redis-byor-theory.json     # 可版本管理的正式包（可选从 DB 导出）
```

字段要点：

- `track.slug`：稳定主键语义（改 slug 等于新轨）
- `track.pedagogy`：整轨固定形态（可选）
- `track.pedagogy_options`：非空则开启时弹偏好选择（一书一轨）
- `nodes[]`：按 `order_index` 顺序；每节点至少 1 个 `prereqs`
- `prereqs[].topic_prompt`：真正驱动 `/plan` 生成的提示词
- `prereqs[].source_refs`：可选 BookGraph 锚定  
  `{ bookgraph_book_id, title, chapter_titles?, chapter_ids?, note? }`

## 何时才允许改前端

仅当**产品能力**缺失时（例如：管理端编辑器、进度解锁规则、报名配额），才改 `CurriculumPage` / `CurriculumTrackPage` / `curriculumApi`。  
「又有一本新书要开三档规划」→ **只交内容包**，不改页面。

## Agent / 人工检查清单

- [ ] 内容包通过 validate
- [ ] 导入为 draft，未直接 published
- [ ] `/curriculum` **看不到** draft（符合预期）
- [ ] 用 import 的预览 SQL / 或临时 published 在测试环境点开：节点数、前置、生成教程带上 pedagogy
- [ ] BookGraph 书若引用：`source_refs.bookgraph_book_id` 存在；章节标题能对上
- [ ] 正式环境 `curriculum:publish`
- [ ] **未**改 `BookLearningPage` / `splitBookIntoModules` 特例

## 与书籍学习的边界

| | 学习规划 | 书籍学习 |
|--|----------|----------|
| 入口 | `/curriculum` | `/book-learning` |
| 结构 | 管理员编排的节点+前置 | 按 TOC 切模块 |
| 教学档位 | `pedagogy` 字段 / 多条轨道 | 不承载 |
| 上推方式 | 本流程内容包 | 同步书目 + 切章 |

## 相关代码

- 列表/详情：`src/pages/CurriculumPage.tsx`、`CurriculumTrackPage.tsx`
- API：`src/utils/curriculum/curriculumApi.ts`
- 导入脚本：`scripts/curriculum/publish-pack.mjs`
- 迁移：`supabase/migrations/20261117_curriculum_tracks.sql`、`20261118_curriculum_pedagogy.sql`
