#!/usr/bin/env node
/**
 * Sync redis-byor track.description + node blurbs (学什么 / 前置 / 深度).
 * Run: node scripts/curriculum/sync-redis-overview.mjs
 */
import { spawnSync } from "node:child_process";

const PSQL_URL = process.env.CURRICULUM_PSQL_URL || process.env.STUDY_DATABASE_URL || "";
const DOCKER = process.env.CURRICULUM_PSQL_DOCKER || "";
const PGUSER = process.env.CURRICULUM_PSQL_USER || "postgres";

const STEPS = [
  {
    i: 0,
    title: "Redis 心智模型与从零动机",
    ch: "01. Introduction",
    learn: "Redis 定位与使用场景；从零实现一条服务器的学习路径与目标地图",
    prereq: "基本会用命令行；听说过「客户端-服务器」即可",
    depth: "浅：能看懂「进程收发数据」的直觉即可，不要求网络课成绩",
    focus: "Redis 是什么、为何从零实现、C/C++ 与网络/数据结构学习目标",
  },
  {
    i: 1,
    title: "套接字与 TCP 字节流",
    ch: "02. Socket Programming",
    learn: "TCP 字节流语义；socket API 在编程中的位置；请求-响应如何落在字节流上",
    prereq: "C/C++ 基本语法；知道 IP/端口是什么",
    depth: "中浅：能写函数、看懂指针/结构体字段即可；不必背协议头格式",
    focus: "TCP 字节流、请求-响应、socket 原语与编程视角的网络分层",
  },
  {
    i: 2,
    title: "TCP 服务器与客户端",
    ch: "03. TCP Server and Client",
    learn: "listen/accept/read/write 闭环；sockaddr；本机最小客户端-服务端联调",
    prereq: "上一节点的 socket/TCP 字节流概念",
    depth: "中：能解释「连接」与「字节流」；会编译运行简单 C 程序",
    focus: "监听/接受/读写、sockaddr、系统调用与最小 C/S 通路",
  },
  {
    i: 3,
    title: "请求-响应协议设计",
    ch: "04. Request-Response Protocol",
    learn: "长度前缀协议；粘包/半包处理；读写返回值与协议测试方法",
    prereq: "能跑通最小 TCP echo；理解阻塞读写可能返回部分数据",
    depth: "中：动手改过缓冲读写；理解「一次 read 不等于一条消息」",
    focus: "粘包拆包、长度前缀、读写返回值与协议测试",
  },
  {
    i: 4,
    title: "并发 IO 模型",
    ch: "05. Concurrent IO Models",
    learn: "线程-per-connection 的代价；事件驱动与非阻塞 IO；readiness（poll 等）直觉",
    prereq: "阻塞 C/S 通路；基本线程概念（知道并行不等于更快）",
    depth: "中：不必精通 pthread；需理解「阻塞会卡住整进程」的问题",
    focus: "线程并发局限、事件驱动、非阻塞 IO 与 readiness API",
  },
  {
    i: 5,
    title: "事件循环实现",
    ch: "06. Event Loop / 6b",
    learn: "单线程事件循环结构；连接状态机与缓冲；流水线请求与调试思路",
    prereq: "非阻塞/readiness 概念；长度前缀协议",
    depth: "中偏深：能自己画出「谁在何时可读/可写」；会跟状态机代码",
    focus: "连接状态、缓冲、poll 循环、流水线请求与调试",
  },
  {
    i: 6,
    title: "最小键值服务器",
    ch: "07. Key-Value Server",
    learn: "把事件循环接到命令解析与响应；最小 get/set 语义闭环",
    prereq: "事件循环 + 协议读写稳定",
    depth: "中偏深：能在循环里挂自己的处理函数；熟悉字符串/缓冲区操作",
    focus: "命令解析、处理、序列化响应，串起协议与状态机",
  },
  {
    i: 7,
    title: "哈希表与渐进式扩容",
    ch: "08. Hashtables / 8b",
    learn: "链式哈希表；渐进 rehash；把 dict 接到键值命令",
    prereq: "键值命令通路；链表/数组基础；哈希函数直觉",
    depth: "中偏深：能手写简单链地址哈希；理解均摊与扩容动机即可，不要求证明",
    focus: "链式哈希、侵入式结构、渐进 rehash、get/set/del",
  },
  {
    i: 8,
    title: "序列化与有序结构",
    ch: "09～11 Serialization / AVL / Sorted Set",
    learn: "响应序列化；AVL/平衡树直觉；Sorted Set 接口与按分/按秩查询",
    prereq: "哈希表键值；树/递归遍历基础",
    depth: "中偏深：会画 BST 插入旋转直觉；不要求默写完整 AVL 证明",
    focus: "序列化格式、AVL、有序集合接口与秩查询",
  },
  {
    i: 9,
    title: "定时器、TTL 与线程池",
    ch: "12～14 Timer / TTL / Thread Pool",
    learn: "定时器堆与超时；TTL 过期策略；线程池生产者-消费者模式",
    prereq: "事件循环；堆/优先队列直觉；基本线程安全意识",
    depth: "中偏深：理解「定时事件如何嵌入循环」；线程池只需掌握队列+worker 模型",
    focus: "超时与堆、TTL 过期、生产者-消费者线程池",
  },
];

