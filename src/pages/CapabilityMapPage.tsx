import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { topcFunctionHeaders } from "@/utils/learning/dailyArticleQuota";
import { useAuth } from "@/hooks/auth";
import { UserNav } from "@/components/navigation/UserNav";

type CapNode = {
  id: string;
  parent_id?: string | null;
  name: string;
  slug: string;
  description?: string | null;
  tree_level: number;
  level: string;
  level_num: number;
  level_label: string;
  mastery_score: number;
  confidence: number;
  evidence_count: number;
  weak_keys: string[];
  mapped_keys: string[];
  last_assessed_at?: string | null;
  evidence?: any[];
  children?: CapNode[];
};

function levelColor(n: number) {
  if (n <= 0) return "bg-slate-200 text-slate-600";
  if (n === 1) return "bg-sky-100 text-sky-800";
  if (n === 2) return "bg-teal-100 text-teal-800";
  if (n === 3) return "bg-amber-100 text-amber-900";
  if (n === 4) return "bg-orange-100 text-orange-900";
  return "bg-rose-100 text-rose-900";
}

/** Turn concept:pointer-basics → 可读标签；去重。 */
function humanizeKnowledgeKey(key: string): string {
  const raw = String(key || "").trim();
  if (!raw) return "";
  const kind = raw.startsWith("skill:")
    ? "技能"
    : raw.startsWith("concept:")
      ? "概念"
      : raw.startsWith("domain:")
        ? "领域"
        : null;
  const body = raw
    .replace(/^(skill|concept|domain):/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!body) return raw;
  const titled = body.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
  return kind ? `${kind} · ${titled}` : titled;
}

function uniqueHumanizedKeys(keys: string[] | undefined | null): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of keys || []) {
    const label = humanizeKnowledgeKey(k);
    if (!label) continue;
    const dedupe = label.toLowerCase();
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push(label);
  }
  return out;
}

