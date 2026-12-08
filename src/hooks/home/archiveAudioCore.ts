/**
 * Shared Web Audio for THE LAST ARCHIVE — ambient layers + jump sting.
 *
 * Cross-browser unlock strategy:
 * 1) Short HTMLAudioElement chirp in the same user gesture (unlocks iOS / WeChat)
 * 2) AudioContext create + resume in the same turn
 * 3) Immediate Web Audio chirp (bypasses master gain)
 * 4) Do NOT dispose on React remount — only on explicit exit
 * No HTML looping ambient — Web Audio beds only.
 */

type Nodes = {
  ctx: AudioContext;
  master: GainNode;
  cheerGain: GainNode;
  cheerPadA: OscillatorNode;
  cheerPadB: OscillatorNode;
  cheerPadC: OscillatorNode;
  cheerFilter: BiquadFilterNode;
  paperGain: GainNode;
  paper: AudioBufferSourceNode;
  tick: OscillatorNode;
  tickGain: GainNode;
  droneA: OscillatorNode;
  droneB: OscillatorNode;
  droneGain: GainNode;
  noise: AudioBufferSourceNode;
  noiseGain: GainNode;
  deep: OscillatorNode;
  deepGain: GainNode;
  breath: OscillatorNode;
  breathGain: GainNode;
  filter: BiquadFilterNode;
};

let nodes: Nodes | null = null;
let armed = false;
let arming: Promise<Nodes | null> | null = null;
let tickTimer: number | null = null;
let lastProgress = 0;
let lastActive = false;
let stingFired = false;
let resumeHooked = false;
let htmlUnlock: HTMLAudioElement | null = null;
let analyser: AnalyserNode | null = null;
const readyListeners = new Set<() => void>();
let heardConfirmed = false;

function notifyAudioReady() {
  if (!isArchiveAudioGraphRunning()) return;
  readyListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      /* ignore */
    }
  });
}

/** True when Web Audio graph is actually running. */
export function isArchiveAudioGraphRunning(): boolean {
  return Boolean(nodes && nodes.ctx.state === "running");
}

/** Ready for UX gates: Web Audio running, or reduced-motion. */
export function isArchiveAudioReady(): boolean {
  if (prefersArchiveReducedMotion()) return true;
  return isArchiveAudioGraphRunning();
}

/** User explicitly confirmed they can hear the ambient bed. */
export function hasConfirmedArchiveHearing(): boolean {
  return heardConfirmed || prefersArchiveReducedMotion();
}

export function confirmArchiveHearing(): void {
  heardConfirmed = true;
}

export function clearArchiveHearingConfirm(): void {
  heardConfirmed = false;
}

/**
 * RMS of master output — > ~0.01 means the graph is producing audible signal
 * (speakers still may be muted; pair with user confirm).
 */
export function sampleArchiveOutputLevel(): number {
  if (!analyser) return 0;
  try {
    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / data.length);
  } catch {
    return 0;
  }
}

export function isArchiveAudioProducingSignal(): boolean {
  if (prefersArchiveReducedMotion()) return true;
  if (!isArchiveAudioGraphRunning()) return false;
  // Sample a few times — oscillators may be near zero-crossing
  let peak = 0;
  for (let i = 0; i < 4; i++) {
    peak = Math.max(peak, sampleArchiveOutputLevel());
  }
  return peak > 0.008;
}

/** Enter archive only after engine runs + user confirmed hearing. */
export function canEnterArchiveAfterHearing(): boolean {
  if (prefersArchiveReducedMotion()) return true;
  return isArchiveAudioGraphRunning() && heardConfirmed;
}

export function onArchiveAudioReady(cb: () => void): () => void {
  readyListeners.add(cb);
  if (isArchiveAudioGraphRunning()) {
    try {
      cb();
    } catch {
      /* ignore */
    }
  }
  return () => {
    readyListeners.delete(cb);
  };
}

function makeNoiseBuffer(ctx: AudioContext, harsh = false) {
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const n = Math.random() * 2 - 1;
    data[i] = harsh ? n * 0.55 : n * 0.28;
  }
  return buf;
}

