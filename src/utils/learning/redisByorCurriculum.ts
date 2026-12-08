/**
 * Build Your Own Redis — three teaching tracks over the same chapter spine.
 * Used by book-learning auto-split + plan/content prompt shaping.
 */

import type { TocChapter } from "@/integrations/bookgraph/client";
import type { BookModuleSpec } from "./splitBookIntoModules";

export type RedisTrackId = "theory" | "pseudocode" | "practice";

export type RedisStepBlueprint = {
  index: number;
  title: string;
  /** Substrings matched against TOC titles (level-1 preferred). */
  chapterMatchers: string[];
  focus: string;
  /** What the learner gains in this node. */
  learn: string;
  /** Prerequisite topics before this node. */
  prereq: string;
  /** How deep those prereqs need to be. */
  prereqDepth: string;
};

export const REDIS_TRACKS: Array<{
  id: RedisTrackId;
  labelZh: string;
  labelEn: string;
  blurbZh: string;
}> = [
  {
    id: "theory",
    labelZh: "偏理论",
    labelEn: "Theory",
    blurbZh: "讲清网络/并发/数据结构原理与取舍，少写可运行代码",
  },
  {
    id: "pseudocode",
    labelZh: "伪代码",
    labelEn: "Pseudocode",
    blurbZh: "用结构化伪代码讲清算法与协议流程，语言无关",
  },
  {
    id: "practice",
    labelZh: "偏实践",
    labelEn: "Practice",
    blurbZh: "跟教材 C/C++ listing 动手实现，强调可编译片段与练习",
  },
];

/** Fixed 10-step spine aligned to BYOR chapters. */
export const REDIS_BYOR_STEPS: RedisStepBlueprint[] = [
  {
    index: 1,
    title: "Redis 心智模型与从零动机",
    chapterMatchers: ["01. Introduction", "Introduction"],
    focus: "Redis 是什么、为何从零实现、C/C++ 与网络/数据结构学习目标",
    learn: "Redis 定位与使用场景；从零实现一条服务器的学习路径与目标地图",
    prereq: "基本会用命令行；听说过「客户端-服务器」即可",
    prereqDepth: "浅：能看懂「进程收发数据」的直觉即可，不要求网络课成绩",
  },
  {
    index: 2,
    title: "套接字与 TCP 字节流",
    chapterMatchers: ["02. Socket Programming"],
    focus: "TCP 字节流、请求-响应、socket 原语与编程视角的网络分层",
    learn: "TCP 字节流语义；socket API 在编程中的位置；请求-响应如何落在字节流上",
    prereq: "C/C++ 基本语法；知道 IP/端口是什么",
    prereqDepth: "中浅：能写函数、看懂指针/结构体字段即可；不必背协议头格式",
  },
  {
    index: 3,
    title: "TCP 服务器与客户端",
    chapterMatchers: ["03. TCP Server and Client"],
    focus: "监听/接受/读写、sockaddr、系统调用与最小 C/S 通路",
    learn: "listen/accept/read/write 闭环；sockaddr；本机最小客户端-服务端联调",
    prereq: "上一节点的 socket/TCP 字节流概念",
    prereqDepth: "中：能解释「连接」与「字节流」；会编译运行简单 C 程序",
  },
  {
    index: 4,
    title: "请求-响应协议设计",
    chapterMatchers: ["04. Request-Response Protocol"],
    focus: "粘包拆包、长度前缀、读写返回值与协议测试",
    learn: "长度前缀协议；粘包/半包处理；读写返回值与协议测试方法",
    prereq: "能跑通最小 TCP echo；理解阻塞读写可能返回部分数据",
    prereqDepth: "中：动手改过缓冲读写；理解「一次 read 不等于一条消息」",
  },
  {
    index: 5,
    title: "并发 IO 模型",
    chapterMatchers: ["05. Concurrent IO Models"],
    focus: "线程并发局限、事件驱动、非阻塞 IO 与 readiness API",
    learn: "线程-per-connection 的代价；事件驱动与非阻塞 IO；readiness（poll 等）直觉",
    prereq: "阻塞 C/S 通路；基本线程概念（知道并行不等于更快）",
    prereqDepth: "中：不必精通 pthread；需理解「阻塞会卡住整进程」的问题",
  },
  {
    index: 6,
    title: "事件循环实现",
    chapterMatchers: ["06. Event Loop", "6b. Event Loop"],
    focus: "连接状态、缓冲、poll 循环、流水线请求与调试",
    learn: "单线程事件循环结构；连接状态机与缓冲；流水线请求与调试思路",
    prereq: "非阻塞/readiness 概念；长度前缀协议",
    prereqDepth: "中偏深：能自己画出「谁在何时可读/可写」；会跟状态机代码",
  },
  {
    index: 7,
    title: "最小键值服务器",
    chapterMatchers: ["07. Key-Value Server"],
    focus: "命令解析、处理、序列化响应，串起协议与状态机",
    learn: "把事件循环接到命令解析与响应；最小 get/set 语义闭环",
    prereq: "事件循环 + 协议读写稳定",
    prereqDepth: "中偏深：能在循环里挂自己的处理函数；熟悉字符串/缓冲区操作",
  },
  {
    index: 8,
    title: "哈希表与渐进式扩容",
    chapterMatchers: ["08. Hashtables", "8b. Hashtables"],
    focus: "链式哈希、侵入式结构、渐进 rehash、get/set/del",
    learn: "链式哈希表；渐进 rehash；把 dict 接到键值命令",
    prereq: "键值命令通路；链表/数组基础；哈希函数直觉",
    prereqDepth: "中偏深：能手写简单链地址哈希；理解均摊与扩容动机即可，不要求证明",
  },
  {
    index: 9,
    title: "序列化与有序结构",
    chapterMatchers: [
      "09. Data Serialization",
      "10. Balanced Binary Tree",
      "11. Sorted Set",
    ],
    focus: "序列化格式、AVL、有序集合接口与秩查询",
    learn: "响应序列化；AVL/平衡树直觉；Sorted Set 接口与按分/按秩查询",
    prereq: "哈希表键值；树/递归遍历基础",
    prereqDepth: "中偏深：会画 BST 插入旋转直觉；不要求默写完整 AVL 证明",
  },
  {
    index: 10,
    title: "定时器、TTL 与线程池",
    chapterMatchers: [
      "12. Timer and Timeout",
      "13. Cache Expiration with TTL",
      "14. Thread Pool",
    ],
    focus: "超时与堆、TTL 过期、生产者-消费者线程池",
    learn: "定时器堆与超时；TTL 过期策略；线程池生产者-消费者模式",
    prereq: "事件循环；堆/优先队列直觉；基本线程安全意识",
    prereqDepth: "中偏深：理解「定时事件如何嵌入循环」；线程池只需掌握队列+worker 模型",
  },
];

