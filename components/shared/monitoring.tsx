'use client'

import { Analytics } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { scrubUrl } from '@/lib/monitoring'

/** Vercel Analytics + Speed Insights con la URL sin query ni hash (ver `lib/monitoring.ts`). */
export function Monitoring() {
  return (
    <>
      <Analytics beforeSend={(event) => ({ ...event, url: scrubUrl(event.url) })} />
      <SpeedInsights beforeSend={(event) => ({ ...event, url: scrubUrl(event.url) })} />
    </>
  )
}
