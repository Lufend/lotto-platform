import { connection } from 'next/server'
import { getMember } from '@/lib/admin/session'
import { createServerSupabase } from '@/lib/supabase/server'
import { logApiError } from '@/lib/api/errors'
import { CSV_BOM, csvHeaderLine, toCsvRows } from '@/lib/admin/csv'
import { EXPORT_CONCURRENCY, EXPORT_PAGE_SIZE, parseTicketParams } from '@/lib/admin/ticket-list'
import { exportSegments, orderedExportStream, segmentStart } from '@/lib/admin/export-stream'
import { fetchExportPage, getTicketsRaffleByCode } from '@/lib/admin/tickets'
import { tenantTimeZone } from '@/lib/admin/raffles'

/** Hasta 60 s por exportación (100 000 boletos ≈ 100 llamadas de 1000, 4 a la vez). */
export const maxDuration = 60

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })

/**
 * GET /admin/boletos/export?rifa=<código>[&status=&seller=&source=&q=] — CSV (UTF-8 con BOM) de los boletos
 * de la rifa con los mismos filtros de la tabla. Solo admin/superadmin (vendedor → 403). Parte la rifa en tramos
 * de números y recorre cada uno con `admin_export_tickets` (1000 por llamada, por llave number/sign, sin conteo),
 * 4 tramos a la vez; el CSV sale en orden de número (lib/admin/export-stream.ts).
 */
export async function GET(req: Request): Promise<Response> {
  // Siempre por request (sesión): fuera del try para que el corte del prerender no se registre como error.
  await connection()
  let member: Awaited<ReturnType<typeof getMember>>
  try {
    member = await getMember()
  } catch (err) {
    logApiError('admin_export_member', err)
    return text('Ocurrió un error, intenta de nuevo.', 500)
  }
  if (!member) return text('Inicia sesión para exportar.', 401)
  if (member.role === 'seller') return text('No tienes permiso para hacer esto.', 403)

  const { filters, rifa } = parseTicketParams(new URL(req.url).searchParams)
  if (!rifa) return text('Falta la rifa.', 400)

  try {
    const [raffle, timeZone, supabase] = await Promise.all([
      getTicketsRaffleByCode(member.tenantId, rifa),
      tenantTimeZone(member.tenantId),
      createServerSupabase(),
    ])
    if (!raffle) return text('No encontramos la rifa.', 404)

    // La primera página antes de responder: un error aquí es un 500 limpio y no un archivo cortado.
    // `exportSegments` nunca devuelve una lista vacía (sin boletos o total 0: un solo tramo abierto).
    const segments = exportSegments(raffle.start_from, raffle.total_tickets, raffle.is_sign ? 12 : 1)
    const fetchPage = (seg: (typeof segments)[number], after: { number: number; sign: number }) =>
      fetchExportPage(supabase, raffle.id, filters, after, EXPORT_PAGE_SIZE, seg.before ?? undefined)
    const firstPage = await fetchPage(segments[0], segmentStart(segments[0]))

    const stream = orderedExportStream({
      segments,
      fetchPage,
      firstPage,
      pageSize: EXPORT_PAGE_SIZE,
      concurrency: EXPORT_CONCURRENCY,
      head: CSV_BOM + csvHeaderLine(),
      format: (items) => toCsvRows(items, raffle.digits, timeZone),
      onError: (err) => logApiError('admin_export_page', err),
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="boletos-${raffle.code.replace(/[^A-Za-z0-9_-]/g, '_')}.csv"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    logApiError('admin_export', err)
    return text('Ocurrió un error, intenta de nuevo.', 500)
  }
}
