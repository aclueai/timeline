import * as archive from "./client"
import { pack, type PackedRecords, type TimelineRecord } from "./pack"

/**
 * Keeps a copy of the archive's dated records in memory and current.
 *
 * The first request pages every record once (100 a call, inside the
 * API's 120 a minute). After that, a warm instance reads only the
 * change feed from its saved cursor, so a refresh of a 50,000-record
 * archive costs one or two calls instead of five hundred. The packed
 * result is rebuilt only when something changed.
 */

const KINDS = (process.env.ACLUE_TIMELINE_KINDS || "")
  .split(",").map((k) => k.trim()).filter(Boolean)
const FULL_RELIST_MS = 6 * 60 * 60 * 1000 // a few research changes skip the feed

type State = {
  records: Map<string, TimelineRecord>
  cursor: string
  listedAt: number
  packed: PackedRecords | null
}

let state: State | null = null
let inflight: Promise<PackedRecords> | null = null

function toTimeline(r: archive.ArchiveRecord): TimelineRecord | null {
  if (!r.occurredAt) return null
  if (KINDS.length && !KINDS.includes(r.kind)) return null
  const at = Date.parse(r.occurredAt)
  if (Number.isNaN(at)) return null
  return {
    id: r.id,
    kind: r.kind,
    source: r.namespace,
    label: (r.label || r.identity || r.kind).replace(/\s+/g, " ").trim().slice(0, 240),
    url: r.url,
    at,
  }
}

async function listAll(): Promise<State> {
  // Take the cursor first, so nothing that changes during the listing is lost.
  const { nextCursor: cursor } = await archive.changes()
  const records = new Map<string, TimelineRecord>()
  let next: string | undefined
  do {
    const page = await archive.records({ cursor: next, order: "oldest" })
    for (const r of page.data) {
      const t = toTimeline(r)
      if (t) records.set(t.id, t)
    }
    next = page.hasMore && page.nextCursor ? page.nextCursor : undefined
  } while (next)
  return { records, cursor, listedAt: Date.now(), packed: null }
}

async function catchUp(s: State): Promise<boolean> {
  let changed = false
  for (let i = 0; i < 50; i++) {
    const page = await archive.changes(s.cursor)
    for (const c of page.data) {
      const t = c.change === "upsert" && c.record ? toTimeline(c.record) : null
      if (t) s.records.set(t.id, t)
      else if (s.records.delete(c.recordId) === false && !t) continue
      changed = true
    }
    s.cursor = page.nextCursor
    if (!page.hasMore) break
  }
  return changed
}

async function refresh(): Promise<PackedRecords> {
  try {
    if (!state || Date.now() - state.listedAt > FULL_RELIST_MS) {
      state = await listAll()
    } else if (await catchUp(state)) {
      state.packed = null
    }
  } catch (error) {
    // A 410 means the cursor is older than 90 days: list again next time.
    if (String(error).includes(" 410")) state = null
    if (state?.packed) return state.packed
    throw error
  }
  state.packed ??= pack([...state.records.values()])
  return state.packed
}

/** The packed timeline, refreshed at most once per call in flight. */
export function timeline(): Promise<PackedRecords> {
  inflight ??= refresh().finally(() => {
    inflight = null
  })
  return inflight
}
