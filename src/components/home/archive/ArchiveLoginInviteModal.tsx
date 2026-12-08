import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "@/hooks/auth";
import { useUserProfile } from "@/hooks/profile/useUserProfile";
import {
  clearArchiveLoginInvite,
  fetchEggEligibility,
  hydrateArchiveGate,
  isEggEligibilityDecisive,
  markArchiveTriggered,
  peekArchiveLoginInvite,
} from "@/hooks/home/archiveGate";
import {
  armArchiveAudioAndWait,
  canEnterArchiveAfterHearing,
  clearArchiveHearingConfirm,
  confirmArchiveHearing,
  isArchiveAudioGraphRunning,
  isArchiveAudioProducingSignal,
  isArchiveAudioReady,
  prefersArchiveReducedMotion,
  primeArchiveAudioSync,
  setArchiveAudioProgress,
} from "@/hooks/home/archiveAudioCore";
import { CONTENT_STYLE_SETUP_VERSION } from "@/utils/content/resolveContentPreferences";
import { PRODUCT_GUIDE_VERSION } from "@/utils/productGuide";

type Stage = "idle" | "preload" | "arming" | "hearing" | "invite";

/**
 * Fresh login + learning history:
 * 1) Preload + health confirm
 * 2) Start ambient (no click chirps)
 * 3) User must confirm they hear it
 * 4) Dazzling invite → /archive
 */