/** Tiny WAV (PCM) for one-shot HTMLAudio unlock chirp — iOS Safari. */
function makeToneWavUrl(
  freqs: number[],
  seconds = 0.35,
  volume = 0.22,
): string {
  const sampleRate = 22050;
  const n = Math.floor(sampleRate * seconds);
  const dataSize = n * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, i / 400) * Math.min(1, (n - i) / (sampleRate * 0.08));
    let sample = 0;
    for (const f of freqs) sample += Math.sin(2 * Math.PI * f * t);
    sample = (sample / freqs.length) * volume * env;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
  }
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

export function prefersArchiveReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
  );
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext ||
    null
  );
}

async function resumeContext(ctx: AudioContext) {
  for (let i = 0; i < 3; i++) {
    if (ctx.state === "running") return;
    try {
      await ctx.resume();
    } catch {
      /* retry */
    }
    if (ctx.state === "running") return;
    await new Promise((r) => setTimeout(r, 40));
  }
}

/** Near-silent HTML unlock — no audible 哒哒 chirp. */
async function unlockWithHtmlAudio(): Promise<boolean> {
  try {
    if (!htmlUnlock) {
      htmlUnlock = new Audio(makeToneWavUrl([40], 0.05, 0.0008));
      htmlUnlock.setAttribute("playsinline", "true");
      htmlUnlock.preload = "auto";
    }
    htmlUnlock.currentTime = 0;
    htmlUnlock.volume = 0.001;
    await htmlUnlock.play();
    return true;
  } catch {
    return false;
  }
}

function applyProgressToNodes(n: Nodes) {
  if (prefersArchiveReducedMotion()) {
    try {
      n.master.gain.setTargetAtTime(0, n.ctx.currentTime, 0.25);
    } catch {
      /* ignore */
    }
    return;
  }
  if (!lastActive) {
    n.master.gain.setTargetAtTime(0, n.ctx.currentTime, 0.3);
    return;
  }

  const d = lastProgress;
  const t = n.ctx.currentTime;

  const cheer = d < 0.22 ? 1 : d < 0.5 ? 1 - (d - 0.22) / 0.28 : 0;
  const dark = d < 0.28 ? 0 : d < 0.55 ? (d - 0.28) / 0.27 : 1;

  let vol: number;
  if (d < 0.35) {
    vol = 0.32 + d * 0.25;
  } else if (d < 0.7) {
    vol = 0.4 + (d - 0.35) * 0.35;
  } else if (d < 0.88) {
    vol = 0.52 + ((d - 0.7) / 0.18) * 0.28;
  } else {
    vol = 0.8 + ((d - 0.88) / 0.12) * 0.2;
  }

  // Snap then glide — setTarget alone from 0 stays near-silent too long on some browsers
  try {
    n.master.gain.cancelScheduledValues(t);
    n.master.gain.setValueAtTime(Math.max(n.master.gain.value, vol * 0.85), t);
    n.master.gain.setTargetAtTime(vol, t, 0.2);
  } catch {
    n.master.gain.value = vol;
  }

  n.cheerGain.gain.setTargetAtTime(0.22 * cheer, t, 0.4);
  n.cheerFilter.frequency.setTargetAtTime(3200 - dark * 2000, t, 0.45);
  n.cheerPadA.frequency.setTargetAtTime(261.63 + dark * 8, t, 0.6);
  n.cheerPadB.frequency.setTargetAtTime(329.63 - dark * 18, t, 0.6);
  n.cheerPadC.frequency.setTargetAtTime(392.0 - dark * 22, t, 0.6);

  n.paperGain.gain.setTargetAtTime(
    cheer * 0.03 + dark * (0.04 + d * 0.05),
    t,
    0.4,
  );
  n.droneA.frequency.setTargetAtTime(40 + dark * (18 + d * 12), t, 0.45);
  n.droneB.frequency.setTargetAtTime(69.2 + dark * (d * 40 - 10), t, 0.45);
  n.droneGain.gain.setTargetAtTime(
    0.03 * cheer + dark * (0.1 + d * 0.16),
    t,
    0.35,
  );
  n.filter.frequency.setTargetAtTime(1100 - dark * 500 + d * 400, t, 0.4);
  n.noiseGain.gain.setTargetAtTime(dark * d * 0.12, t, 0.35);

  const deepOn = Math.max(0, d - 0.35) * dark;
  n.deepGain.gain.setTargetAtTime(deepOn * 0.16, t, 0.4);
  n.breath.frequency.setTargetAtTime(0.12 + deepOn * 0.25, t, 0.45);
  n.breathGain.gain.setTargetAtTime(deepOn * 0.05, t, 0.45);
}

