/**
 * Monitoreo (Vercel Web Analytics + Speed Insights). Sin PII: a Vercel solo llega origen + ruta; la query
 * (búsquedas por teléfono o nombre del panel, `next=`, tokens) y el hash (tokens de Supabase) se quitan.
 */
export function scrubUrl(url: string): string {
  try {
    const u = new URL(url)
    return u.origin + u.pathname
  } catch {
    return url.split(/[?#]/)[0]
  }
}

/** Solo en builds de producción desplegados en Vercel (los scripts se sirven desde `/_vercel/…` del mismo origen). */
export function monitoringEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === 'production' && env.VERCEL === '1'
}
