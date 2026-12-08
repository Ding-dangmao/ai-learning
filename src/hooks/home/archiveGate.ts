/**
 * Easter-egg gates for「档案」叙事体验（产品名仍是 TOPC全链路辅助学习）.
 * Browser → /study-api → 1Panel Postgres `topc_learn` only. Never query DB from the FE.
 */

import { loadStoredSession } from "@/integrations/topc-auth/client";

const INVITE_KEY = "topc.archive.login-invite";

const LEGACY_LS_KEYS = [
  "topc.archive.triggered.v1",
  "topc.archive.triggered.v2",
  "topc.archive.triggered.v3",
  "topc.archive.triggered.v4",
  "topc.archive.triggered.v5",
  "topc.archive.anon.v1",
  "topc.archive.anon-triggered.v1",
  "topc.archive.learn-chance.v1",
  "topc.archive.login-invite.v1",
  "topc.archive.reset-ack.v1:112303250116",
];

export type ArchiveIdentity = {
  userId?: string | null;
  username?: string | null;
};

type Settings = {
  enabled: boolean;
  unlockHour: number;
  allowlist: string[];
};

const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  unlockHour: 20,
  allowlist: [],
};

let settingsCache: Settings | null = null;
let claimCache: { userId: string; claimed: boolean } | null = null;

function studyApiBase(): string {
  return "/study-api";
}

function authHeaders(): HeadersInit {
  const token = loadStoredSession()?.access_token;
  return token
    ? { Accept: "application/json", Authorization: `Bearer ${token}` }
    : { Accept: "application/json" };
}

async function apiGet<T>(path: string, auth = false): Promise<T | null> {
  try {
    const res = await fetch(`${studyApiBase()}${path}`, {
      headers: auth ? authHeaders() : { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { code?: number; data?: T };
    if (body.code !== 0) return null;
    return (body.data ?? null) as T | null;
  } catch {
    return null;
  }
}

async function apiPost<T>(path: string, payload: unknown): Promise<T | null> {
  try {
    const res = await fetch(`${studyApiBase()}${path}`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { code?: number; data?: T };
    if (body.code !== 0) return null;
    return (body.data ?? null) as T | null;
  } catch {
    return null;
  }
}

function asIdentity(
  identity?: ArchiveIdentity | string | null,
): ArchiveIdentity {
  return typeof identity === "string" || identity == null
    ? { userId: identity }
    : identity;
}

function scrubLegacyLocalState(): void {
  try {
    for (const key of LEGACY_LS_KEYS) localStorage.removeItem(key);
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith("topc.archive.reset-ack.")) localStorage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}

/** Backend eligibility for login invite (learning footprint + claim + hour).
 *  Returns null on transport/API failure (caller must NOT clear invite).
 */
export async function fetchEggEligibility(): Promise<{
  eligible: boolean;
  learning?: string;
  claimed?: boolean;
} | null> {
  return apiGet("/egg/eligibility", true);
}

/** True when study-api responded with a decisive eligibility payload. */
export function isEggEligibilityDecisive(
  gate: { eligible?: boolean } | null | undefined,
): gate is { eligible: boolean } {
  return gate != null && typeof gate.eligible === "boolean";
}

export async function hydrateArchiveSettings(): Promise<Settings> {
  scrubLegacyLocalState();
  const data = await apiGet<{
    enabled?: boolean;
    unlock_hour?: number;
    allowlist?: string[];
  }>("/egg/settings");
  if (!data) {
    settingsCache = DEFAULT_SETTINGS;
    return DEFAULT_SETTINGS;
  }
  settingsCache = {
    enabled: data.enabled !== false,
    unlockHour:
      typeof data.unlock_hour === "number"
        ? data.unlock_hour
        : DEFAULT_SETTINGS.unlockHour,
    allowlist: Array.isArray(data.allowlist)
      ? data.allowlist.map((s) => String(s).trim()).filter(Boolean)
      : [],
  };
  return settingsCache;
}

function settings(): Settings {
  return settingsCache ?? DEFAULT_SETTINGS;
}

export function isArchiveAllowlisted(identity?: ArchiveIdentity | null): boolean {
  const list = settings().allowlist;
  if (!list.length) return true;
  const candidates = [identity?.username, identity?.userId]
    .filter(Boolean)
    .map((s) => String(s).trim());
  return candidates.some((c) => list.includes(c));
}

export function isAfterArchiveHour(now = new Date()): boolean {
  return now.getHours() >= settings().unlockHour;
}

export function isArchiveEggEnabled(): boolean {
  return settings().enabled;
}

export async function hydrateArchiveClaim(
  userId?: string | null,
): Promise<boolean> {
  const uid = userId ? String(userId) : "";
  if (!uid) {
    claimCache = null;
    return false;
  }
  const data = await apiGet<{ claimed?: boolean }>("/egg/claim", true);
  const claimed = Boolean(data?.claimed);
  claimCache = { userId: uid, claimed };
  return claimed;
}

export function clearArchiveClaimCache(): void {
  claimCache = null;
}

export async function hydrateArchiveGate(userId?: string | null): Promise<void> {
  await hydrateArchiveSettings();
  if (userId) await hydrateArchiveClaim(userId);
  else clearArchiveClaimCache();
}

export function hasTriggeredArchive(
  identity?: ArchiveIdentity | string | null,
): boolean {
  const id = asIdentity(identity);
  const uid = id.userId ? String(id.userId) : "";
  if (!uid) return true;
  if (claimCache?.userId === uid) return claimCache.claimed;
  return false;
}

export function markArchiveTriggered(
  identity?: ArchiveIdentity | string | null,
  source = "client",
): void {
  const id = asIdentity(identity);
  const uid = id.userId ? String(id.userId) : "";
  if (!uid) return;
  claimCache = { userId: uid, claimed: true };
  void apiPost("/egg/claim", { source });
}

function baseEligible(
  identity?: ArchiveIdentity | null,
  now = new Date(),
): boolean {
  if (!isArchiveEggEnabled()) return false;
  if (!isArchiveAllowlisted(identity)) return false;
  if (!identity?.userId) return false;
  if (hasTriggeredArchive(identity)) return false;
  return isAfterArchiveHour(now);
}

export function canUnlockArchive(
  identity?: ArchiveIdentity | string | null,
  now = new Date(),
): boolean {
  return baseEligible(asIdentity(identity), now);
}

export function canInviteArchiveOnLogin(
  identity?: ArchiveIdentity | null,
  now = new Date(),
): boolean {
  return baseEligible(identity ?? null, now);
}

export async function prepareArchiveLoginInvite(
  userId: string,
  username?: string | null,
): Promise<void> {
  const uid = String(userId);
  await hydrateArchiveGate(uid);
  if (!canInviteArchiveOnLogin({ userId: uid, username })) return;
  try {
    sessionStorage.setItem(
      INVITE_KEY,
      JSON.stringify({
        userId: uid,
        username: username || null,
        at: Date.now(),
      }),
    );
  } catch {
    /* ignore */
  }
}

export function peekArchiveLoginInvite(): {
  userId: string;
  username?: string | null;
  at: number;
} | null {
  try {
    const raw = sessionStorage.getItem(INVITE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      userId?: string;
      username?: string | null;
      at?: number;
    };
    if (!parsed?.userId) return null;
    return {
      userId: parsed.userId,
      username: parsed.username,
      at: parsed.at || Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearArchiveLoginInvite(): void {
  try {
    sessionStorage.removeItem(INVITE_KEY);
  } catch {
    /* ignore */
  }
}
