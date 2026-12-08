import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/auth";

export type ArchiveTimelineRow = {
  t: string;
  e: string;
  odd: boolean;
  source: "live" | "sample";
};

const FALLBACK: ArchiveTimelineRow[] = [
  { t: "09:12", e: "打开学习教程。", odd: false, source: "sample" },
  { t: "09:24", e: "完成第一个知识点。", odd: false, source: "sample" },
  { t: "10:36", e: "查询一道数学题。", odd: false, source: "sample" },
  { t: "11:08", e: "重新阅读错题。", odd: false, source: "sample" },
  { t: "14:20", e: "开始新的学习任务。", odd: false, source: "sample" },
  { t: "18:45", e: "暂停学习。", odd: false, source: "sample" },
  { t: "22:16", e: "又回到了这道题。", odd: true, source: "sample" },
  { t: "23:42", e: "今天的计划尚未完成。", odd: true, source: "sample" },
  { t: "00:08", e: "页面仍然打开。", odd: true, source: "sample" },
  { t: "02:31", e: "这道题似乎还没有被遗忘。", odd: true, source: "sample" },
  { t: "03:14", e: "确认学习者是否仍然存在。", odd: true, source: "sample" },
  { t: "03:17", e: "我们没有休息。", odd: true, source: "sample" },
];

function fmtTime(iso: string) {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "--:--";
  }
}

function pageLabel(pageKey: string, routePath: string) {
  const key = (pageKey || "").toLowerCase();
  if (key.includes("tutorial") || key.includes("content")) return "打开教程内容";
  if (key.includes("plan")) return "查看学习计划";
  if (key.includes("project")) return "进入项目列表";
  if (key.includes("book")) return "打开书籍学习";
  if (key.includes("home")) return "回到主页";
  if (key.includes("community")) return "浏览社区";
  if (routePath.includes("/content")) return "打开教程内容";
  if (routePath.includes("/plan")) return "查看学习计划";
  return `访问 ${routePath || pageKey || "未知页面"}`;
}

export type ArchiveLearnerActivity = {
  rows: ArchiveTimelineRow[];
  fromDb: boolean;
  recentTopics: string[];
  sessionCount: number;
  totalActiveSeconds: number;
};

export function useArchiveLearnerActivity(enabled: boolean): ArchiveLearnerActivity {
  const { user } = useAuth();
  const [state, setState] = useState<ArchiveLearnerActivity>({
    rows: FALLBACK,
    fromDb: false,
    recentTopics: [],
    sessionCount: 0,
    totalActiveSeconds: 0,
  });

  useEffect(() => {
    if (!enabled || !user?.id) {
      setState({
        rows: FALLBACK,
        fromDb: false,
        recentTopics: [],
        sessionCount: 0,
        totalActiveSeconds: 0,
      });
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const [trajRes, sessRes, pathsRes] = await Promise.all([
          supabase
            .from("user_activity_trajectory")
            .select(
              "opened_at, page_key, route_path, active_seconds, engagement_label, path_id",
            )
            .eq("user_id", user.id)
            .order("opened_at", { ascending: false })
            .limit(18),
          supabase
            .from("learning_sessions")
            .select("started_at, duration_seconds, path_id, step_id, interactions_count")
            .eq("user_id", user.id)
            .order("started_at", { ascending: false })
            .limit(12),
          supabase
            .from("learning_paths")
            .select("id, title, topic")
            .eq("user_id", user.id)
            .order("updated_at", { ascending: false })
            .limit(8),
        ]);

        if (cancelled) return;

        const pathMap = new Map<string, string>();
        for (const p of pathsRes.data || []) {
          const title = (p as { title?: string; topic?: string }).title ||
            (p as { topic?: string }).topic;
          if (p.id && title) pathMap.set(p.id, title);
        }

        type Stamp = { at: number; row: ArchiveTimelineRow };
        const stamped: Stamp[] = [];
        for (const s of sessRes.data || []) {
          const title = s.path_id ? pathMap.get(s.path_id) : null;
          const dur = s.duration_seconds ?? 0;
          stamped.push({
            at: new Date(s.started_at).getTime(),
            row: {
              t: fmtTime(s.started_at),
              e: title
                ? `开始学习「${title}」${dur > 0 ? ` · ${dur}s` : ""}`
                : `开始学习会话${dur > 0 ? ` · ${dur}s` : ""}`,
              odd: false,
              source: "live",
            },
          });
        }
        for (const row of trajRes.data || []) {
          const title = row.path_id ? pathMap.get(row.path_id) : null;
          const base = pageLabel(row.page_key, row.route_path);
          const active = row.active_seconds || 0;
          stamped.push({
            at: new Date(row.opened_at).getTime(),
            row: {
              t: fmtTime(row.opened_at),
              e: title
                ? `${base}「${title}」${active > 0 ? ` · 活跃 ${active}s` : ""}`
                : `${base}${active > 0 ? ` · 活跃 ${active}s` : ""}`,
              odd: false,
              source: "live",
            },
          });
        }
        stamped.sort((a, b) => a.at - b.at);
        const chronological = stamped.map((s) => s.row).slice(-14);

        // Append quiet archive coda when we have live data
        if (chronological.length > 0) {
          chronological.push(
            {
              t: "03:14",
              e: "确认学习者是否仍然存在。",
              odd: true,
              source: "sample",
            },
            {
              t: "03:17",
              e: "我们没有休息。",
              odd: true,
              source: "sample",
            },
          );
        }

        const topics = [...pathMap.values()].slice(0, 5);
        const totalActive = (trajRes.data || []).reduce(
          (n, r) => n + (r.active_seconds || 0),
          0,
        );

        if (chronological.length >= 2) {
          setState({
            rows: chronological,
            fromDb: true,
            recentTopics: topics,
            sessionCount: (sessRes.data || []).length,
            totalActiveSeconds: totalActive,
          });
        } else {
          setState({
            rows: FALLBACK,
            fromDb: false,
            recentTopics: topics,
            sessionCount: (sessRes.data || []).length,
            totalActiveSeconds: totalActive,
          });
        }
      } catch {
        if (!cancelled) {
          setState({
            rows: FALLBACK,
            fromDb: false,
            recentTopics: [],
            sessionCount: 0,
            totalActiveSeconds: 0,
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, user?.id]);

  return state;
}
