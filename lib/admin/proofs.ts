import 'server-only'
import { createServerSupabase } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { logApiError } from '@/lib/api/errors'
import { listTicketsRaffles } from '@/lib/admin/tickets'
import { proofFileKind, siblingPending, type ProofStatus, type ProofTicket, type ProofView } from '@/lib/admin/proof-list'
import type { MemberContext } from '@/lib/admin/session'

/** Vigencia de las URLs firmadas de los comprobantes (segundos). */
export const PROOF_URL_TTL = 600

type RpcProof = {
  id: string
  raffle_id: string
  raffle_code: string
  contact_id: string
  phone: string
  name: string | null
  last_name: string | null
  storage_path: string
  status: ProofStatus
  reject_reason: string | null
  created_at: string
  tickets: ProofTicket[]
  expected_total: number | string | null
}

export const fullNameOf = (name: string | null, lastName: string | null) => [name, lastName].filter(Boolean).join(' ').trim()

/**
 * Una página de la cola (`admin_list_proofs` con la sesión del miembro: el vendedor solo ve lo suyo).
 * El tenant sale del miembro. Las URLs firmadas se crean con service role solo para rutas que la RPC
 * devolvió para ese tenant (y que empiezan con `<tenant>/`), con vigencia de 10 min.
 */
export async function listProofs(
  member: MemberContext,
  status: ProofStatus,
  offset: number,
  limit: number,
): Promise<{ items: ProofView[]; total: number }> {
  const supabase = await createServerSupabase()
  const [res, raffles] = await Promise.all([
    supabase.rpc('admin_list_proofs', { p_tenant_id: member.tenantId, p_status: status, p_offset: offset, p_limit: limit }),
    listTicketsRaffles(member.tenantId),
  ])
  if (res.error) throw Object.assign(new Error('admin_list_proofs'), { code: res.error.code, message: res.error.message })
  const d = (res.data ?? {}) as { items?: RpcProof[]; total?: number }
  const rows = d.items ?? []
  const byId = new Map(raffles.map((r) => [r.id, r]))

  const prefix = `${member.tenantId}/`
  const paths = [...new Set(rows.map((p) => p.storage_path).filter((p) => typeof p === 'string' && p.startsWith(prefix)))]
  const urls = new Map<string, string>()
  if (paths.length) {
    const { data, error } = await createServiceClient().storage.from('proofs').createSignedUrls(paths, PROOF_URL_TTL)
    if (error) logApiError('admin_proof_urls', error)
    for (const s of data ?? []) if (s.path && s.signedUrl && !s.error) urls.set(s.path, s.signedUrl)
  }

  // Pendientes: otros comprobantes pendientes del mismo contacto y rifa (rechazar uno los cierra; 0027). Con la
  // sesión (RLS: el vendedor solo ve los suyos). Si la lectura falla, la cola se muestra sin el aviso.
  let pendingRows: { id: string; contact_id: string; raffle_id: string; created_at: string }[] = []
  const contactIds = [...new Set(rows.map((p) => p.contact_id))]
  if (status === 'pending' && contactIds.length) {
    const { data, error } = await supabase
      .from('payment_proofs')
      .select('id, contact_id, raffle_id, created_at')
      .eq('tenant_id', member.tenantId)
      .eq('status', 'pending')
      .in('contact_id', contactIds)
      .limit(1000)
    if (error) logApiError('admin_proof_siblings', error)
    else pendingRows = (data ?? []) as typeof pendingRows
  }

  const items = rows.map((p): ProofView => {
    const r = byId.get(p.raffle_id)
    const raffle = { id: p.raffle_id, code: p.raffle_code, name: r?.name ?? p.raffle_code, digits: r?.digits ?? 1 }
    const tickets = (p.tickets ?? []).map((t) => ({ number: Number(t.number), sign: Number(t.sign), status: t.status }))
    return {
      id: p.id,
      raffle,
      fullName: fullNameOf(p.name, p.last_name),
      phone: p.phone,
      status: p.status,
      rejectReason: p.reject_reason,
      createdAt: p.created_at,
      tickets,
      expectedTotal: Number(p.expected_total ?? 0),
      file: { kind: proofFileKind(p.storage_path), url: urls.get(p.storage_path) ?? null },
      ...siblingPending({ id: p.id, contactId: p.contact_id, raffleId: p.raffle_id, createdAt: p.created_at }, pendingRows),
    }
  })
  return { items, total: Number(d.total ?? 0) }
}
