import { get, put } from "@vercel/blob"
import * as archive from "./client"
import { pack, recordAt, type PackedRecords, type TimelineRecord } from "./pack"

/**
 * Keeps a copy of the archive's dated records and keeps it current.
 *
 * A large archive takes longer to list than one function may run, so the
 * listing goes in steps that each stop at a time budget and save where
 * they stopped. With BLOB_READ_WRITE_TOKEN set, the saved state lives in
 * the private Blob store, so every instance, and the next request after a
 * cold start, carries on from it. Readers always get the last complete
 * timeline while a new one is listed. Once complete, a warm instance reads
 * only the change feed from its saved cursor.
 */

const KINDS = (process.env.ACLUE_TIMELINE_KINDS || "")
  .split(",").map((k) => k.trim()).filter(Boolean)
const FULL_RELIST_MS = 6 * 60 * 60 * 1000 // a few research changes skip the feed
const CATCH_UP_MS = 60 * 1000 // read the change feed at most once a minute
const STORE = "aclue/timeline.json"

type Build = { records: Map<string, TimelineRecord>; cursor: string; page: string | null; startedAt: number }
type Live = { records: Map<string, TimelineRecord>; cursor: string; listedAt: number; checkedAt: number; packed: PackedRecords }
type State = { live: Live | null; build: Build | null }

type Saved = {
  v: 2
  live: { cursor: string; listedAt: number; checkedAt: number; packed: PackedRecords } | null
  build: { cursor: string; page: string | null; startedAt: number; packed: PackedRecords } | null
}

export type Progress = { ready: false; records: number }

let state: State | null = null
let inflight: Promise<void> | null = null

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

function unpack(p: PackedRecords) {
  const records = new Map<string, TimelineRecord>()
  for (let i = 0; i < p.count; i++) {
    const r = recordAt(p, i)
    records.set(r.id, r)
  }
  return records
}

const blob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN)

async function load(): Promise<State> {
  if (!blob()) return { live: null, build: null }
  const r = await get(STORE, { access: "private", useCache: false }).catch(() => null)
  if (!r || r.statusCode !== 200) return { live: null, build: null }
  const saved = (await new Response(r.stream).json().catch(() => null)) as Saved | null
  if (!saved || saved.v !== 2) return { live: null, build: null }
  return {
    live: saved.live && { ...saved.live, records: unpack(saved.live.packed) },
    build: saved.build && { ...saved.build, records: unpack(saved.build.packed) },
  }
}

async function save(s: State) {
  if (!blob()) return
  const saved: Saved = {
    v: 2,
    live: s.live && { cursor: s.live.cursor, listedAt: s.live.listedAt, checkedAt: s.live.checkedAt, packed: s.live.packed },
    build: s.build && { cursor: s.build.cursor, page: s.build.page, startedAt: s.build.startedAt, packed: pack([...s.build.records.values()]) },
  }
  await put(STORE, JSON.stringify(saved), {
    access: "private", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json",
  }).catch((error) => console.error("timeline save", error))
}

async function startBuild(): Promise<Build> {
  // Take the cursor first, so nothing that changes during the listing is lost.
  const { nextCursor: cursor } = await archive.changes()
  return { records: new Map(), cursor, page: null, startedAt: Date.now() }
}

/** Lists record pages until the listing ends or the deadline passes. */
async function list(b: Build, deadline: number): Promise<boolean> {
  do {
    const page = await archive.records({ cursor: b.page ?? undefined, order: "oldest" })
    for (const r of page.data) {
      const t = toTimeline(r)
      if (t) b.records.set(t.id, t)
    }
    b.page = page.hasMore && page.nextCursor ? page.nextCursor : null
    if (!b.page) return true
  } while (Date.now() < deadline)
  return false
}

async function catchUp(l: Live, deadline: number): Promise<boolean> {
  let changed = false
  do {
    const page = await archive.changes(l.cursor)
    for (const c of page.data) {
      const t = c.change === "upsert" && c.record ? toTimeline(c.record) : null
      if (t) l.records.set(t.id, t)
      else if (!l.records.delete(c.recordId)) continue
      changed = true
    }
    l.cursor = page.nextCursor
    if (!page.hasMore) break
  } while (Date.now() < deadline)
  l.checkedAt = Date.now()
  if (changed) l.packed = pack([...l.records.values()])
  return changed
}

async function step(budgetMs: number) {
  const deadline = Date.now() + budgetMs
  // Until a timeline is complete, another instance may have listed further.
  if (!state?.live) state = await load()
  const s = state
  const { live } = s
  if (!s.build && (!live || Date.now() - live.listedAt > FULL_RELIST_MS)) s.build = await startBuild()
  if (s.build) {
    // A failed page (a timeout, the archive's rate limit) keeps the pages
    // listed before it, and the next step goes on from there.
    const done = await list(s.build, deadline).catch(async (error) => {
      await save(s)
      throw error
    })
    if (done) {
      const b = s.build
      s.live = { records: b.records, cursor: b.cursor, listedAt: b.startedAt, checkedAt: 0, packed: pack([...b.records.values()]) }
      s.build = null
    }
    await save(s)
    return
  }
  if (live && Date.now() - live.checkedAt > CATCH_UP_MS) {
    try {
      if (await catchUp(live, deadline)) await save(s)
    } catch (error) {
      // A 410 means the cursor is older than 90 days: list again.
      if (String(error).includes(" 410")) {
        s.build = await startBuild()
        await save(s)
      } else throw error
    }
  }
}

/** Runs one bounded step of listing or catching up; one at a time per instance. */
export function advance(budgetMs: number): Promise<void> {
  inflight ??= step(budgetMs).finally(() => {
    inflight = null
  })
  return inflight
}

/**
 * The last complete timeline, or how far its first listing has got.
 * Waits up to budgetMs for listing work when nothing complete exists yet.
 */
export async function timeline(budgetMs = 8_000): Promise<PackedRecords | Progress> {
  if (!state?.live) await advance(budgetMs)
  const s = state
  if (s?.live) return s.live.packed
  return { ready: false, records: s?.build?.records.size ?? 0 }
}

export const isProgress = (t: PackedRecords | Progress): t is Progress => "ready" in t
