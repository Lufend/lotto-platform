import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireMember } from '@/lib/admin/session'
import { PageHeader, PageSkeleton } from '@/components/admin/PageHeader'
import { ProofsView } from '@/components/admin/proofs/ProofsView'
import { listProofs } from '@/lib/admin/proofs'
import { PROOF_PAGE_SIZE, parseProofParams, proofQuery } from '@/lib/admin/proof-list'
import { tenantTimeZone } from '@/lib/admin/raffles'
import { getTenantConfig } from '@/lib/public-data'
import { logApiError } from '@/lib/api/errors'

export const metadata: Metadata = { title: 'Comprobantes' }

export default function ProofsPage({ searchParams }: PageProps<'/admin/comprobantes'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: { searchParams: PageProps<'/admin/comprobantes'>['searchParams'] }) {
  const [member, sp] = await Promise.all([requireMember(), searchParams])
  const { status, page } = parseProofParams(sp)
  const [list, timeZone, config] = await Promise.all([
    listProofs(member, status, (page - 1) * PROOF_PAGE_SIZE, PROOF_PAGE_SIZE).catch((err) => {
      logApiError('admin_list_proofs', err)
      return null
    }),
    tenantTimeZone(member.tenantId),
    getTenantConfig(member.tenantId),
  ])

  return (
    <>
      <PageHeader
        title="Comprobantes"
        description={
          member.role === 'seller'
            ? 'Comprobantes de pago de tus clientes.'
            : 'Revisa los comprobantes de pago: aprueba para marcar pagado o rechaza con motivo.'
        }
      />
      <ProofsView
        // Cambiar de pestaña o página reinicia el aviso de la última aprobación.
        key={proofQuery(status, page)}
        status={status}
        page={page}
        items={list?.items ?? null}
        total={list?.total ?? 0}
        timeZone={timeZone}
        phoneFormat={config.settings.phone_format}
      />
    </>
  )
}
