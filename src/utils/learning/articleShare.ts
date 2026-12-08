import { loadStoredSession } from "@/integrations/topc-auth/client";
import {
  readStoredReadingFont,
  type ReadingFontPrefs,
} from "@/hooks/content/useReadingFont";

export type SharedTutorialStep = {
  id: string;
  title: string;
  summary?: string;
  content: string;
  order_index: number;
};

export type SharedTutorial = {
  token: string;
  path_id: string;
  topic: string;
  path_title?: string | null;
  preferences?: Record<string, string | null | undefined>;
  reading_style: ReadingFontPrefs;
  steps: SharedTutorialStep[];
  code_language?: string | null;
};

function studyApiBase(): string {
  return "/study-api";
}

/** Rewrite private bookgraph image URLs to the public share image proxy. */
export function rewriteContentImagesForShare(
  markdown: string,
  token: string,
): string {
  if (!markdown || !token) return markdown;
  return markdown
    .replace(
      /(?:\/study-api)?\/bookgraph\/books\/([0-9a-f-]{36})\/images\/([0-9a-f-]{36})/gi,
      `/study-api/share/tutorials/${token}/images/$1/$2`,
    )
    .replace(
      /\/api\/books\/([0-9a-f-]{36})\/images\/([0-9a-f-]{36})/gi,
      `/study-api/share/tutorials/${token}/images/$1/$2`,
    );
}

function normalizeTutorial(raw: any): SharedTutorial {
  const steps: SharedTutorialStep[] = Array.isArray(raw?.steps)
    ? raw.steps.map((s: any) => ({
        id: String(s.id),
        title: String(s.title || "步骤"),
        summary: s.summary ? String(s.summary) : undefined,
        content: String(s.content || ""),
        order_index: Number(s.order_index || 0),
      }))
    : raw?.content
      ? [
          {
            id: String(raw.step_id || "step"),
            title: String(raw.title || "文章"),
            content: String(raw.content || ""),
            order_index: Number(raw.order_index || 0),
          },
        ]
      : [];
  return {
    token: String(raw.token || ""),
    path_id: String(raw.path_id || ""),
    topic: String(raw.topic || ""),
    path_title: raw.path_title ?? null,
    preferences: raw.preferences || {},
    reading_style: {
      family: raw.reading_style?.family || "sans",
      size: raw.reading_style?.size || "md",
      lineHeight: raw.reading_style?.lineHeight || "normal",
      paper: raw.reading_style?.paper || "paper",
    },
    steps,
    code_language: raw.code_language ?? null,
  };
}

export async function fetchSharedTutorial(token: string): Promise<SharedTutorial> {
  const tryUrls = [
    `${studyApiBase()}/share/tutorials/${encodeURIComponent(token)}`,
    `${studyApiBase()}/share/articles/${encodeURIComponent(token)}`,
  ];
  let lastStatus = 0;
  for (const url of tryUrls) {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    lastStatus = res.status;
    if (res.status === 410) throw new Error("分享已失效");
    if (res.ok) return normalizeTutorial(await res.json());
  }
  if (lastStatus === 404) throw new Error("分享不存在或教程未生成");
  throw new Error(`加载失败 (${lastStatus})`);
}

export async function createTutorialShare(
  pathId: string,
  readingStyle?: ReadingFontPrefs | null,
): Promise<{ token: string; url_path: string; shareUrl: string }> {
  const access = loadStoredSession()?.access_token;
  if (!access) throw new Error("请先登录");
  const style = readingStyle || readStoredReadingFont();
  const res = await fetch(`${studyApiBase()}/share/tutorials`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${access}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ path_id: pathId, reading_style: style }),
  });
  if (!res.ok) {
    let detail = `创建失败 (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  const data = (await res.json()) as { token: string; url_path: string };
  return {
    ...data,
    shareUrl: `${window.location.origin}${data.url_path}`,
  };
}