/** Overview text for curriculum track.description / 规划简介. */
export function buildRedisTrackOverviewDescription(): string {
  const header = [
    "教材：Build Your Own Redis with C/C++。同一套 01～14 章骨架，共 10 个节点。",
    "开启时选择偏理论 / 伪代码 / 偏实践，只影响教程形态，不改变节点顺序。",
    "",
    "【整体前置】能读写简单 C/C++（函数、结构体、指针读写）、会编译运行本机小程序；网络与并发可从本规划补，不必先修完一门网络课。",
    "",
    "【各节点学什么 · 需要什么前置 · 要多深】",
  ];
  const body = REDIS_BYOR_STEPS.map((s) => {
    const ch = s.chapterMatchers.filter((m) => /^\d/.test(m)).join(" / ");
    return [
      `${s.index}. ${s.title}${ch ? `（教材 ${ch}）` : ""}`,
      `   · 学到：${s.learn}`,
      `   · 前置：${s.prereq}`,
      `   · 深度：${s.prereqDepth}`,
    ].join("\n");
  });
  return [...header, ...body].join("\n");
}

export function redisStepNodeBlurb(step: RedisStepBlueprint): {
  description: string;
  tip: string;
  objective: string;
} {
  const ch = step.chapterMatchers.filter((m) => /^\d/.test(m)).join(" / ");
  return {
    description: [
      ch ? `教材：${ch}。` : "",
      `学到：${step.learn}`,
      `前置：${step.prereq}`,
      `深度：${step.prereqDepth}`,
    ]
      .filter(Boolean)
      .join("\n"),
    tip: `焦点：${step.focus}`,
    objective: `完成本节点后，应能说明或实践：「${step.learn}」。`,
  };
}

