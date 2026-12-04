import { timeline } from "@/lib/aclue/store"
import { summarize } from "@/lib/aclue/pack"

// The rail: counts and highlights per year, a few KB at any archive size.
// The CDN serves it for five minutes and keeps the last copy for a day
// while a fresh one builds, so the archive API sees about one sync per
// five minutes however many people are looking.
export const maxDuration = 300

const CACHE = { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400" }

export async function GET() {
  if (!process.env.ARCHIVE_TOKEN) {
    return Response.json({ error: "Set ARCHIVE_TOKEN to an aclue workspace API token." }, { status: 503 })
  }
  try {
    return Response.json(summarize(await timeline()), { headers: CACHE })
  } catch (error) {
    console.error(error)
    return Response.json({ error: "The archive could not be read." }, { status: 502 })
  }
}
