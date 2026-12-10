// Read-only client for the aclue archive member API (archive.aclue.ai/api/v1).
// Auth: a workspace API token (Workspace > API tokens, "selected sources").
// Limit is 120 requests a minute, so callers page with limit=100.

const BASE = process.env.ARCHIVE_API_URL || "https://archive.aclue.ai/api/v1";
const CALL_TIMEOUT_MS = 25_000;

export type ArchiveRecord = {
  id: string; namespace: string; identity: string; kind: string;
  label: string | null; url: string | null; sourceId: string | null;
  scope: "public" | "operator" | "private"; occurredAt: string | null;
  currentObservationId: string | null;
};
type Page<T> = { data: T[]; nextCursor: string | null; hasMore: boolean };

export function archiveConfigured() {
  return Boolean(process.env.ARCHIVE_TOKEN);
}

async function call<T>(path: string, init?: RequestInit & { query?: Record<string, string | number | undefined> }): Promise<T> {
  const token = process.env.ARCHIVE_TOKEN;
  if (!token) throw new Error("archive not configured");
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(init?.query || {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  for (let attempt = 0; ; attempt++) {
    const started = Date.now()
    const r = await fetch(url, {
      ...init,
      // A call that hangs would hold the whole function until its limit.
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init?.headers || {}) },
      cache: "no-store",
    });
    console.log(`archive ${path.split("/").pop()} ${r.status} ${Date.now() - started}ms`)
    if (r.status === 429 && attempt < 3) {
      const wait = Number(r.headers.get("retry-after") || 2) * 1000;
      await new Promise((res) => setTimeout(res, Math.min(wait, 10_000)));
      continue;
    }
    if (!r.ok) throw new Error(`archive ${path.split("/").pop()} ${r.status}`);
    return r.json() as Promise<T>;
  }
}

let workspaceId: string | null = process.env.ARCHIVE_WORKSPACE_ID || null;
export async function workspace(): Promise<string> {
  if (workspaceId) return workspaceId;
  const { data } = await call<Page<{ id: string }>>("/workspaces", { query: { limit: 1 } });
  if (!data[0]) throw new Error("archive token sees no workspace");
  return (workspaceId = data[0].id);
}

const ws = async (p: string) => `/workspaces/${await workspace()}${p}`;

export async function find(query: string, limit = 20) {
  return call<Page<ArchiveRecord> & { semanticStatus?: string }>(await ws("/find"), {
    method: "POST", body: JSON.stringify({ query: query.slice(0, 500), limit }),
  });
}

export async function context(recordIds: string[], goal?: string, tokenBudget = 4000) {
  return call<{ data: Record<string, unknown> }>(await ws("/context"), {
    method: "POST",
    body: JSON.stringify({ recordIds: recordIds.slice(0, 50), ...(goal ? { goal: goal.slice(0, 1000) } : {}), tokenBudget }),
  });
}

export async function media(recordIds: string[]) {
  return call<{ data: { recordId: string; kind: "image" | "video"; url: string; posterUrl: string | null; expiresAt: string }[] }>(
    await ws("/media"), { method: "POST", body: JSON.stringify({ recordIds: recordIds.slice(0, 100) }) },
  );
}

export async function relations(recordId: string) {
  return call<Page<{ fromRecordId: string; toRecordId: string; type: string }>>(await ws(`/records/${recordId}/relations`), { query: { limit: 100 } });
}

export async function records(q: { cursor?: string; kind?: string; namespace?: string; source?: string; order?: "newest" | "oldest" } = {}) {
  return call<Page<ArchiveRecord>>(await ws("/records"), { query: { limit: 100, ...q } });
}

export async function changes(cursor?: string) {
  return call<{ data: { recordId: string; change: "upsert" | "remove"; at: string; record: ArchiveRecord | null }[]; nextCursor: string; hasMore: boolean }>(
    await ws("/changes"), { query: { limit: 100, cursor } },
  );
}
