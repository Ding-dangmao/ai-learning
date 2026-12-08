import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { ArchiveTheme } from "@/hooks/home/useHomePullDescent";
import type { LocalObservables } from "./archiveTypes";

type DrawerDef = {
  id: string;
  name: string;
  body: (obs: LocalObservables) => ReactNode;
};

const DRAWERS: DrawerDef[] = [
  {
    id: "001",
    name: "Identity",
    body: (obs) => (
      <>
        <p>0001</p>
        <p>{obs.displayName || "THE LEARNER"}</p>
      </>
    ),
  },
  {
    id: "002",
    name: "Environment",
    body: (obs) => (
      <>
        <p>{obs.language}</p>
        <p>{obs.timezone}</p>
        <p>{obs.viewport}</p>
      </>
    ),
  },
  {
    id: "003",
    name: "Behavior",
    body: (obs) => (
      <>
        <p>{obs.sessionSeconds}s</p>
        <p>×{obs.gestureCount}</p>
      </>
    ),
  },
  {
    id: "004",
    name: "Learning",
    body: () => null,
  },
  {
    id: "005",
    name: "Memory",
    body: () => null,
  },
  {
    id: "006",
    name: "Absence",
    body: () => null,
  },
];

type Props = {
  theme: ArchiveTheme;
  observables: LocalObservables;
  reducedMotion?: boolean;
  recentTopics?: string[];
  sessionCount?: number;
  totalActiveSeconds?: number;
  fromDb?: boolean;
};

export function SpecimenDrawer({
  theme,
  observables,
  reducedMotion,
  recentTopics = [],
  sessionCount = 0,
  totalActiveSeconds = 0,
  fromDb = false,
}: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [absencePhase, setAbsencePhase] = useState(0);

  useEffect(() => {
    if (openId !== "006") {
      setAbsencePhase(0);
      return;
    }
    setAbsencePhase(0);
    const t1 = window.setTimeout(() => setAbsencePhase(1), 900);
    const t2 = window.setTimeout(() => setAbsencePhase(2), 2400);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [openId]);

  const toggle = useCallback((id: string) => {
    setOpenId((cur) => (cur === id ? null : id));
  }, []);

  const active = DRAWERS.find((d) => d.id === openId);

  return (
    <section>
      <p
        className="text-[11px] font-semibold uppercase tracking-[0.22em]"
        style={{ color: theme.accent }}
      >
        SPECIMEN ARCHIVE
      </p>
      <h2 className="mt-2 text-2xl font-bold sm:text-3xl" style={{ color: theme.fg }}>
        每一个学习者都有自己的特征。
      </h2>

      <div
        className="relative mt-8 overflow-hidden rounded-sm border"
        style={{ borderColor: `${theme.accent}55` }}
      >
        <img
          src="/images/archive/filing.jpg"
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          style={{
            opacity: 0.22,
            filter: "sepia(0.45) contrast(1.05) brightness(0.85)",
          }}
          loading="lazy"
        />
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(180deg, ${theme.bg}ee, ${theme.bg}cc)`,
          }}
        />
        <div className="relative grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 sm:p-5">
          {DRAWERS.map((d) => {
            const isOpen = openId === d.id;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => toggle(d.id)}
                className="group relative overflow-hidden rounded-sm border px-4 py-4 text-left shadow-sm transition-transform focus-visible:outline focus-visible:outline-2"
                style={{
                  borderColor: isOpen ? theme.accent : `${theme.accent}66`,
                  background: theme.card,
                  color: theme.ink,
                  transform: isOpen && !reducedMotion ? "translateY(3px)" : undefined,
                }}
                aria-expanded={isOpen}
              >
                <div
                  className="absolute inset-x-0 top-0 h-1.5 origin-top transition-transform"
                  style={{
                    background: theme.accent,
                    transform: isOpen ? "scaleY(0.35)" : "scaleY(1)",
                  }}
                />
                <div
                  className="font-mono text-[11px] tracking-widest"
                  style={{ color: theme.accent }}
                >
                  {d.id}
                </div>
                <div className="mt-1 text-base font-semibold">{d.name}</div>
              </button>
            );
          })}
        </div>
      </div>

      <AnimatePresence mode="wait">
        {active ? (
          <motion.div
            key={active.id}
            initial={reducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={reducedMotion ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: 0.35, ease: "easeOut" }}
            className="mt-4 overflow-hidden rounded-sm border shadow-md"
            style={{
              borderColor: `${theme.accent}77`,
              background: theme.card,
              color: theme.ink,
            }}
          >
            <div className="px-5 py-4 text-sm leading-relaxed">
              <div
                className="font-mono text-[11px] tracking-widest"
                style={{ color: theme.accent }}
              >
                {active.id} · {active.name}
              </div>
              <div className="mt-3 min-h-[4.5rem]">
                {active.id === "006" ? (
                  <div className="space-y-3 italic">
                    {absencePhase >= 1 ? <p>这里没有记录。</p> : null}
                    {absencePhase >= 2 ? (
                      <p style={{ color: theme.accent }}>
                        因为你以为自己已经离开了。
                      </p>
                    ) : null}
                  </div>
                ) : active.id === "004" ? (
                  fromDb || sessionCount > 0 || recentTopics.length > 0 ? (
                    <>
                      <p>{sessionCount}</p>
                      <p>{totalActiveSeconds}s</p>
                      {recentTopics.slice(0, 3).map((t) => (
                        <p key={t}>{t}</p>
                      ))}
                    </>
                  ) : (
                    <>
                      <p>—</p>
                      <p>—</p>
                      <p>—</p>
                    </>
                  )
                ) : active.id === "005" ? (
                  recentTopics.length > 0 ? (
                    recentTopics.slice(0, 4).map((t) => <p key={t}>{t}</p>)
                  ) : (
                    <>
                      <p>0001-A</p>
                      <p>A forgotten theorem</p>
                    </>
                  )
                ) : (
                  active.body(observables)
                )}
              </div>
              <button
                type="button"
                className="mt-4 text-xs underline"
                style={{ color: theme.accent }}
                onClick={() => setOpenId(null)}
              >
                合上
              </button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div
        className="relative mx-auto mt-10 max-w-sm overflow-hidden rounded-sm border"
        style={{ borderColor: `${theme.accent}55` }}
      >
        <img
          src="/images/archive/shelves.jpg"
          alt=""
          className="aspect-[16/10] w-full object-cover"
          style={{ filter: "sepia(0.35) contrast(1.05)" }}
          loading="lazy"
        />
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(180deg, transparent 40%, ${theme.bg}cc)`,
          }}
        />
        <div
          className="absolute bottom-2 right-3 font-mono text-[11px] tracking-widest"
          style={{ color: theme.accent }}
        >
          0001.
        </div>
      </div>
    </section>
  );
}
