import { connection } from 'next/server'
import { getMember } from '@/lib/admin/session'
import { createServerSupabase } from '@/lib/supabase/server'
import { logApiError } from '@/lib/api/errors'
import { CSV_BOM, csvHeaderLine, toCsvRows } from '@/lib/admin/csv'
import { EXPORT_PAGE_SIZE, parseTicketParams } from '@/lib/admin/ticket-list'
import { fetchTicketPage, getTicketsRaffleByCode } from '@/lib/admin/tickets'
import { tenantTimeZone } from '@/lib/admin/raffles'

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })

/**
 * GET /admin/boletos/export?rifa=<código>[&status=&seller=&source=&q=] — CSV (UTF-8 con BOM) de los boletos
 * de la rifa con los mismos filtros de la tabla. Solo admin/superadmin (vendedor → 403). Recorre todas las
 * páginas de `admin_list_tickets` (200 por llamada) y las va enviando conforme llegan.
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
    const first = await fetchTicketPage(supabase, raffle.id, filters, 0, EXPORT_PAGE_SIZE)
    const encoder = new TextEncoder()
    let offset = first.items.length
    const total = first.total

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(CSV_BOM + csvHeaderLine() + toCsvRows(first.items, raffle.digits, timeZone)))
        if (first.items.length === 0 || offset >= total) controller.close()
      },
      async pull(controller) {
        try {
          const page = await fetchTicketPage(supabase, raffle.id, filters, offset, EXPORT_PAGE_SIZE)
          if (page.items.length) controller.enqueue(encoder.encode(toCsvRows(page.items, raffle.digits, timeZone)))
          offset += page.items.length
          if (page.items.length < EXPORT_PAGE_SIZE || offset >= total) controller.close()
        } catch (err) {
          logApiError('admin_export_page', err)
          controller.error(err)
        }
      },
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
