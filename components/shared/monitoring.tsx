'use client'

import { Analytics } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { scrubEvent } from '@/lib/monitoring'

/** Vercel Analytics + Speed Insights sin PII: sin panel ni `/super`, sin query, hash ni números largos (`lib/monitoring.ts`). */
export function Monitoring() {
  return (
    <>
      <Analytics beforeSend={scrubEvent} />
      <SpeedInsights beforeSend={scrubEvent} />
    </>
  )
}
