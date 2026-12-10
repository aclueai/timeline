import { LifelineNav, LifelineShell, LifelineStage } from "@/components/lifeline-shell"
import { TimelineView } from "./timeline-view"

const TITLE = process.env.TIMELINE_TITLE || "Timeline"

export const metadata = { title: TITLE }

export default function TimelinePage() {
  return (
    <LifelineShell>
      <LifelineNav logo={<span className="text-sm font-medium">{TITLE}</span>} />
      <LifelineStage>
        <TimelineView title={TITLE} />
      </LifelineStage>
    </LifelineShell>
  )
}