function lit(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

function overview() {
  const lines = [
    "教材：Build Your Own Redis with C/C++。同一套 01～14 章骨架，共 10 个节点。",
    "开启时选择偏理论 / 伪代码 / 偏实践，只影响教程形态，不改变节点顺序。",
    "",
    "【整体前置】能读写简单 C/C++（函数、结构体、指针读写）、会编译运行本机小程序；网络与并发可从本规划补，不必先修完一门网络课。",
    "",
    "【各节点学什么 · 需要什么前置 · 要多深】",
  ];
  for (const s of STEPS) {
    lines.push(`${s.i + 1}. ${s.title}（教材 ${s.ch}）`);
    lines.push(`   · 学到：${s.learn}`);
    lines.push(`   · 前置：${s.prereq}`);
    lines.push(`   · 深度：${s.depth}`);
  }
  return lines.join("\n");
}

const objective =
  "沿着 Build Your Own Redis，从套接字到 TTL/线程池走完 10 个节点；开启时选择偏理论/伪代码/偏实践。各章所学与前置深度见规划简介。";

const parts = ["BEGIN;"];
parts.push(`UPDATE public.curriculum_tracks SET
  description = ${lit(overview())},
  objective = ${lit(objective)},
  subtitle = ${lit("10 节点对齐教材 01～14；简介含每章所学与前置深度")},
  updated_at = now()
WHERE slug = 'redis-byor';`);

for (const s of STEPS) {
  const description = [
    `教材：${s.ch}。`,
    `学到：${s.learn}`,
    `前置：${s.prereq}`,
    `深度：${s.depth}`,
  ].join("\n");
  const tip = `焦点：${s.focus}`;
  const nodeObjective = `完成本节点后，应能说明或实践：「${s.learn}」。`;
  parts.push(`UPDATE public.curriculum_nodes n
SET title = ${lit(s.title)},
    description = ${lit(description)},
    tip = ${lit(tip)},
    objective = ${lit(nodeObjective)},
    updated_at = now()
FROM public.curriculum_tracks t
WHERE n.track_id = t.id AND t.slug = 'redis-byor' AND n.order_index = ${s.i};`);
}
parts.push("COMMIT;");

const sql = parts.join("\n");
function psqlCommand() {
  if (PSQL_URL) return { cmd: "psql", args: [PSQL_URL, "-v", "ON_ERROR_STOP=1"] };
  if (DOCKER) {
    return {
      cmd: "docker",
      args: ["exec", "-i", DOCKER, "psql", "-U", PGUSER, "-v", "ON_ERROR_STOP=1"],
    };
  }
  console.error(
    "需要 CURRICULUM_PSQL_URL（或 STUDY_DATABASE_URL / CURRICULUM_PSQL_DOCKER）指向 topc_learn 库",
  );
  process.exit(1);
}

const { cmd, args } = psqlCommand();
const r = spawnSync(cmd, args, { input: sql, encoding: "utf8" });
process.stdout.write(r.stdout || "");
process.stderr.write(r.stderr || "");
if (r.status !== 0) process.exit(r.status || 1);
console.log("Synced redis-byor overview + node blurbs.");
