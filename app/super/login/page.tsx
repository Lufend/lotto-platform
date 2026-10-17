import { Suspense } from 'react'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getSuperadmin } from '@/lib/super/session'
import { logApiError } from '@/lib/api/errors'
import { SUPER_HOME, safeSuperNext } from '@/lib/super/paths'
import { AuthFrame, AuthCardSkeleton } from '@/components/admin/AuthCard'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { PlatformMark } from '@/components/super/PlatformMark'
import { SuperLoginForm } from './SuperLoginForm'

export const metadata: Metadata = { title: 'Iniciar sesión' }

const CHECK_FAILED = 'No se pudo verificar tu acceso. Inténtalo de nuevo.'

const NOTICES: Record<string, string> = {
  'sin-acceso': 'Tu cuenta no tiene acceso a la plataforma.',
}

export default function SuperLoginPage({ searchParams }: PageProps<'/super/login'>) {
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

async function LoginCard({ searchParams }: { searchParams: PageProps<'/super/login'>['searchParams'] }) {
  const sp = await searchParams
  const next = safeSuperNext(first(sp.next))
  const e = first(sp.e)
  // Con sesión de superadmin ya no hace falta el login. Si no se puede verificar (`is_superadmin` falla), se
  // muestra el formulario con un aviso en lugar de romper la página.
  let notice = e && Object.hasOwn(NOTICES, e) ? NOTICES[e] : null
  if (!e) {
    let superadmin = false
    try {
      superadmin = !!(await getSuperadmin())
    } catch (err) {
      logApiError('super/login:check', err)
      notice = CHECK_FAILED
    }
    if (superadmin) redirect(next ?? SUPER_HOME)
  }
  return (
    <Card className="w-full max-w-sm bg-white">
      <CardHeader className="gap-4">
        <PlatformMark />
        <div className="space-y-1">
          <h1 className="text-xl leading-snug font-semibold">Iniciar sesión</h1>
          <CardDescription>Acceso de administración de la plataforma.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <SuperLoginForm next={next ?? ''} notice={notice} />
      </CardContent>
    </Card>
  )
}
