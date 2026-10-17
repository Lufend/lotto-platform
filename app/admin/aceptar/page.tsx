import { Suspense } from 'react'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import Link from 'next/link'
import { getTenant } from '@/lib/tenant'
import { createServerSupabase } from '@/lib/supabase/server'
import { INVITE_COOKIE, parseAcceptLink } from '@/lib/admin/accept'
import { fetchMembership } from '@/lib/admin/session'
import { AuthCard, AuthCardSkeleton, AuthFrame } from '@/components/admin/AuthCard'
import { InvalidLink } from '@/components/admin/InvalidLink'
import { SetPasswordForm } from '@/components/admin/SetPasswordForm'
import { ContinueLinkForm } from '@/components/admin/ContinueLinkForm'
import { continueAcceptLink, setPassword } from '@/lib/admin/auth-actions'
import { ADMIN_LOGIN, ADMIN_RECOVER } from '@/lib/admin/paths'

export const metadata: Metadata = { title: 'Define tu contraseña' }

type SearchParams = PageProps<'/admin/aceptar'>['searchParams']

/**
 * Destino de los enlaces de invitación y de recuperación (`{{ .RedirectTo }}?token_hash=…&type=invite|recovery`).
 * El GET no consume el enlace (los escáneres de correo lo abren): muestra "Continuar", cuyo POST
 * (`continueAcceptLink`) lo canjea con `verifyOtp` y escribe las cookies. No hay flujo implícito
 * (`#access_token`): un fragmento así se ignora. Con sesión: formulario "Define tu contraseña" solo
 * si el enlace se verificó hace ≤ 15 min (cookie `invite_verified` del mismo usuario) y el usuario es
 * miembro de este cliente.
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
  const link = parseAcceptLink(params)
  if (link) {
    return (
      <AuthCard tenant={tenant} title="Define tu contraseña">
        <ContinueLinkForm action={continueAcceptLink} tokenHash={link.tokenHash} type={link.type} />
      </AuthCard>
    )
  }

  const supabase = await createServerSupabase()
  const { data } = await supabase.auth.getUser()
  const user = data.user
  const verified = !!user && (await cookies()).get(INVITE_COOKIE)?.value === user.id
  const member = user && verified ? await fetchMembership(supabase, user.id, tenant.id) : null

  let body: React.ReactNode
  if (!user || !verified) {
    // Sin sesión, o sesión sin enlace recién verificado (p. ej. ya iniciada antes): se pide un enlace nuevo.
    body = <InvalidLink recoverHref={ADMIN_RECOVER} loginHref={ADMIN_LOGIN} />
  } else if (!member) {
    body = (
      <div className="space-y-3">
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          Tu cuenta no tiene acceso a este panel.
        </p>
        <Link href={ADMIN_LOGIN} className="text-sm font-medium text-brand-text underline-offset-4 hover:underline">
          Ir a iniciar sesión
        </Link>
      </div>
    )
  } else {
    body = <SetPasswordForm email={user.email ?? ''} save={setPassword} />
  }

  return (
    <AuthCard
      tenant={tenant}
      title="Define tu contraseña"
      description={user && verified && member ? 'Elige la contraseña con la que entrarás al panel.' : undefined}
    >
      {body}
    </AuthCard>
  )
}