function hookResumeHelpers(ctx: AudioContext) {
  if (resumeHooked) return;
  resumeHooked = true;
  const kick = () => {
    void resumeContext(ctx).then(() => {
      if (nodes) applyProgressToNodes(nodes);
    });
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") kick();
  });
  window.addEventListener("focus", kick);
  window.addEventListener("pageshow", kick);
  // iOS often suspends on scroll / gesture end — keep poking while archive active
  window.addEventListener(
    "touchend",
    () => {
      void resumeContext(ctx);
    },
    { passive: true },
  );
}

function buildGraph(ctx: AudioContext): Nodes {
  const master = ctx.createGain();
  master.gain.value = 0.28; // audible ambient immediately (no click chirp)
  master.connect(ctx.destination);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  master.connect(analyser);

  const cheerGain = ctx.createGain();
  cheerGain.gain.value = 0.2;
  const cheerFilter = ctx.createBiquadFilter();
  cheerFilter.type = "lowpass";
  cheerFilter.frequency.value = 3200;
  cheerFilter.Q.value = 0.7;
  cheerGain.connect(cheerFilter);
  cheerFilter.connect(master);

  const cheerPadA = ctx.createOscillator();
  cheerPadA.type = "sine";
  cheerPadA.frequency.value = 261.63;
  cheerPadA.connect(cheerGain);
  const cheerPadB = ctx.createOscillator();
  cheerPadB.type = "triangle";
  cheerPadB.frequency.value = 329.63;
  cheerPadB.connect(cheerGain);
  const cheerPadC = ctx.createOscillator();
  cheerPadC.type = "sine";
  cheerPadC.frequency.value = 392.0;
  cheerPadC.connect(cheerGain);

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 1100;
  filter.connect(master);

  const paperGain = ctx.createGain();
  paperGain.gain.value = 0.02;
  paperGain.connect(filter);
  const paper = ctx.createBufferSource();
  paper.buffer = makeNoiseBuffer(ctx, false);
  paper.loop = true;
  paper.connect(paperGain);

  const tickGain = ctx.createGain();
  tickGain.gain.value = 0;
  tickGain.connect(master);
  const tick = ctx.createOscillator();
  tick.type = "triangle";
  tick.frequency.value = 523.25;
  tick.connect(tickGain);

  const droneGain = ctx.createGain();
  droneGain.gain.value = 0.03;
  droneGain.connect(filter);
  const droneA = ctx.createOscillator();
  droneA.type = "sine";
  droneA.frequency.value = 46;
  droneA.connect(droneGain);
  const droneB = ctx.createOscillator();
  droneB.type = "triangle";
  droneB.frequency.value = 69.2;
  droneB.connect(droneGain);

  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0;
  noiseGain.connect(filter);
  const noise = ctx.createBufferSource();
  noise.buffer = makeNoiseBuffer(ctx, true);
  noise.loop = true;
  noise.connect(noiseGain);

  const deepGain = ctx.createGain();
  deepGain.gain.value = 0;
  deepGain.connect(filter);
  const deep = ctx.createOscillator();
  deep.type = "sine";
  deep.frequency.value = 28;
  deep.connect(deepGain);

  // LFO into deep bus (gain node), not AudioParam — Edge is flaky with node→param
  const breathGain = ctx.createGain();
  breathGain.gain.value = 0;
  breathGain.connect(deepGain);
  const breath = ctx.createOscillator();
  breath.type = "sine";
  breath.frequency.value = 0.18;
  breath.connect(breathGain);

  cheerPadA.start();
  cheerPadB.start();
  cheerPadC.start();
  paper.start();
  tick.start();
  droneA.start();
  droneB.start();
  noise.start();
  deep.start();
  breath.start();

  return {
    ctx,
    master,
    cheerGain,
    cheerPadA,
    cheerPadB,
    cheerPadC,
    cheerFilter,
    paperGain,
    paper,
    tick,
    tickGain,
    droneA,
    droneB,
    droneGain,
    noise,
    noiseGain,
    deep,
    deepGain,
    breath,
    breathGain,
    filter,
  };
}

