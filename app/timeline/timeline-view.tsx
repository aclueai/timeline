"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Lifeline } from "@/components/lifeline/lifeline"
import { LifelineRecords } from "@/components/lifeline/lifeline-records"
import type { LifelineMarker } from "@/components/lifeline/types"
import type { TimelineSummary } from "@/lib/aclue/pack"
import { summaryToMarkers } from "@/lib/aclue/to-lifeline"

/**
 * Draws an aclue archive on the Lifeline rail. The rail loads a few KB
 * of per-year highlights; a year's full list loads only when its
 * "+N more" is opened.
 */
export function TimelineView({ title, src = "/api/timeline" }: { title: string; src?: string }) {
  const [summary, setSummary] = useState<TimelineSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    fetch(src)
      .then(async (r) => {
        const body = await r.json()
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`)
        if (live) setSummary(body)
      })
      .catch((e) => live && setError(String(e.message || e)))
    return () => {
      live = false
    }
  }, [src])

  const markers = useMemo(() => (summary ? summaryToMarkers(summary) : []), [summary])
  const [year, setYear] = useState<number | null>(null)
  const onMore = useCallback((marker: LifelineMarker) => setYear(marker.year), [])
  const close = useCallback(() => setYear(null), [])

  if (error) return <p className="p-8 text-sm text-zinc-500">{error}</p>
  if (!summary) return <p className="p-8 text-sm text-zinc-500">Reading the archive…</p>
  if (!markers.length) return <p className="p-8 text-sm text-zinc-500">No dated records yet.</p>
  return (
    <>
      <Lifeline markers={markers} birthYear={markers[0].year} title={title} className="h-full" labels={["Records", "Year"]} onMore={onMore} />
      {year !== null && <LifelineRecords key={year} src={`${src}/${year}`} year={year} onClose={close} />}
    </>
  )
}
