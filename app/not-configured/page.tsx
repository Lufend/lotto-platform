import { Suspense } from 'react'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Sitio no disponible',
  robots: { index: false },
}

const MESSAGES = {
  suspended: {
    title: 'Sitio en mantenimiento',
    body: 'Estamos realizando ajustes. Vuelve a intentarlo más tarde.',
  },
  default: {
    title: 'Sitio no configurado',
    body: 'Este dominio no está asociado a ningún sitio de rifas.',
  },
} as const

async function Message({ searchParams }: { searchParams: PageProps<'/not-configured'>['searchParams'] }) {
  const { m } = await searchParams
  const msg = m === 'suspended' ? MESSAGES.suspended : MESSAGES.default
  return (
    <>
      <h1 className="text-2xl font-semibold">{msg.title}</h1>
      <p className="text-zinc-600">{msg.body}</p>
    </>
  )
}

/** Destino del rewrite del proxy: host desconocido o cliente suspendido (`?m=suspended`). */
export default function NotConfiguredPage({ searchParams }: PageProps<'/not-configured'>) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <Suspense fallback={null}>
        <Message searchParams={searchParams} />
      </Suspense>
    </main>
  )
}