export function ArchiveLoginInviteModal() {
  const { user, loading } = useAuth();
  const { profile, loading: profileLoading } = useUserProfile();
  const navigate = useNavigate();
  const location = useLocation();
  const [stage, setStage] = useState<Stage>("idle");
  const [armError, setArmError] = useState(false);
  const reducedMotion = prefersArchiveReducedMotion();

  const styleDone =
    Number(profile?.content_style_setup_version ?? 0) >=
    CONTENT_STYLE_SETUP_VERSION;
  const guideDone =
    Number(profile?.product_guide_version ?? 0) >= PRODUCT_GUIDE_VERSION;
  // Never compete with new-user style / tour modals (they sit under z-200 and become unclickable).
  const onboardingClear =
    !profileLoading && !!profile && styleDone && guideDone;

  useEffect(() => {
    if (loading || !user?.id) return;
    if (location.pathname.startsWith("/archive")) {
      clearArchiveLoginInvite();
      setStage("idle");
      return;
    }
    const invite = peekArchiveLoginInvite();
    const uid = String(user.id);
    if (!invite || String(invite.userId) !== uid) return;
    if (stage !== "idle") return;

    // Keep the invite flag; show archive only after onboarding finishes.
    if (!onboardingClear) return;

    const username =
      invite.username ||
      (user as { user_metadata?: { username?: string } }).user_metadata
        ?.username ||
      null;
    const identity = { userId: uid, username };

    let cancelled = false;
    void (async () => {
      await hydrateArchiveGate(uid);
      if (cancelled) return;
      // All DB checks go through study-api — never supabase-js from the browser.
      const gate = await fetchEggEligibility();
      if (cancelled) return;
      // API failure → keep invite for retry; only clear on decisive ineligible.
      if (!isEggEligibilityDecisive(gate)) return;
      if (!gate.eligible) {
        clearArchiveLoginInvite();
        return;
      }
      setStage("preload");
    })();

    return () => {
      cancelled = true;
    };
  }, [
    user?.id,
    loading,
    location.pathname,
    stage,
    onboardingClear,
  ]);

  const startAudioThenHearing = useCallback(() => {
    setArmError(false);
    clearArchiveHearingConfirm();
    setStage("arming");
    if (prefersArchiveReducedMotion()) {
      confirmArchiveHearing();
      setStage("invite");
      return;
    }
    // Edge/Chrome: AudioContext MUST be created before any await in this turn
    primeArchiveAudioSync();
    setArchiveAudioProgress(0.1, true);

    void (async () => {
      let ok = await armArchiveAudioAndWait();
      if (!ok) ok = await armArchiveAudioAndWait();
      // Wait a beat so oscillators are actually outputting
      await new Promise((r) => setTimeout(r, 180));
      const producing =
        (ok || isArchiveAudioGraphRunning()) && isArchiveAudioProducingSignal();
      if (producing || isArchiveAudioGraphRunning()) {
        setArchiveAudioProgress(0.12, true);
        setStage("hearing");
        return;
      }
      setArmError(true);
      setStage("preload");
    })();
  }, []);

  const confirmHeardAndInvite = useCallback(() => {
    if (!isArchiveAudioGraphRunning() && !prefersArchiveReducedMotion()) {
      setArmError(true);
      setStage("preload");
      return;
    }
    if (!isArchiveAudioProducingSignal() && !prefersArchiveReducedMotion()) {
      setArmError(true);
      setStage("preload");
      return;
    }
    confirmArchiveHearing();
    setStage("invite");
  }, []);

  const enterArchive = () => {
    if (!canEnterArchiveAfterHearing()) {
      setStage(isArchiveAudioReady() ? "hearing" : "preload");
      return;
    }
    const username =
      (user as { user_metadata?: { username?: string } } | null)?.user_metadata
        ?.username || null;
    markArchiveTriggered({ userId: user?.id, username }, "login-invite");
    clearArchiveLoginInvite();
    setStage("idle");
    navigate("/archive?src=login");
  };

  const dismiss = () => {
    clearArchiveLoginInvite();
    clearArchiveHearingConfirm();
    setArchiveAudioProgress(0, false);
    setStage("idle");
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence mode="wait">
      {stage === "preload" || stage === "arming" || stage === "hearing" ? (
        <motion.div
          key="preload"
          className="fixed inset-0 z-[200] flex items-center justify-center p-5"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div className="absolute inset-0 bg-[#07050c]/88 backdrop-blur-md" />
          <motion.div
            className="relative z-10 max-w-sm px-6 text-center"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <p className="mb-3 text-[11px] uppercase tracking-[0.28em] text-[#95694F]">
              THE LAST ARCHIVE
            </p>
            <p className="mb-2 text-base text-[#D8CBB8]">
              {stage === "arming"
                ? "正在开启开场音乐…"
                : stage === "hearing"
                  ? "请确认你已听到轻柔的开场音乐。"
                  : "检测到你的学习痕迹。听到开场音乐后，才能打开描述。"}
            </p>
            <p className="mb-3 text-xs leading-relaxed text-[#8a7360]">
              {reducedMotion
                ? "系统开启了「减少动态效果」，将跳过环境音，但仍需确认健康提示。"
                : stage === "hearing"
                  ? "听不到请不要点「继续」。请调高媒体音量、关闭静音，建议佩戴耳机；仍无声音请换手机/电脑或换浏览器再试。"
                  : "点击后会直接播放氛围音乐（没有提示音）。建议佩戴耳机。听不到请勿继续，可换设备后再试。"}
            </p>
            {stage === "hearing" && !reducedMotion ? (
              <p
                className="mb-4 rounded-lg border border-[#95694F]/35 bg-[#1a120c]/80 px-3 py-2.5 text-left text-[11px] leading-relaxed text-[#C6B7A1]"
                role="note"
              >
                没有声音时请勿点击继续，否则后续体验会失真。优先戴耳机；仍听不到请切换设备或浏览器后重新登录尝试。
              </p>
            ) : null}
            {stage !== "hearing" ? (
              <p
                className="mb-4 rounded-lg border border-[#95694F]/35 bg-[#1a120c]/80 px-3 py-2.5 text-left text-[11px] leading-relaxed text-[#C6B7A1]"
                role="note"
              >
                健康提示：后续内容含突发声效、闪烁与压迫感氛围。若你有心脏病、癫痫、焦虑症、光敏性不适或其他不宜受强刺激的情况，请勿继续，可点「稍后再说」离开。
              </p>
            ) : null}
            {armError ? (
              <p className="mb-4 text-[11px] text-red-300/90">
                声音未能启动或未检测到输出，请再点一次。Edge：设置 → 媒体自动播放 → 允许；并确认未静音。
              </p>
            ) : null}
            {stage === "hearing" ? (
              <button
                type="button"
                onClick={confirmHeardAndInvite}
                className="rounded-full border border-[#BA8963]/70 px-6 py-3 text-xs tracking-[0.2em] text-[#BA8963] transition hover:bg-[#BA8963]/15"
              >
                我已听到声音，继续
              </button>
            ) : (
              <button
                type="button"
                disabled={stage === "arming"}
                onClick={startAudioThenHearing}
                className="rounded-full border border-[#BA8963]/70 px-6 py-3 text-xs tracking-[0.2em] text-[#BA8963] transition hover:bg-[#BA8963]/15 disabled:opacity-50"
              >
                {stage === "arming"
                  ? "准备中…"
                  : reducedMotion
                    ? "我确认身体适宜，继续"
                    : "我确认身体适宜，开始播放"}
              </button>
            )}
            {stage === "hearing" ? (
              <button
                type="button"
                onClick={() => {
                  setArmError(false);
                  startAudioThenHearing();
                }}
                className="mt-3 block w-full text-[11px] tracking-widest text-[#8a7360] hover:underline"
              >
                没听到，重新播放
              </button>
            ) : null}
            <button
              type="button"
              onClick={dismiss}
              className="mt-5 block w-full text-[11px] tracking-widest text-[#5C4F40] hover:underline"
            >
              稍后再说
            </button>
          </motion.div>
        </motion.div>
      ) : null}

      {stage === "invite" ? (
        <motion.div
          key="invite"
          className="fixed inset-0 z-[200] flex items-center justify-center p-5"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <div
            className="absolute inset-0 archive-invite-veil"
            onClick={dismiss}
            aria-hidden
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="archive-invite-title"
            className="archive-invite-card relative z-10 w-full max-w-md overflow-hidden rounded-3xl p-[2px]"
            initial={{ opacity: 0, scale: 0.86, y: 28, rotate: -1.5 }}
            animate={{ opacity: 1, scale: 1, y: 0, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 12 }}
            transition={{ type: "spring", stiffness: 260, damping: 22 }}
          >
            <div className="archive-invite-inner relative rounded-[1.4rem] px-7 pb-7 pt-8 text-center">
              <div className="archive-invite-spark a" aria-hidden />
              <div className="archive-invite-spark b" aria-hidden />
              <div className="archive-invite-spark c" aria-hidden />

              <p className="archive-invite-kicker mb-3 text-[11px] font-semibold uppercase tracking-[0.32em]">
                Personalization · Insight
              </p>
              <h2
                id="archive-invite-title"
                className="archive-invite-title mb-3 text-2xl font-bold leading-tight sm:text-3xl"
              >
                个性化描述已生成
              </h2>
              <p className="mx-auto mb-2 max-w-sm text-sm leading-relaxed text-white/75">
                开场音乐已确认。我们根据你的学习记录，整理出一段只属于你的档案描述。
              </p>
              <p className="mx-auto mb-8 max-w-sm text-xs leading-relaxed text-white/45">
                有些痕迹在普通页面里看不见——要打开柜门才能读到。
              </p>

              <button
                type="button"
                onClick={enterArchive}
                className="archive-invite-cta relative mx-auto block w-full max-w-xs overflow-hidden rounded-full px-6 py-3.5 text-sm font-semibold tracking-wide text-[#1a120c]"
              >
                <span className="relative z-10">打开我的档案描述</span>
              </button>

              <button
                type="button"
                onClick={dismiss}
                className="mt-4 text-[11px] tracking-widest text-white/35 underline-offset-4 hover:text-white/55 hover:underline"
              >
                稍后再看
              </button>
            </div>
          </motion.div>

          <style>{`
            .archive-invite-veil {
              background:
                radial-gradient(ellipse 80% 60% at 50% 40%, rgba(255,120,80,0.22), transparent 55%),
                radial-gradient(ellipse 60% 50% at 20% 80%, rgba(80,180,255,0.18), transparent 50%),
                radial-gradient(ellipse 50% 40% at 85% 20%, rgba(255,80,200,0.2), transparent 45%),
                rgba(6, 4, 10, 0.78);
              backdrop-filter: blur(10px);
            }
            .archive-invite-card {
              background: linear-gradient(
                120deg,
                #ff6b6b, #feca57, #48dbfb, #ff9ff3, #54a0ff, #5f27cd, #ff6b6b
              );
              background-size: 300% 300%;
              animation: archive-invite-border 4s linear infinite;
              box-shadow:
                0 0 40px rgba(255, 120, 180, 0.35),
                0 0 80px rgba(80, 180, 255, 0.25),
                0 25px 60px rgba(0, 0, 0, 0.55);
            }
            .archive-invite-inner {
              background:
                radial-gradient(ellipse 90% 70% at 50% -10%, rgba(255,200,120,0.2), transparent 50%),
                radial-gradient(ellipse 60% 50% at 100% 100%, rgba(120,80,255,0.25), transparent 45%),
                linear-gradient(165deg, #1a1424 0%, #0d0a14 55%, #120c18 100%);
            }
            .archive-invite-kicker {
              background: linear-gradient(90deg, #ffd6a5, #a0e9ff, #ffb3e6, #ffe66d, #a0e9ff);
              background-size: 200% 100%;
              -webkit-background-clip: text;
              background-clip: text;
              color: transparent;
              animation: archive-invite-shimmer 2.8s ease-in-out infinite;
            }
            .archive-invite-title {
              background: linear-gradient(
                100deg,
                #fff6e8 0%,
                #ffd29a 18%,
                #ff8fab 36%,
                #9bf6ff 55%,
                #bdb2ff 72%,
                #fff6e8 100%
              );
              background-size: 220% 100%;
              -webkit-background-clip: text;
              background-clip: text;
              color: transparent;
              animation: archive-invite-shimmer 3.5s ease-in-out infinite;
              filter: drop-shadow(0 0 18px rgba(255, 180, 120, 0.35));
            }
            .archive-invite-cta {
              background: linear-gradient(105deg, #ffe8a3, #ff9ecd, #7bdff2, #c4b5fd, #ffe8a3);
              background-size: 250% 100%;
              animation: archive-invite-shimmer 2.2s linear infinite;
              box-shadow: 0 0 24px rgba(255, 180, 120, 0.45);
            }
            .archive-invite-cta:hover { filter: brightness(1.06); }
            .archive-invite-spark {
              position: absolute;
              width: 8px;
              height: 8px;
              border-radius: 999px;
              background: #fff;
              box-shadow: 0 0 12px 4px rgba(255, 220, 160, 0.8);
              animation: archive-invite-float 3.2s ease-in-out infinite;
            }
            .archive-invite-spark.a { top: 18%; left: 12%; }
            .archive-invite-spark.b { top: 28%; right: 14%; width: 6px; height: 6px; animation-delay: 0.8s; background: #9bf6ff; }
            .archive-invite-spark.c { bottom: 22%; left: 22%; width: 5px; height: 5px; animation-delay: 1.4s; background: #ff9ecd; }
            @keyframes archive-invite-border {
              0% { background-position: 0% 50%; }
              100% { background-position: 100% 50%; }
            }
            @keyframes archive-invite-shimmer {
              0% { background-position: 0% 50%; }
              50% { background-position: 100% 50%; }
              100% { background-position: 0% 50%; }
            }
            @keyframes archive-invite-float {
              0%, 100% { transform: translateY(0) scale(1); opacity: 0.7; }
              50% { transform: translateY(-10px) scale(1.35); opacity: 1; }
            }
            @media (prefers-reduced-motion: reduce) {
              .archive-invite-card,
              .archive-invite-kicker,
              .archive-invite-title,
              .archive-invite-cta,
              .archive-invite-spark { animation: none !important; }
            }
          `}</style>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

export default ArchiveLoginInviteModal;
