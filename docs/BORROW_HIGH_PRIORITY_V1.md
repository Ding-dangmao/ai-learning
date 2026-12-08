# 高优先级借鉴 v1：VisualLearning / 划词小导师 / 步内小测

> 状态：设计定稿后落地。目标是补「讲机制 / 解卡点 / 验理解」，**禁止**无脑为每步生成交互可视化。  
> 对照来源：`VisualLearning.Skill`、DeepTutor Little Tutor、OpenMAIC quiz（仅 formative，非整堂课）。

---

## 0. 原则

1. **默认可回退**：每项用 feature flag / 内容标记隔离；关掉后正文仍是普通 Markdown。
2. **不抢主流程**：大纲确认 → 正文生成主链不变；三项都是正文层增强。
3. **VisualLearning 必须过闸门**：只有「有过程/有部件互动」的步骤才允许生成 walkthrough/explorer。
4. **复用现有能力**：划词走 SelectionAsk；批改尽量接 `evaluate-assessment` / 轻量 edge；不引入 OpenMAIC 课堂引擎。

---

## 1. VisualLearning（受限）

### 1.1 解决什么问题

长文 + mental model 静图难以讲清「系统如何动起来」。借鉴：先提案与来源，再产出可 scrub 的 walkthrough 或可玩 explorer。

### 1.2 场景闸门（硬规则）

**默认：不生成交互可视化。** 同时满足下列条件才允许：

| # | 条件 | 说明 |
|---|------|------|
| A | 步骤主题含「机制 / 流程 / 状态迁移 / 协议握手 / 数据路径 / 对象生命周期 / 队列消费 / 编译流水线」等 **过程或互动部件** | 纯定义、清单、配置步骤 → **禁止** |
| B | `learning_approach` 为 `visual` **或** 步骤被分类器标为 `visual_eligible=true` | 用户未选视觉化且分类器否决 → **禁止** |
| C | 每条教程（`path_id`）最多 **2** 个交互块；优先放在「核心机制」步 | 防全篇刷动画 |
| D | 生成前必须有 **2～3 个讲法提案 + 可核对来源列表**；用户未选方案则 **不生成** HTML | 与 Skill「Proposal first」一致 |
| E | 输出必须带页内 `Sources`；简化处标注；无来源的断言不得做成动画「事实」 | 准确率优先 |

**明确禁止场景（举例）**

- 术语表、安装步骤、纯 API 罗列、纯刷题说明  
- 「概念对比表」用表格/Markdown 即可  
- 已有足够代码块演示、再套一层仿真无增量信息  
- brief 篇幅且步骤 < 200 字目标时，优先文字，不插重交互  

### 1.3 产物形态

- 正文 Markdown 中嵌入单一安全块，例如：

```markdown
:::visual-explainer
{"format":"walkthrough"|"explorer","proposal_id":"...","title":"...","sources":[...],"html":"..."}
:::
```

- 前端用沙箱 iframe（`sandbox="allow-scripts"`，无同域 cookie）渲染自包含 HTML。  
- 失败/关闭 flag 时：只显示标题 + Sources 列表 + 「交互讲解已关闭」占位。

### 1.4 生成流水线（逐步）

1. 正文生成后（或并行二次调用）跑 **eligibility 分类**（规则 + 轻量 LLM JSON）。  
2. 若 eligible 且未超 path 配额 → 生成 **proposals（2～3）+ sources**，写入 `learning_steps.metadata.visual_proposals`（或 path 级表）。  
3. 用户在步骤上点「选用方案并生成讲解」→ 才生成 HTML 写入 visual-explainer 块。  
4. **禁止**在无人确认时自动灌 HTML。

### 1.5 Feature flag

`VITE_ENABLE_VISUAL_EXPLAINER=true`（默认生产可先 false，或仅对内部用户开）。

---

## 2. 划词小导师（强化现有 SelectionAsk）

### 2.1 解决什么问题

读中途对「这一句」卡住；需要就地追问，不离开步骤。

### 2.2 相对现状

已有：划词、SelectionAskPanel、额度、持久化选区。  
v1 增强（借鉴 Little Tutor，不新造聊天产品）：

| 增强 | 作用 |
|------|------|
| 默认追问芯片 | 「用更简单的话」「举个例子」「和上一步关系」「出一道小题验我」 |
| 系统提示绑定 | 强制紧扣选中原文 + 当前 step 标题；禁止跑题成整课重讲 |
| 面板文案 | 「小导师」命名与短引导，降低「又是一个 AI 聊天」感 |
| 可选：答完建议 1 道微型自测句 | 为步内小测/错题铺垫（不作强制） |

