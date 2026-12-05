"use client"

import { createContext, useContext } from "react"
import { cn } from "@/lib/utils"
import type { LifelineMarker } from "./types"

const LifelineMoreContext = createContext<
  ((marker: LifelineMarker) => void) | undefined
>(undefined)

export const LifelineMoreProvider = LifelineMoreContext.Provider

const format = new Intl.NumberFormat("en-US")

/**
 * The "+N more" line under a marker's highlights. Renders nothing when
 * the marker has no hidden records or nobody is listening.
 */
export function LifelineMore({
  marker,
  className,
}: {
  marker: LifelineMarker
  className?: string
}) {
  const onMore = useContext(LifelineMoreContext)
  if (!marker.more || !onMore) return null
  return (
    <button
      type="button"
      data-lifeline-interactive=""
      onClick={() => onMore(marker)}
      className={cn(
        "text-left text-[13px] leading-5 tabular-nums underline decoration-zinc-300 underline-offset-4 transition-colors hover:decoration-current dark:decoration-zinc-700",
        className,
      )}
    >
      +{format.format(marker.more)} more
    </button>
  )
}