export function isBuildYourOwnRedisBook(title?: string | null): boolean {
  const t = (title || "").toLowerCase();
  return (
    t.includes("redis") &&
    (t.includes("build") ||
      t.includes("own") ||
      t.includes("byor") ||
      t.includes("chaptered") ||
      t.includes("从零") ||
      t.includes("构建"))
  );
}

export function detectTrackFromModuleTitle(
  title?: string | null,
): RedisTrackId | null {
  const t = title || "";
  if (t.includes("偏理论") || /^theory\b/i.test(t)) return "theory";
  if (t.includes("伪代码") || /pseudocode/i.test(t)) return "pseudocode";
  if (t.includes("偏实践") || /practice/i.test(t)) return "practice";
  return null;
}

/** Prefer DB pedagogy column; fall back to slug / title heuristics. */
export function detectTrackFromCurriculumMeta(meta?: {
  pedagogy?: string | null;
  slug?: string | null;
  title?: string | null;
}): RedisTrackId | null {
  const p = (meta?.pedagogy || "").toLowerCase();
  if (p === "theory" || p === "pseudocode" || p === "practice") {
    return p;
  }
  return (
    detectTrackFromCurriculumSlug(meta?.slug) ||
    detectTrackFromModuleTitle(meta?.title)
  );
}

/** Curriculum track slug → pedagogy id (学习规划三档). */
export function detectTrackFromCurriculumSlug(
  slug?: string | null,
): RedisTrackId | null {
  const s = (slug || "").toLowerCase();
  if (!s) return null;
  if (s.includes("theory") || s.endsWith("-theory")) return "theory";
  if (s.includes("pseudocode") || s.includes("pseudo")) return "pseudocode";
  if (s.includes("practice")) return "practice";
  return detectTrackFromModuleTitle(slug);
}

function flattenToc(toc: TocChapter[]): TocChapter[] {
  const out: TocChapter[] = [];
  const walk = (nodes: TocChapter[]) => {
    for (const n of nodes || []) {
      out.push(n);
      if (n.children?.length) walk(n.children);
    }
  };
  walk(toc);
  return out;
}

/** Prefer numbered level-1 BYOR chapters; fall back to matcher hits. */
export function pickRedisChapters(toc: TocChapter[]): TocChapter[] {
  const flat = flattenToc(toc);
  const numbered = flat.filter(
    (c) =>
      (c.level ?? 1) <= 1 &&
      /^(0?\d+|6b|8b)\.\s/i.test((c.title || "").trim()),
  );
  if (numbered.length >= 8) return numbered;

  const matched: TocChapter[] = [];
  const seen = new Set<string>();
  for (const step of REDIS_BYOR_STEPS) {
    for (const m of step.chapterMatchers) {
      const hit = flat.find(
        (c) =>
          (c.title || "").includes(m) &&
          !seen.has(c.id) &&
          (c.level ?? 1) <= 2,
      );
      if (hit) {
        seen.add(hit.id);
        matched.push(hit);
      }
    }
  }
  return matched.length ? matched : flat.filter((c) => (c.level ?? 1) <= 1).slice(0, 20);
}

export function splitRedisIntoTrackModules(toc: TocChapter[]): BookModuleSpec[] {
  const chapters = pickRedisChapters(toc);
  if (!chapters.length) return [];
  const ids = chapters.map((c) => c.id);
  const titles = chapters.map((c) => c.title);
  return REDIS_TRACKS.map((track) => ({
    title: `${track.labelZh} · 从零构建 Redis`,
    chapter_ids: ids,
    chapter_titles: titles,
  }));
}

export function trackPreferenceDefaults(
  track: RedisTrackId,
): Record<string, string> {
  switch (track) {
    case "theory":
      return {
        content_style: "technical",
        preferred_examples: "theoretical",
        learning_approach: "conceptual",
        content_complexity: "balanced",
        content_length: "standard",
      };
    case "pseudocode":
      return {
        content_style: "technical",
        preferred_examples: "mixed",
        learning_approach: "hands-on",
        code_language: "auto",
        content_complexity: "balanced",
        content_length: "detailed",
      };
    case "practice":
      return {
        content_style: "practical",
        preferred_examples: "code-focused",
        learning_approach: "hands-on",
        code_language: "c",
        content_complexity: "balanced",
        content_length: "detailed",
      };
  }
}

