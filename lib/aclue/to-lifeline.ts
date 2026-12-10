import type { LifelineEvent, LifelineMarker } from "@/components/lifeline/types"
import type { TimelineSummary } from "./pack"

const format = new Intl.NumberFormat("en-US")

/**
 * One Lifeline marker per year that has records: a few highlights
 * spread across the year, and the rest counted behind "+N more". The
 * rail is the same size whether the archive holds 400 records or 400,000.
 */
export function summaryToMarkers(summary: TimelineSummary): LifelineMarker[] {
  return summary.years.map(({ year, count, highlights }) => {
    const events: LifelineEvent[] = highlights.map((r) => {
      const month = new Date(r.at).toLocaleString("en-US", { month: "short", timeZone: "UTC" })
      return r.url
        ? [{ type: "text", value: `${month} · ` }, { type: "link", value: r.label, href: r.url }]
        : `${month} · ${r.label}`
    })
    return {
      id: `y${year}`,
      year,
      age: `${format.format(count)} records`,
      events,
      more: count - events.length || undefined,
    }
  })
}
