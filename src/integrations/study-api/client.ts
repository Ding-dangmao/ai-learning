/** Browser → study-api only. Never import supabase for new data access. */

import { loadStoredSession } from "@/integrations/topc-auth/client";

const BASE = "/study-api";

type Envelope<T> = { code: number; message: string; data: T };

function authHeaders(json = false): HeadersInit {
  const token = loadStoredSession()?.access_token;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (json) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function parse<T>(res: Response): Promise<T> {
  const body = (await res.json()) as Envelope<T> & { detail?: string };
  if (!res.ok || body.code !== 0) {
    throw new Error(body.message || body.detail || `study-api ${res.status}`);
  }
  return body.data;
}

export const studyApi = {
  async get<T>(path: string, auth = true): Promise<T> {
    const res = await fetch(`${BASE}${path}`, {
      headers: auth ? authHeaders() : { Accept: "application/json" },
    });
    return parse<T>(res);
  },

  async post<T>(path: string, payload?: unknown): Promise<T> {
    const res = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: authHeaders(true),
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    return parse<T>(res);
  },

  async patch<T>(path: string, payload: unknown, keepalive = false): Promise<T> {
    const res = await fetch(`${BASE}${path}`, {
      method: "PATCH",
      headers: authHeaders(true),
      body: JSON.stringify(payload),
      keepalive,
    });
    return parse<T>(res);
  },
};
