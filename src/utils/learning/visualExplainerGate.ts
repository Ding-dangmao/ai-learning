/**
 * Hard gate for VisualLearning-style interactive explainers.
 * Default deny — only mechanism / process / interacting-parts steps qualify.
 */

const MECHANISM_RE =
  /机制|原理|流程|生命周期|状态机|状态迁移|协议|握手|流水线|对象模型|内存|调度|队列|消费|复制|选举|事务|锁|互斥|并发|同步|死锁|广播|临界区|缓存穿透|编译|解析|路由|报文|数据包|握手过程|how\s+.+works|lifecycle|state\s*machine|pipeline|protocol|handshake|object\s+model|scheduler|replication|mutex|deadlock|broadcast/i;

const FORBIDDEN_RE =
  /术语表|安装|配置清单|环境搭建|纯练习|刷题|选择题|填空|API\s*列表|changelog|发布说明|目录|roadmap|安装指南|getting\s+started\s+install/i;

export type VisualEligibility = {
  eligible: boolean;
  reason: string;
};

/**
 * Decide whether a step may even show the "机制讲解" entry (proposals still require confirm).
 */
export function assessVisualExplainerEligibility(input: {
  title?: string | null;
  description?: string | null;
  learningApproach?: string | null;
  pathVisualCount?: number;
  maxPerPath?: number;
}): VisualEligibility {
  const title = String(input.title || "").trim();
  const description = String(input.description || "").trim();
  const text = `${title}\n${description}`;
  const maxPerPath = input.maxPerPath ?? 2;
  const used = input.pathVisualCount ?? 0;

  if (used >= maxPerPath) {
    return { eligible: false, reason: `本教程交互讲解已达上限（${maxPerPath}）` };
  }

  if (!title && !description) {
    return { eligible: false, reason: "缺少步骤主题" };
  }

  if (FORBIDDEN_RE.test(text)) {
    return { eligible: false, reason: "安装/清单/术语类步骤不生成交互讲解" };
  }

  const approach = String(input.learningApproach || "").toLowerCase();
  const approachVisual = approach === "visual" || approach.includes("visual");
  const mechanismHit = MECHANISM_RE.test(text);

  if (!mechanismHit && !approachVisual) {
    return {
      eligible: false,
      reason: "非机制/过程类，且学习方式未选视觉化",
    };
  }

  if (!mechanismHit && approachVisual) {
    // Visual preference alone is not enough without some process signal
    return {
      eligible: false,
      reason: "虽偏好视觉化，但本步不像「过程/部件互动」主题",
    };
  }

  return {
    eligible: true,
    reason: approachVisual
      ? "机制类步骤 + 视觉化偏好"
      : "步骤主题匹配机制/过程模式",
  };
}
