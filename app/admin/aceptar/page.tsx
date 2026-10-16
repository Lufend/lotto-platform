import { Suspense } from 'react'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getTenant } from '@/lib/tenant'
import { createServerSupabase } from '@/lib/supabase/server'
import { INVITE_COOKIE, parseAcceptLink } from '@/lib/admin/accept'
import { fetchMembership } from '@/lib/admin/session'
import { AuthCard, AuthCardSkeleton, AuthFrame } from '@/components/admin/AuthCard'
import { HashSession } from './HashSession'
import { SetPasswordForm } from './SetPasswordForm'

export const metadata: Metadata = { title: 'Define tu contraseña' }

type SearchParams = PageProps<'/admin/aceptar'>['searchParams']

/**
 * Destino del enlace de invitación de Supabase (`redirectTo …/admin/aceptar`):
 * `?token_hash&type` o `?code` → se canjean en `/admin/aceptar/confirmar` (escribe cookies);
 * `#access_token` → `HashSession`. Con sesión: formulario "Define tu contraseña" solo si el enlace se
 * verificó hace ≤ 15 min (cookie `invite_verified` del mismo usuario) y el usuario es miembro de este cliente.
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
  const user = data.user
  const verified = !!user && (await cookies()).get(INVITE_COOKIE)?.value === user.id
  const member = user && verified ? await fetchMembership(supabase, user.id, tenant.id) : null

  let body: React.ReactNode
  if (!user || !verified) {
    // Sin sesión, o sesión sin enlace recién verificado (p. ej. ya iniciada antes): el fragmento
    // `#access_token`, si viene, lo atiende HashSession; si no, se pide abrir de nuevo el enlace.
    body = <HashSession linkError={linkError || !!user} />
  } else if (!member) {
    body = (
      <div className="space-y-3">
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          Tu cuenta no tiene acceso a este panel.
        </p>
        <Link href="/admin/login" className="text-sm font-medium text-brand underline-offset-4 hover:underline">
          Ir a iniciar sesión
        </Link>
      </div>
    )
  } else {
    body = <SetPasswordForm email={user.email ?? ''} />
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
