import { isProgress, timeline } from "@/lib/aclue/store"
import { slice, yearRange } from "@/lib/aclue/pack"

// Every record of one year, packed, in parts of PART records so no
// response nears the 4.5 MB function limit. The client asks for
// ?part=0, 1, 2… until `next` is null.
export const maxDuration = 300

const PART = 15_000
const CACHE = { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400" }

export async function GET(req: Request, { params }: { params: Promise<{ year: string }> }) {
  const year = Number((await params).year)
  const part = Math.max(0, Number(new URL(req.url).searchParams.get("part") || 0) | 0)
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return Response.json({ error: "year" }, { status: 400 })
  if (!process.env.ARCHIVE_TOKEN) return Response.json({ error: "Set ARCHIVE_TOKEN." }, { status: 503 })
  try {
    const p = await timeline()
    if (isProgress(p)) return Response.json(p, { status: 202, headers: { "Cache-Control": "no-store" } })
    const [start, end] = yearRange(p, year)
    const from = Math.min(end, start + part * PART)
    const to = Math.min(end, from + PART)
    return Response.json(
      { total: end - start, next: to < end ? part + 1 : null, data: slice(p, from, to) },
      { headers: CACHE },
    )
  } catch (error) {
    console.error(error)
    return Response.json({ error: "The archive could not be read." }, { status: 502 })
  }
}