### 2.3 不做

- 不拆第二套 tutor 后端  
- 不在未划词时自动弹窗  

### 2.4 Feature flag

划词已存在；增强用 `VITE_LITTLE_TUTOR_CHIPS=true`（默认 true，可关回旧面板）。

---

## 3. 步内小测 + 即时批改

### 3.1 解决什么问题

形成性反馈：学完一小块马上验，避免错概念带到下一步。与教程级 TutorialAssessment（阶段/收束）互补。

### 3.2 产物形态

```markdown
:::inline-quiz
{
  "id": "q_...",
  "prompt": "...",
  "type": "single"|"multi"|"short",
  "options": [{"id":"a","text":"..."}, ...],
  "answer": ["a"],
  "explanation": "..."
}
:::
```

- 每步 **0～2** 题；仅当步骤有「可检验的概念/操作结果」时生成。  
- 前端卡片：作答 → 本地对客观题即时判分；短答调轻量批改（可复用 evaluate 思路或同 edge 小接口）。  
- 结果写入 `learning_events`（如 `question_answered`）+ 可选 `behavior_logs`。

### 3.3 与 TutorialAssessment 关系

| | 步内小测 | TutorialAssessment |
|--|----------|-------------------|
| 时机 | 步骤内 | 教程早/晚期面板 |
| 题量 | 1～2 | 多题阶段 |
| 目的 | formative | 阶段性掌握 |

### 3.4 生成闸门

- 非纯叙事过渡步才出题。  
- `content_length=brief` 时最多 1 题。  
- Feature flag：`VITE_ENABLE_INLINE_QUIZ=true`。

---

## 4. 落地顺序

1. **文档与 flag**（本文件）  
2. **划词小导师芯片**（最快、风险低）  
3. **步内小测块 + 渲染 + 客观题本地批改**  
4. **VisualLearning：分类闸门 + 提案 UI + 选用后生成 + iframe 渲染**（最重，最后）

---

## 5. 做完后如何评估「要不要回退」

### 5.0 落地后自评（实现完成时）

| 项 | 建议 | 理由 |
|----|------|------|
| 大纲页**成本预估** | **保留** | 确认前透明，不改生成语义 |
| 大纲页「精简/标准/加深」 | **可先观察 1～2 周；易与「内容长度」混淆则只撤方案芯片** | 改的是步数结构，不是篇幅；误触会立刻重构大纲 |
| Visual explainer | **默认 flag=false，按需打开** | 已闸门；未开 flag 等于回退 |
| 步内小测 | **默认开，可 flag 关** | 客观题本地批改，风险低 |
| 小导师芯片 | **默认开** | 只是 SelectionAsk UX，可独立关 |

### 5.1 回退对象

| 项 | 回退方式 | 建议回退条件 |
|----|----------|--------------|
| 大纲页「精简/标准/加深」方案芯片 | 去掉 `PlanConfirmSummary` 方案行，保留成本预估 | 与开头「内容长度」持续被投诉冲突；或点击后常误触发重构 |
| Visual explainer | flag off；忽略 `:::visual-explainer` | 合格率低、无来源、或非机制步仍大量出现 |
| 步内小测 | flag off；忽略 `:::inline-quiz` | 打断阅读、正确率噪声大、批改差 |
| 小导师芯片 | flag off | 无人点或额度被刷 |

### 5.2 健康信号（定性 v1）

- Visual：eligible 步占比应 **≪ 30%**；每 path ≤ 2 块；提案未确认不得出现 HTML。  
- 小测：有作答的步骤完成率不降；错题有解析。  
- 划词：选区追问仍走原额度；芯片点击有使用。

### 5.3 与「大纲确认预估」关系

**成本预估卡建议保留**（确认前透明）。  
**精简/标准/加深** 若与定制弹窗「内容长度」混淆，评估后可只留预估、撤回方案芯片——属产品层回退，不影响本三件套。

---

## 6. 验收清单（v1）

- [ ] 非机制步骤：无 visual 提案入口、无自动 HTML  
- [ ] 机制步骤：先提案+来源，确认后才有 walkthrough/explorer  
- [ ] 划词面板有追问芯片且回答贴选区  
- [ ] 步内题可作答、客观题即时反馈、可关闭  
- [ ] 三个 flag 均可独立关闭且页面不崩  

---

## 7. 非目标（本 v1 明确不做）

- OpenMAIC 多智能体课堂 / 白板 / PPT 导出  
- DeepTutor 全量 Memory Graph / 多引擎 RAG  
- 为每一步无脑生成 VisualLearning  
- 替代 TutorialAssessment 的大考  