/**
 * MUST run synchronously inside click/touch handlers — before any `await`.
 * Edge/Chrome drop user-activation after the first await, so creating
 * AudioContext only after unlockWithHtmlAudio() left many Edge users silent.
 */
export function primeArchiveAudioSync(): boolean {
  if (prefersArchiveReducedMotion()) return true;
  try {
    // Near-silent HTML unlock (no audible 哒哒) — keeps iOS/Edge media gesture
    try {
      if (!htmlUnlock) {
        htmlUnlock = new Audio(makeToneWavUrl([40], 0.05, 0.0008));
        htmlUnlock.setAttribute("playsinline", "true");
        (htmlUnlock as HTMLAudioElement & { playsInline?: boolean }).playsInline =
          true;
        htmlUnlock.preload = "auto";
      }
      htmlUnlock.currentTime = 0;
      htmlUnlock.volume = 0.001;
      void htmlUnlock.play();
    } catch {
      /* ignore */
    }

    if (armed && nodes) {
      void nodes.ctx.resume();
      lastActive = true;
      if (lastProgress < 0.05) lastProgress = 0.08;
      applyProgressToNodes(nodes);
      notifyAudioReady();
      return nodes.ctx.state === "running" || nodes.ctx.state === "suspended";
    }

    const Ctx = getAudioContextConstructor();
    if (!Ctx) return false;

    let ctx: AudioContext;
    try {
      // latencyHint helps Chromium/Edge start the audio thread promptly
      ctx = new Ctx({ latencyHint: "interactive" });
    } catch {
      try {
        ctx = new Ctx();
      } catch {
        return false;
      }
    }

    // Resume in the same synchronous turn (do not await yet)
    void ctx.resume();

    let built: Nodes;
    try {
      built = buildGraph(ctx);
    } catch {
      try {
        void ctx.close();
      } catch {
        /* ignore */
      }
      return false;
    }

    nodes = built;
    armed = true;
    lastActive = true;
    if (lastProgress < 0.05) lastProgress = 0.08;
    hookResumeHelpers(ctx);
    applyProgressToNodes(built);
    notifyAudioReady();
    return true;
  } catch {
    return false;
  }
}

async function ensureArmed(): Promise<Nodes | null> {
  if (prefersArchiveReducedMotion()) return null;

  // Prefer sync prime if somehow not done yet (may fail on Edge if past gesture)
  if (!nodes) {
    primeArchiveAudioSync();
  }

  if (armed && nodes) {
    await resumeContext(nodes.ctx);
    await unlockWithHtmlAudio();
    await resumeContext(nodes.ctx);
    lastActive = true;
    applyProgressToNodes(nodes);
    notifyAudioReady();
    return nodes;
  }

  return nodes;
}

/** Call from any user gesture. Safe to spam. */
export function armArchiveAudioFromGesture() {
  try {
    primeArchiveAudioSync();
  } catch {
    /* ignore */
  }
  void ensureArmed()
    .then(() => {
      notifyAudioReady();
    })
    .catch(() => {});
}

/** Awaitable arm for CTA — call primeArchiveAudioSync() first in the click handler. */
export async function armArchiveAudioAndWait(): Promise<boolean> {
  if (prefersArchiveReducedMotion()) return true;
  try {
    if (!nodes) primeArchiveAudioSync();
    const n = await ensureArmed();
    if (n) {
      await resumeContext(n.ctx);
      lastActive = true;
      if (lastProgress < 0.05) lastProgress = 0.08;
      applyProgressToNodes(n);
    }
    notifyAudioReady();
    // suspended→running can lag a frame on Edge
    if (!isArchiveAudioGraphRunning() && n) {
      await new Promise((r) => setTimeout(r, 50));
      await resumeContext(n.ctx);
      applyProgressToNodes(n);
    }
    return isArchiveAudioGraphRunning();
  } catch {
    return false;
  }
}