export default function CapabilityMapPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [tree, setTree] = useState<CapNode[]>([]);
  const [nodes, setNodes] = useState<CapNode[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (authLoading) return;
    if (!user) navigate("/sign-in?returnTo=/capability");
  }, [user, authLoading, navigate]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: fnErr } = await supabase.functions.invoke("get-capability-map", {
        headers: topcFunctionHeaders(),
        body: {},
      });
      if (fnErr) throw fnErr;
      if (data?.error) throw new Error(data.error);
      setTree(data?.tree || []);
      setNodes(data?.nodes || []);
      // Only expand L1 roots so all top-level domains are visible without scrolling past deep CS trees
      const exp: Record<string, boolean> = {};
      for (const n of data?.nodes || []) {
        exp[n.id] = n.tree_level <= 1;
      }
      setExpanded(exp);
      const firstRoot = (data?.tree || [])[0] || (data?.nodes || []).find((n: CapNode) => n.tree_level === 1);
      if (firstRoot) setSelectedId(firstRoot.id);
      else if (data?.nodes?.[0]) setSelectedId(data.nodes[0].id);
    } catch (e: any) {
      setError(e?.message || "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const selected = useMemo(
    () => nodes.find((n) => n.id === selectedId) || null,
    [nodes, selectedId],
  );

  const selectedWeak = useMemo(
    () => uniqueHumanizedKeys(selected?.weak_keys),
    [selected],
  );
  const selectedMapped = useMemo(
    () => uniqueHumanizedKeys(selected?.mapped_keys),
    [selected],
  );

  const knownCount = nodes.filter((n) => n.level_num > 0).length;

  const renderTree = (items: CapNode[], depth = 0) =>
    items.map((n) => {
      const hasChildren = Array.isArray(n.children) && n.children.length > 0;
      const open = expanded[n.id] === true;
      return (
        <div key={n.id} className="select-none">
          <button
            type="button"
            onClick={() => {
              setSelectedId(n.id);
              if (hasChildren) setExpanded((p) => ({ ...p, [n.id]: !open }));
            }}
            className={`w-full text-left flex items-center gap-2 px-2 py-1.5 rounded-md text-sm ${
              selectedId === n.id ? "bg-slate-900 text-white" : "hover:bg-slate-100 text-slate-800"
            }`}
            style={{ paddingLeft: 8 + depth * 12 }}
          >
            <span className="w-3 text-[10px] opacity-60">{hasChildren ? (open ? "▾" : "▸") : "·"}</span>
            <span className="flex-1 truncate">{n.name}</span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded ${
                selectedId === n.id ? "bg-white/20 text-white" : levelColor(n.level_num)
              }`}
            >
              {n.level_num === 0 ? "未知" : n.level}
            </span>
          </button>
          {hasChildren && open && renderTree(n.children!, depth + 1)}
        </div>
      );
    });

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-sky-50">
      <header className="border-b bg-white/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate("/profile")}
              className="text-sm text-slate-600 hover:text-slate-900"
            >
              ← 个人中心
            </button>
            <h1 className="text-lg font-semibold text-slate-900">能力地图</h1>
            <span className="text-xs text-slate-500">
              已知 {knownCount} / {nodes.length} · L0 = 未知（非 0 分）
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void load()}
              className="text-xs px-2 py-1 rounded border border-slate-200 hover:bg-slate-50"
            >
              刷新
            </button>
            <UserNav />
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[70vh]">
        {/* Column 1: domain tree */}
        <section className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-3 overflow-auto max-h-[75vh]">
          <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2 px-1">
            领域树
          </h2>
          {loading && <p className="text-sm text-slate-500 px-1">加载中…</p>}
          {error && <p className="text-sm text-red-600 px-1">{error}</p>}
          {!loading && !error && renderTree(tree)}
        </section>

        {/* Column 2: coverage visualization */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 overflow-auto max-h-[75vh]">
          <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
            等级 / 覆盖
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {nodes
              .filter((n) => n.tree_level === 1)
              .map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(n.id);
                    setExpanded((p) => ({ ...p, [n.id]: true }));
                  }}
                  className={`text-left rounded-lg border p-3 transition ${
                    selectedId === n.id
                      ? "border-slate-900 ring-1 ring-slate-900"
                      : "border-slate-200 hover:border-slate-400"
                  }`}
                >
                  <div className="text-xs text-slate-500 mb-1">一级领域</div>
                  <div className="font-medium text-sm text-slate-900 truncate">{n.name}</div>
                  <div className={`mt-2 inline-block text-[11px] px-2 py-0.5 rounded ${levelColor(n.level_num)}`}>
                    {n.level_num === 0 ? "未知" : `${n.level} · ${Math.round(n.mastery_score)}`}
                  </div>
                  <div className="mt-2 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-slate-700/70 rounded-full"
                      style={{
                        width: `${n.level_num === 0 ? 0 : Math.min(100, n.mastery_score)}%`,
                      }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-500 mt-1">
                    证据 {n.evidence_count} · 置信 {Number(n.confidence || 0).toFixed(2)}
                  </div>
                </button>
              ))}
          </div>
        </section>

        {/* Column 3: detail + evidence */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 overflow-auto max-h-[75vh]">
          <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
            详情与证据
          </h2>
          {!selected ? (
            <p className="text-sm text-slate-500">选择一个领域节点查看依据。</p>
          ) : (
            <div className="space-y-3">
              <div>
                <h3 className="text-xl font-semibold text-slate-900">{selected.name}</h3>
                {selected.description && (
                  <p className="text-sm text-slate-600 mt-2">{selected.description}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                <span className={`px-2 py-1 rounded ${levelColor(selected.level_num)}`}>
                  {selected.level_num === 0 ? "未知 (L0)" : selected.level}
                </span>
                <span className="px-2 py-1 rounded bg-slate-100 text-slate-700">
                  掌握 {Math.round(selected.mastery_score)}
                </span>
                <span className="px-2 py-1 rounded bg-slate-100 text-slate-700">
                  置信 {Number(selected.confidence || 0).toFixed(2)}
                </span>
                <span className="px-2 py-1 rounded bg-slate-100 text-slate-700">
                  证据 {selected.evidence_count}
                </span>
              </div>
              {selectedWeak.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-slate-500 mb-2">薄弱知识点</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedWeak.map((label) => (
                      <span
                        key={label}
                        className="inline-flex text-xs px-2 py-1 rounded-full bg-amber-50 text-amber-900 border border-amber-100"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {selectedMapped.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-slate-500 mb-2">
                    覆盖知识点
                    <span className="ml-1 font-normal text-slate-400">
                      ({selectedMapped.length})
                    </span>
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedMapped.map((label) => (
                      <span
                        key={label}
                        className="inline-flex text-xs px-2 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <h4 className="text-xs font-semibold text-slate-500 mb-2">依据</h4>
                {!selected.evidence?.length ? (
                  <p className="text-sm text-slate-500">暂无追溯记录。</p>
                ) : (
                  <ul className="space-y-2">
                    {selected.evidence.map((e: any) => (
                      <li
                        key={e.id}
                        className="text-sm border border-slate-100 rounded-md p-2 bg-slate-50"
                      >
                        <div className="font-medium text-slate-800">{e.summary || e.claim_key}</div>
                        <div className="text-[11px] text-slate-500 mt-1">
                          {e.dimension} · {e.created_at ? new Date(e.created_at).toLocaleString() : ""}
                        </div>
                        {e.claim_value && (
                          <pre className="text-[10px] text-slate-600 mt-1 overflow-x-auto whitespace-pre-wrap">
                            {JSON.stringify(e.claim_value, null, 0).slice(0, 280)}
                          </pre>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {selected.last_assessed_at && (
                <p className="text-[11px] text-slate-400">
                  最近评估：{new Date(selected.last_assessed_at).toLocaleString()}
                </p>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
