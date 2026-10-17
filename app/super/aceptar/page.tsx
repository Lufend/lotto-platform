import { Suspense } from 'react'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { createServerSupabase } from '@/lib/supabase/server'
import { INVITE_COOKIE, parseAcceptLink } from '@/lib/admin/accept'
import { checkSuperadmin } from '@/lib/super/session'
import { superContinueAcceptLink, superSetPassword } from '@/lib/super/actions/auth'
import { ContinueLinkForm } from '@/components/admin/ContinueLinkForm'
import { SUPER_LOGIN, SUPER_RECOVER } from '@/lib/super/paths'
import { AuthCardSkeleton, AuthFrame } from '@/components/admin/AuthCard'
import { InvalidLink } from '@/components/admin/InvalidLink'
import { SetPasswordForm } from '@/components/admin/SetPasswordForm'
import { SuperAuthCard } from '@/components/super/SuperAuthCard'

export const metadata: Metadata = { title: 'Define tu contraseña' }

/**
 * Destino del enlace de recuperación del superadmin (`{{ .RedirectTo }}?token_hash=…&type=recovery`). El GET no
 * consume el enlace: muestra "Continuar", cuyo POST (`superContinueAcceptLink`) lo canjea con `verifyOtp`. Con sesión, cookie `invite_verified` (≤ 15 min, mismo usuario) y membresía
 * superadmin → formulario de contraseña.
 */
export default function SuperAcceptPage({ searchParams }: PageProps<'/super/aceptar'>) {
  return (
    <AuthFrame>
      <Suspense fallback={<AuthCardSkeleton />}>
        <AcceptCard searchParams={searchParams} />
      </Suspense>
    </AuthFrame>
  )
}

async function AcceptCard({ searchParams }: { searchParams: PageProps<'/super/aceptar'>['searchParams'] }) {
  const sp = await searchParams
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(sp)) if (typeof v === 'string') params.set(k, v)
  const link = parseAcceptLink(params)
  if (link) {
    return (
      <SuperAuthCard title="Define tu contraseña">
        <ContinueLinkForm action={superContinueAcceptLink} tokenHash={link.tokenHash} type={link.type} />
      </SuperAuthCard>
    )
  }

  const supabase = await createServerSupabase()
  const { data } = await supabase.auth.getUser()
  const user = data.user
  const verified = !!user && (await cookies()).get(INVITE_COOKIE)?.value === user.id
  const allowed = user && verified ? await checkSuperadmin(supabase).catch(() => false) : false

  let body: React.ReactNode
  if (!user || !verified) body = <InvalidLink recoverHref={SUPER_RECOVER} loginHref={SUPER_LOGIN} />
  else if (!allowed)
    body = (
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
        Tu cuenta no tiene acceso a la plataforma.
      </p>
    )
  else body = <SetPasswordForm email={user.email ?? ''} save={superSetPassword} />

  return (
    <SuperAuthCard title="Define tu contraseña" description={allowed ? 'Elige la contraseña con la que entrarás a la plataforma.' : undefined}>
      {body}
    </SuperAuthCard>
  )
}