/**
 * Merge user prefs with curriculum-track tutorial prefs (first claim / new path).
 * Priority: user selection < tutorial/track specials (track wins on conflict).
 */
export function mergeTrackPreferences(
  track: RedisTrackId | null | undefined,
  userPrefs?: Record<string, unknown> | null,
): Record<string, unknown> {
  const tutorial = track ? trackPreferenceDefaults(track) : {};
  return { ...(userPrefs || {}), ...tutorial };
}

/**
 * Book-project rebuild: right-panel prefs are authoritative.
 * Track defaults only fill keys the panel left empty.
 */
export function mergeRebuildPreferences(
  track: RedisTrackId | null | undefined,
  panelPrefs?: Record<string, unknown> | null,
): Record<string, unknown> {
  const tutorial = track ? trackPreferenceDefaults(track) : {};
  return { ...tutorial, ...(panelPrefs || {}) };
}

function stepOutlineText(): string {
  return REDIS_BYOR_STEPS.map(
    (s) =>
      `${s.index}. 「${s.title}」← 教材：${s.chapterMatchers.join(" / ")}；焦点：${s.focus}`,
  ).join("\n");
}

export function buildRedisTrackPrompt(track: RedisTrackId): string {
  const trackMeta = REDIS_TRACKS.find((t) => t.id === track)!;
  const styleBlock =
    track === "theory"
      ? `教学形态：偏理论。
- 以概念、机制、复杂度与设计取舍为主。
- 可用短示意，但不要大段可运行 C/C++；禁止堆砌无关代码。
- 每步讲清「为什么这样设计」与常见误区。`
      : track === "pseudocode"
        ? `教学形态：伪代码。
- 用清晰伪代码 / 结构化步骤描述协议与算法（可 \`\`\`pseudo 或 \`\`\`text）。
- 对照教材思想，但不强求可编译；变量与控制流要完整。
- 每步至少 1 个伪代码块，说明输入/输出与不变量。`
        : `教学形态：偏实践。
- 跟随教材 C/C++ listing，优先引用知识储备中的「教材代码摘录」。
- 输出 Markdown fenced code（语言 c 或 cpp）；说明如何编译/试验。
- 每步至少 1 个可动手片段 + 1 个小练习；禁止编造未在教材出现的 API。`;

  return `请按《Build Your Own Redis with C/C++》设计一条 10 步学习路径（档位：${trackMeta.labelZh}）。

${styleBlock}

【必须遵循的步骤骨架 — 标题可微调措辞，但主题与教材章节对应不可乱序/合并乱跳】
${stepOutlineText()}

要求：
1. 正好 10 步，顺序与上表一致；每步 description 写清对应教材章节与本步独特收获。
2. 规划主导本档教学形态；教材知识储备用于术语与范围锚定。
3. 若另有学习者个人偏好（风格/长度/复杂度），在不破坏本档形态的前提下吸收。`;
}

export function redisTrackPlanSystemNote(track: RedisTrackId): string {
  if (track === "theory") {
    return "Curriculum track=theory: emphasize concepts and tradeoffs; avoid large runnable listings in step descriptions.";
  }
  if (track === "pseudocode") {
    return "Curriculum track=pseudocode: each step should be teachable via structured pseudocode algorithms.";
  }
  return "Curriculum track=practice: each step should be implementable with C/C++ examples grounded in the textbook.";
}

export function redisTrackContentSystemNote(track: RedisTrackId): string {
  if (track === "theory") {
    return `Track=theory: write conceptual tutorial Markdown. Prefer diagrams-in-prose, complexity, and design rationale. Do not dump long C/C++ programs; short fragments only if essential.`;
  }
  if (track === "pseudocode") {
    return `Track=pseudocode: write tutorial Markdown with at least one fenced pseudocode/algorithm block. Keep language-agnostic; map clearly to textbook ideas.`;
  }
  return `Track=practice: write hands-on tutorial Markdown with at least one fenced C/C++ code block. Prefer textbook code excerpts when provided; include a small exercise.`;
}
