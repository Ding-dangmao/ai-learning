import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { HomeArchiveDescent } from "@/components/home/HomeArchiveDescent";
import { useAuth } from "@/hooks/auth";
import {
  armArchiveAudioAndWait,
  canEnterArchiveAfterHearing,
  confirmArchiveHearing,
  hasConfirmedArchiveHearing,
  isArchiveAudioGraphRunning,
  isArchiveAudioProducingSignal,
  isArchiveAudioReady,
  onArchiveAudioReady,
  prefersArchiveReducedMotion,
  primeArchiveAudioSync,
} from "@/hooks/home/archiveAudioCore";
import {
  isArchiveAllowlisted,
  markArchiveTriggered,
} from "@/hooks/home/archiveGate";
import { useArchiveForcedDescent } from "@/hooks/home/useArchiveForcedDescent";
import { useArchiveSlowScroll } from "@/hooks/home/useArchiveSlowScroll";

type GatePhase = "personalize" | "arming" | "ready";

function ArchiveImmersiveFlag({ active }: { active: boolean }) {
  useEffect(() => {
    const root = document.documentElement;
    if (active) root.dataset.archiveImmersive = "1";
    else delete root.dataset.archiveImmersive;
    return () => {
      delete root.dataset.archiveImmersive;
    };
  }, [active]);
  return null;
}

/**
 * Dedicated THE LAST ARCHIVE page — personalized lead-in, audio gate, slow scroll.
 */