export function setArchiveAudioProgress(progress: number, active: boolean) {
  lastProgress = Math.max(0, Math.min(1, progress));
  lastActive = active;
  const n = nodes;
  if (!n) return;
  if (n.ctx.state === "suspended" || n.ctx.state === "interrupted") {
    void resumeContext(n.ctx).then(() => {
      if (nodes) applyProgressToNodes(nodes);
    });
    return;
  }
  applyProgressToNodes(n);
}

export async function playArchiveJumpSting() {
  if (stingFired || prefersArchiveReducedMotion()) return;
  stingFired = true;

  let n: Nodes | null;
  try {
    n = await ensureArmed();
  } catch {
    return;
  }
  if (!n) return;

  const { ctx, master } = n;
  const now = ctx.currentTime;

  try {
    n.cheerGain.gain.setTargetAtTime(0, now, 0.04);
    n.paperGain.gain.setTargetAtTime(0, now, 0.05);
    n.droneGain.gain.setTargetAtTime(0, now, 0.05);
    n.noiseGain.gain.setTargetAtTime(0, now, 0.05);
    n.deepGain.gain.setTargetAtTime(0, now, 0.05);
    n.tickGain.gain.setTargetAtTime(0, now, 0.02);
  } catch {
    /* ignore */
  }

  master.gain.cancelScheduledValues(now);
  master.gain.setValueAtTime(Math.max(master.gain.value, 0.55), now);
  master.gain.linearRampToValueAtTime(0.04, now + 0.035);
  master.gain.linearRampToValueAtTime(1.0, now + 0.07);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);

  const sub = ctx.createOscillator();
  const subG = ctx.createGain();
  sub.type = "sine";
  sub.frequency.setValueAtTime(38, now);
  sub.frequency.exponentialRampToValueAtTime(18, now + 0.45);
  subG.gain.setValueAtTime(0.0001, now);
  subG.gain.exponentialRampToValueAtTime(1.35, now + 0.025);
  subG.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
  sub.connect(subG);
  subG.connect(master);
  sub.start(now);
  sub.stop(now + 0.6);

  const freqs = [110, 116.5, 165, 233];
  for (const f of freqs) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(f, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.38, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
    const f2 = ctx.createBiquadFilter();
    f2.type = "lowpass";
    f2.frequency.value = 900;
    o.connect(f2);
    f2.connect(g);
    g.connect(master);
    o.start(now);
    o.stop(now + 0.4);
  }

  const noiseBuf = makeNoiseBuffer(ctx, true);
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const ng = ctx.createGain();
  const nf = ctx.createBiquadFilter();
  nf.type = "bandpass";
  nf.frequency.setValueAtTime(220, now);
  nf.frequency.exponentialRampToValueAtTime(80, now + 0.3);
  nf.Q.value = 0.7;
  ng.gain.setValueAtTime(0.0001, now);
  ng.gain.exponentialRampToValueAtTime(1.15, now + 0.012);
  ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
  src.connect(nf);
  nf.connect(ng);
  ng.connect(master);
  src.start(now);
  src.stop(now + 0.55);
}

/** Only call on hard exit (jump scare → home), not on React remount. */
export function disposeArchiveAudio() {
  if (tickTimer) window.clearTimeout(tickTimer);
  tickTimer = null;
  try {
    htmlUnlock?.pause();
  } catch {
    /* ignore */
  }
  const n = nodes;
  if (!n) {
    armed = false;
    arming = null;
    stingFired = false;
    return;
  }
  try {
    n.master.gain.value = 0;
    n.cheerPadA.stop();
    n.cheerPadB.stop();
    n.cheerPadC.stop();
    n.paper.stop();
    n.tick.stop();
    n.droneA.stop();
    n.droneB.stop();
    n.noise.stop();
    n.deep.stop();
    n.breath.stop();
    void n.ctx.close();
  } catch {
    /* ignore */
  }
  nodes = null;
  analyser = null;
  armed = false;
  arming = null;
  stingFired = false;
  heardConfirmed = false;
}
