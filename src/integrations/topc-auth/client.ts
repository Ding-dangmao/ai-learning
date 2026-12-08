/** TOPC 统一账号登录：经 BookGraph 后端验密并签发本系统会话（密钥不下发浏览器）。 */

export type TopcAuthUser = {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  external_source?: string;
  external_source_id?: string;
  oj_role_id?: number | null;
  status?: string;
  bio?: string | null;
  timezone?: string | null;
  learning_style?: string | null;
  preferred_pace?: string | null;
  content_complexity?: string | null;
  learning_goals?: string | null;
  preferred_formats?: string[];
  notification_prefs?: Record<string, unknown>;
  extra_attrs?: Record<string, unknown>;
  last_login_at?: string | null;
};

export type TopcAuthSession = {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: TopcAuthUser;
};

const STORAGE_KEY = "topc_learn_auth_session";

function apiBase(): string {
  const raw = (import.meta.env.VITE_BOOKGRAPH_API_BASE as string | undefined)?.trim();
  // Default: same-origin /bg-api (Vite/OpenResty proxy → BookGraph). Avoid LAN :8088.
  if (raw === undefined || raw === "") return "/bg-api";
  return raw.replace(/\/$/, "");
}

type Envelope<T> = { code: number; message: string; data: T };

async function parseError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
    if (typeof body?.message === "string" && body.message !== "ok") return body.message;
  } catch {
    /* ignore */
  }
  return `登录失败（HTTP ${res.status}）`;
}

async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  timeoutMs = 12000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("请求超时，请稍后重试");
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function loginWithStudentId(
  username: string,
  password: string,
): Promise<TopcAuthSession> {
  const res = await fetchWithTimeout(`${apiBase()}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ username: username.trim(), password }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  const body = (await res.json()) as Envelope<TopcAuthSession>;
  if (body.code !== 0 || !body.data?.access_token || !body.data?.user?.id) {
    throw new Error(body.message || "登录失败");
  }
  return body.data;
}

export async function logoutSession(accessToken: string | null): Promise<void> {
  if (!accessToken) return;
  try {
    await fetchWithTimeout(
      `${apiBase()}/api/auth/logout`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
      },
      5000,
    );
  } catch {
    /* ignore network errors on logout */
  }
}

export async function fetchMe(accessToken: string): Promise<TopcAuthUser> {
  const res = await fetchWithTimeout(`${apiBase()}/api/auth/me`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  }, 8000);
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  const body = (await res.json()) as Envelope<TopcAuthUser>;
  if (body.code !== 0 || !body.data?.id) {
    throw new Error(body.message || "会话无效");
  }
  return body.data;
}

export function loadStoredSession(): TopcAuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TopcAuthSession;
    if (!parsed?.access_token || !parsed?.user?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function storeSession(session: TopcAuthSession | null): void {
  try {
    if (session) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    /* ignore */
  }
}

/** Shape compatible with existing useAuth consumers that expect supabase-like Session/User. */
export function toCompatSession(session: TopcAuthSession) {
  const username = session.user.username;
  const user = {
    // Always string — JSON may decode numeric ids; invite flag compares strictly.
    id: String(session.user.id),
    email: session.user.email || `${username}@topc.local`,
    app_metadata: { provider: "topc", external_source: session.user.external_source },
    user_metadata: {
      username,
      display_name: session.user.display_name,
      full_name: session.user.display_name,
    },
    aud: "authenticated",
    role: "authenticated",
    created_at: new Date().toISOString(),
  };
  return {
    access_token: session.access_token,
    token_type: session.token_type || "Bearer",
    expires_in: session.expires_in,
    expires_at: Math.floor(Date.now() / 1000) + (session.expires_in || 0),
    refresh_token: "",
    user,
  };
}