export default function ArchivePage() {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [phase, setPhase] = useState<GatePhase>("personalize");
  const [audioReady, setAudioReady] = useState(
    () => isArchiveAudioReady() || prefersArchiveReducedMotion(),
  );
  const [lineIdx, setLineIdx] = useState(0);

  const username =
    (user as { user_metadata?: { username?: string } } | null)?.user_metadata
      ?.username || null;
  const identity = { userId: user?.id, username };
  const allowed = isArchiveAllowlisted(identity);

  useEffect(() => {
    if (loading) return;
    if (!allowed) navigate("/", { replace: true });
  }, [loading, allowed, navigate]);

  useEffect(() => {
    if (!allowed || !user?.id) return;
    markArchiveTriggered(identity, "archive-page");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stamp once on enter
  }, [allowed, user?.id]);

  const descentEnabled = allowed && audioReady && phase === "ready";
  const descent = useArchiveForcedDescent(descentEnabled);

  useArchiveSlowScroll({
    enabled: phase === "ready",
    locked: !audioReady,
    factor: 0.28,
    maxDelta: 28,
  });

  useEffect(() => {
    return onArchiveAudioReady(() => setAudioReady(true));
  }, []);

  // Personalized description lines (typed-in feel)
  const lines = [
    "正在根据你的学习痕迹生成个性化描述…",
    "你停留得最久的章节，被单独抽了出来。",
    "未完成的练习仍在闪烁。",
    "有些模式，不太像巧合。",
    audioReady
      ? "声音已在回响。继续，缓慢下沉。"
      : "档案已准备就绪。点按以开启声音，再缓慢下沉。",
  ];

  useEffect(() => {
    if (phase !== "personalize") return;
    if (lineIdx >= lines.length - 1) return;
    const id = window.setTimeout(() => setLineIdx((n) => n + 1), 1400);
    return () => window.clearTimeout(id);
  }, [phase, lineIdx, lines.length]);

  const goReady = useCallback(() => {
    setPhase("ready");
    requestAnimationFrame(() => {
      document
        .getElementById("topc-archive-runway")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, []);

  // Login path: music already confirmed → enter runway after lines finish
  useEffect(() => {
    if (phase !== "personalize") return;
    if (!audioReady || !canEnterArchiveAfterHearing()) return;
    if (lineIdx < lines.length - 1) return;
    const id = window.setTimeout(() => {
      goReady();
    }, 900);
    return () => window.clearTimeout(id);
  }, [phase, audioReady, lineIdx, lines.length, goReady]);

  const handleOpen = useCallback(() => {
    // Already heard on login flow
    if (
      (audioReady || prefersArchiveReducedMotion()) &&
      canEnterArchiveAfterHearing()
    ) {
      goReady();
      return;
    }
    setPhase("arming");
    primeArchiveAudioSync();
    void (async () => {
      const ok = await armArchiveAudioAndWait();
      const ready = ok || prefersArchiveReducedMotion();
      setAudioReady(ready);
      if (!ready) {
        setPhase("personalize");
        return;
      }
      // Must wait for explicit hearing confirm on this page if not yet
      if (!hasConfirmedArchiveHearing()) {
        setPhase("personalize");
        return;
      }
      goReady();
    })();
  }, [audioReady, goReady]);

  const handleConfirmHeard = useCallback(() => {
    if (
      !prefersArchiveReducedMotion() &&
      (!isArchiveAudioGraphRunning() || !isArchiveAudioProducingSignal())
    ) {
      return;
    }
    confirmArchiveHearing();
    setAudioReady(true);
    goReady();
  }, [goReady]);

  const themed = descent.progress > 0.05 || phase === "ready";

  return (
    <div
      className="min-h-screen w-full transition-[background-color,color] duration-1000 ease-out"
      data-archive-phase={descent.phase}
      style={
        {
          ["--d" as string]: descent.theme.d.toFixed(3),
          ["--bg" as string]: descent.theme.bg,
          ["--fg" as string]: descent.theme.fg,
          ["--accent" as string]: descent.theme.accent,
          backgroundColor: themed ? descent.theme.bg : "#141110",
          color: themed ? descent.theme.fg : "#C6B7A1",
        } as CSSProperties
      }
    >
      {/* immersive chrome hide for global badges */}
      <ArchiveImmersiveFlag active={phase === "ready"} />
      {phase !== "ready" ? (
        <div className="fixed inset-0 z-[90] flex flex-col items-center justify-center px-8 text-center">
          <p className="mb-8 text-[11px] font-semibold uppercase tracking-[0.28em] text-[#95694F]">
            THE LAST ARCHIVE
          </p>
          <div className="max-w-md space-y-3">
            {lines.slice(0, lineIdx + 1).map((text, i) => (
              <p
                key={text}
                className="text-sm leading-relaxed sm:text-base"
                style={{
                  color: i === lineIdx ? "#D8CBB8" : "#8a7360",
                  opacity: i === lineIdx ? 1 : 0.55,
                }}
              >
                {text}
              </p>
            ))}
          </div>

          {lineIdx >= lines.length - 1 ? (
            <>
              <p
                className="mx-auto mt-10 max-w-sm rounded-lg border border-[#95694F]/35 bg-[#1a120c]/80 px-3 py-2.5 text-left text-[11px] leading-relaxed text-[#C6B7A1]"
                role="note"
              >
                健康提示：后续含突发声效、闪烁与压迫感氛围。若你有心脏病、癫痫、焦虑症、光敏性不适或其他不宜受强刺激的情况，请勿继续，可返回学习。
              </p>
              {audioReady &&
              isArchiveAudioReady() &&
              !hasConfirmedArchiveHearing() ? (
                <>
                  <p className="mx-auto mt-4 max-w-sm text-left text-[11px] leading-relaxed text-[#8a7360]">
                    听不到请不要点继续。请调高媒体音量、关闭静音，建议佩戴耳机；仍无声音请换手机/电脑或换浏览器再试。
                  </p>
                  <button
                    type="button"
                    onClick={handleConfirmHeard}
                    className="mt-6 border border-[#95694F]/60 px-6 py-3 text-xs tracking-[0.22em] uppercase transition hover:bg-[#95694F]/15"
                    style={{ color: "#BA8963" }}
                  >
                    我已听到开场音乐，继续下沉
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleOpen}
                  disabled={phase === "arming"}
                  className="mt-6 border border-[#95694F]/60 px-6 py-3 text-xs tracking-[0.22em] uppercase transition hover:bg-[#95694F]/15 disabled:opacity-50"
                  style={{ color: "#BA8963" }}
                >
                  {phase === "arming"
                    ? "正在开启音乐…"
                    : canEnterArchiveAfterHearing()
                      ? "继续下沉"
                      : "我确认身体适宜，开始播放"}
                </button>
              )}
            </>
          ) : null}

          <button
            type="button"
            onClick={() => navigate(-1)}
            className="mt-6 text-[11px] tracking-widest text-[#5C4F40] underline-offset-4 hover:underline"
          >
            返回学习
          </button>
        </div>
      ) : null}

      {!audioReady && phase === "ready" ? (
        <div className="pointer-events-none fixed inset-x-0 top-6 z-[80] text-center text-[11px] tracking-widest text-[#8a7360]">
          声音尚未就绪 — 请轻触页面后再继续下滑
        </div>
      ) : null}

      {phase === "ready" ? (
        <HomeArchiveDescent
          progress={descent.progress}
          unlock={descent.unlock}
          phase={descent.phase}
          theme={descent.theme}
          active={descent.active}
          deep={descent.deep}
          runwayOpen={descent.runwayOpen}
          gestureCount={descent.gestureCount}
          sessionSeconds={descent.sessionSeconds}
          onClose={() => navigate("/")}
        />
      ) : (
        // Keep runway mount target available after open
        <div id="topc-archive-runway" className="h-0 overflow-hidden" aria-hidden />
      )}
    </div>
  );
}
