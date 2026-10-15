import { Suspense } from 'react'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTenant } from '@/lib/tenant'
import { getMember } from '@/lib/admin/session'
import { ADMIN_HOME, safeNext } from '@/lib/admin/paths'
import { AuthCard, AuthCardSkeleton, AuthFrame } from '@/components/admin/AuthCard'
import { LoginForm } from './LoginForm'

export const metadata: Metadata = { title: 'Iniciar sesión' }

const NOTICES: Record<string, string> = {
  'sin-acceso': 'Tu cuenta no tiene acceso a este panel.',
}

export default function LoginPage({ searchParams }: PageProps<'/admin/login'>) {
  return (
    <AuthFrame>
      <Suspense fallback={<AuthCardSkeleton />}>
        <LoginCard searchParams={searchParams} />
      </Suspense>
    </AuthFrame>
  )
}

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v
}

async function LoginCard({ searchParams }: { searchParams: PageProps<'/admin/login'>['searchParams'] }) {
  const [tenant, sp] = await Promise.all([getTenant(), searchParams])
  const next = safeNext(first(sp.next))
  const e = first(sp.e)
  // Con sesión y acceso ya no hace falta el login.
  if (!e && (await getMember())) redirect(next ?? ADMIN_HOME)
  return (
    <AuthCard tenant={tenant} title="Iniciar sesión" description="Entra con el correo y la contraseña de tu cuenta.">
      <LoginForm next={next ?? ''} notice={e && Object.hasOwn(NOTICES, e) ? NOTICES[e] : null} />
    </AuthCard>
  )
}
