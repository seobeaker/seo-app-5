import type { CheckResult, Health, HistoryEntry, HistoryList, HistoryRow } from "./types";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    try {
      const body = await r.json();
      if (body?.detail) msg = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch { /* not json */ }
    throw new Error(msg);
  }
  if (r.status === 204) return undefined as T;
  return r.json() as Promise<T>;
}

export const api = {
  health: () => req<Health>("/api/health"),
  check: (url: string, signal?: AbortSignal) =>
    req<CheckResult>("/api/check", { method: "POST", body: JSON.stringify({ url }), signal }),
  history: (params: Record<string, string>) => req<HistoryList>(`/api/history?${new URLSearchParams(params)}`),
  historyEntry: (id: number) => req<HistoryEntry>(`/api/history/${id}`),
  patchHistory: (id: number, body: Partial<Pick<HistoryRow, "label" | "pinned" | "light" | "title">>) =>
    req<{ ok: boolean }>(`/api/history/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteHistory: (id: number) => req<void>(`/api/history/${id}`, { method: "DELETE" }),
};
