import { after } from "next/server"
import { advance, isProgress, timeline } from "@/lib/aclue/store"
import { summarize } from "@/lib/aclue/pack"

// The rail: counts and highlights per year, a few KB at any archive size.
// The CDN serves it for five minutes and keeps the last copy for a day
// while a fresh one builds. A large archive lists in steps: until the
// first listing is complete, the answer is 202 with the records so far,
// and the work goes on after the reply.
export const maxDuration = 300

const CACHE = { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400" }
const BUILDING = { "Cache-Control": "no-store" }

export async function GET() {
  if (!process.env.ARCHIVE_TOKEN) {
    return Response.json({ error: "Set ARCHIVE_TOKEN to an aclue workspace API token." }, { status: 503 })
  }
  try {
    const t = await timeline()
    after(() => advance(250_000).catch((error) => console.error("timeline step", error)))
    if (isProgress(t)) return Response.json(t, { status: 202, headers: BUILDING })
    return Response.json(summarize(t), { headers: CACHE })
  } catch (error) {
    console.error(error)
    return Response.json({ error: "The archive could not be read." }, { status: 502 })
  }
}
