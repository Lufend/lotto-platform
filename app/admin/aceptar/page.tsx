import { Suspense } from 'react'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTenant } from '@/lib/tenant'
import { createServerSupabase } from '@/lib/supabase/server'
import { parseAcceptLink } from '@/lib/admin/accept'
import { AuthCard, AuthCardSkeleton, AuthFrame } from '@/components/admin/AuthCard'
import { HashSession } from './HashSession'
import { SetPasswordForm } from './SetPasswordForm'

export const metadata: Metadata = { title: 'Define tu contraseña' }

type SearchParams = PageProps<'/admin/aceptar'>['searchParams']

/**
 * Destino del enlace de invitación de Supabase (`redirectTo …/admin/aceptar`):
 * `?token_hash&type` o `?code` → se canjean en `/admin/aceptar/confirmar` (escribe cookies);
 * `#access_token` → `HashSession`. Con sesión: formulario "Define tu contraseña".
 */
export default function AcceptPage({ searchParams }: PageProps<'/admin/aceptar'>) {
  return (
    <AuthFrame>
      <Suspense fallback={<AuthCardSkeleton />}>
        <AcceptCard searchParams={searchParams} />
      </Suspense>
    </AuthFrame>
  )
}

async function AcceptCard({ searchParams }: { searchParams: SearchParams }) {
  const [tenant, sp] = await Promise.all([getTenant(), searchParams])
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(sp)) if (typeof v === 'string') params.set(k, v)
  if (parseAcceptLink(params)) redirect(`/admin/aceptar/confirmar?${params.toString()}`)

  const supabase = await createServerSupabase()
  const { data } = await supabase.auth.getUser()
  const linkError = params.has('e') || params.has('error')

  return (
    <AuthCard
      tenant={tenant}
      title="Define tu contraseña"
      description={data.user ? 'Elige la contraseña con la que entrarás al panel.' : undefined}
    >
      {data.user ? <SetPasswordForm email={data.user.email ?? ''} /> : <HashSession linkError={linkError} />}
    </AuthCard>
  )
}
