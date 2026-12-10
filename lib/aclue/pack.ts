/**
 * Columnar wire format for very large record lists.
 *
 * A list of 50,000 archive records as an array of objects repeats every
 * key 50,000 times and every kind and source name almost as often. Here
 * each field is one array, repeated strings are dictionary-coded, and
 * dates are whole days since 1970, so the payload is a fraction of the
 * size before gzip and parses in one pass on the client.
 */

export interface TimelineRecord {
  id: string
  kind: string
  source: string
  label: string
  url: string | null
  /** Milliseconds since epoch, UTC. */
  at: number
}

export interface PackedRecords {
  v: 1
  /** ISO time the pack was built. */
  builtAt: string
  count: number
  kinds: string[]
  sources: string[]
  id: string[]
  k: number[]
  s: number[]
  /** Days since 1970-01-01, UTC. */
  d: number[]
  /** Seconds into the day, so same-day records keep their order. */
  t: number[]
  l: string[]
  /** URL, or 0 when there is none. */
  u: (string | 0)[]
}

const DAY = 86_400_000

export function pack(records: TimelineRecord[], builtAt = new Date()): PackedRecords {
  const sorted = [...records].sort((a, b) => a.at - b.at)
  const kinds: string[] = []
  const sources: string[] = []
  const kindIndex = new Map<string, number>()
  const sourceIndex = new Map<string, number>()
  const code = (value: string, list: string[], index: Map<string, number>) => {
    let i = index.get(value)
    if (i === undefined) {
      i = list.push(value) - 1
      index.set(value, i)
    }
    return i
  }
  const out: PackedRecords = {
    v: 1, builtAt: builtAt.toISOString(), count: sorted.length,
    kinds, sources, id: [], k: [], s: [], d: [], t: [], l: [], u: [],
  }
  for (const r of sorted) {
    const day = Math.floor(r.at / DAY)
    out.id.push(r.id)
    out.k.push(code(r.kind, kinds, kindIndex))
    out.s.push(code(r.source, sources, sourceIndex))
    out.d.push(day)
    out.t.push(Math.round((r.at - day * DAY) / 1000))
    out.l.push(r.label)
    out.u.push(r.url ?? 0)
  }
  return out
}

/** Read one record back out of a pack without materializing the rest. */
export function recordAt(p: PackedRecords, i: number): TimelineRecord {
  return {
    id: p.id[i],
    kind: p.kinds[p.k[i]],
    source: p.sources[p.s[i]],
    label: p.l[i],
    url: p.u[i] || null,
    at: p.d[i] * DAY + p.t[i] * 1000,
  }
}

/** Index range [start, end) of the records in a UTC year. Packs are sorted by time. */
export function yearRange(p: PackedRecords, year: number): [number, number] {
  const from = Math.floor(Date.UTC(year, 0, 1) / DAY)
  const to = Math.floor(Date.UTC(year + 1, 0, 1) / DAY)
  return [lowerBound(p.d, from), lowerBound(p.d, to)]
}

function lowerBound(a: number[], value: number) {
  let lo = 0
  let hi = a.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (a[mid] < value) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Records [start, end) as their own pack, with dictionaries trimmed to what they use. */
export function slice(p: PackedRecords, start: number, end: number): PackedRecords {
  const kinds: string[] = []
  const sources: string[] = []
  const km = new Map<number, number>()
  const sm = new Map<number, number>()
  const remap = (i: number, map: Map<number, number>, from: string[], to: string[]) => {
    let j = map.get(i)
    if (j === undefined) map.set(i, (j = to.push(from[i]) - 1))
    return j
  }
  return {
    v: 1, builtAt: p.builtAt, count: end - start, kinds, sources,
    id: p.id.slice(start, end),
    k: p.k.slice(start, end).map((i) => remap(i, km, p.kinds, kinds)),
    s: p.s.slice(start, end).map((i) => remap(i, sm, p.sources, sources)),
    d: p.d.slice(start, end), t: p.t.slice(start, end),
    l: p.l.slice(start, end), u: p.u.slice(start, end),
  }
}

/** Joins packs that follow each other in time into one. */
export function concat(parts: PackedRecords[]): PackedRecords | null {
  if (parts.length === 0) return null
  if (parts.length === 1) return parts[0]
  const out: PackedRecords = { v: 1, builtAt: parts[0]?.builtAt ?? "", count: 0, kinds: [], sources: [], id: [], k: [], s: [], d: [], t: [], l: [], u: [] }
  const ki = new Map<string, number>()
  const si = new Map<string, number>()
  const code = (v: string, list: string[], index: Map<string, number>) => {
    let i = index.get(v)
    if (i === undefined) index.set(v, (i = list.push(v) - 1))
    return i
  }
  for (const p of parts) {
    const kmap = p.kinds.map((k) => code(k, out.kinds, ki))
    const smap = p.sources.map((s) => code(s, out.sources, si))
    out.count += p.count
    out.id.push(...p.id)
    out.k.push(...p.k.map((i) => kmap[i]))
    out.s.push(...p.s.map((i) => smap[i]))
    out.d.push(...p.d)
    out.t.push(...p.t)
    out.l.push(...p.l)
    out.u.push(...p.u)
  }
  return out
}

/** What the rail needs: per year, a count and a few highlight records. */
export interface TimelineSummary {
  builtAt: string
  count: number
  years: { year: number; count: number; highlights: TimelineRecord[] }[]
}

export function summarize(p: PackedRecords, highlights = 4): TimelineSummary {
  const years: TimelineSummary["years"] = []
  if (p.count) {
    const first = new Date(p.d[0] * DAY).getUTCFullYear()
    const last = new Date(p.d[p.count - 1] * DAY).getUTCFullYear()
    for (let year = first; year <= last; year++) {
      const [start, end] = yearRange(p, year)
      if (end === start) continue
      years.push({ year, count: end - start, highlights: spread(start, end, highlights).map((i) => recordAt(p, i)) })
    }
  }
  return { builtAt: p.builtAt, count: p.count, years }
}

/** n indexes evenly spread over [start, end). */
function spread(start: number, end: number, n: number) {
  const count = end - start
  if (count <= n) return Array.from({ length: count }, (_, i) => start + i)
  const step = count / n
  return Array.from({ length: n }, (_, i) => start + Math.floor(i * step))
}
