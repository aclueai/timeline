"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"
import { concat, recordAt, type PackedRecords } from "@/lib/aclue/pack"

const ROW = 56
const OVERSCAN = 8
const format = new Intl.NumberFormat("en-US")

type Part = { total: number; next: number | null; data: PackedRecords }

/**
 * Every record of one year, in a panel that draws only the rows on
 * screen. About 30 rows exist in the DOM whether the year holds 40
 * records or 40,000. Parts stream in one after another from
 * `${src}?part=N`, and rows are read straight out of the packed columns.
 */
export function LifelineRecords({
  src,
  year,
  onClose,
  className,
}: {
  src: string
  year: number
  onClose: () => void
  className?: string
}) {
  const [parts, setParts] = useState<PackedRecords[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    // Mounted with key={src}, so a new year starts from empty state.
    let live = true
    ;(async () => {
      for (let part: number | null = 0; part !== null && live; ) {
        const r = await fetch(`${src}?part=${part}`)
        const body = (await r.json()) as Part & { error?: string }
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`)
        if (!live) return
        setTotal(body.total)
        setParts((prev) => [...prev, body.data])
        part = body.next
      }
    })().catch((e) => live && setError(String(e.message || e)))
    return () => {
      live = false
    }
  }, [src])
  const data = useMemo(() => concat(parts), [parts])
  const loaded = data?.count ?? 0

  const [query, setQuery] = useState("")
  const rows = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    const all = Array.from({ length: data.count }, (_, i) => i)
    return q ? all.filter((i) => data.l[i].toLowerCase().includes(q)) : all
  }, [data, query])

  const scroller = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(600)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const observer = new ResizeObserver(() => setHeight(el.clientHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN)
  const last = Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + OVERSCAN)

  return (
    <aside
      data-lifeline-interactive=""
      className={cn(
        "lifeline-typeset fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-zinc-200 bg-white text-black shadow-2xl dark:border-zinc-800 dark:bg-zinc-950 dark:text-white",
        className,
      )}
      aria-label={`${year} records`}
    >
      <header className="flex items-baseline justify-between gap-4 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
        <div>
          <p className="text-[22px] leading-7 tabular-nums">{year}</p>
          <p className="text-[12px] text-zinc-500 tabular-nums">
            {error
              ? error
              : total === null
                ? "Loading…"
                : `${format.format(rows.length)} of ${format.format(total)} records${loaded < total ? ", loading" : ""}`}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="text-zinc-500 hover:text-black dark:hover:text-white">
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </header>
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          scroller.current?.scrollTo({ top: 0 })
        }}
        placeholder="Filter this year"
        className="border-b border-zinc-200 bg-transparent px-5 py-3 text-[14px] outline-none placeholder:text-zinc-400 dark:border-zinc-800"
      />
      <div
        ref={scroller}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="relative flex-1 overflow-y-auto overscroll-contain"
      >
        <ol style={{ height: rows.length * ROW }} className="relative">
          {rows.slice(first, last).map((index, i) => {
            const r = recordAt(data!, index)
            const date = new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
            const body = (
              <>
                <span className="w-14 shrink-0 text-[12px] tabular-nums text-zinc-500">{date}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px]">{r.label}</span>
                  <span className="block truncate text-[11px] text-zinc-500">{r.kind} · {r.source}</span>
                </span>
              </>
            )
            return (
              <li
                key={r.id}
                className="absolute inset-x-0 flex items-center border-b border-zinc-100 px-5 dark:border-zinc-900"
                style={{ top: (first + i) * ROW, height: ROW }}
              >
                {r.url ? (
                  <a href={r.url} target="_blank" rel="noreferrer" className="flex w-full items-center gap-3 hover:underline">
                    {body}
                  </a>
                ) : (
                  <span className="flex w-full items-center gap-3">{body}</span>
                )}
              </li>
            )
          })}
        </ol>
      </div>
    </aside>
  )
}
