import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[520px] flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-2xl font-semibold">Página no encontrada</h1>
      <p className="text-sm opacity-70">La página que buscas no existe o ya no está disponible.</p>
      <Link href="/" className="rounded-lg bg-brand px-5 py-2 text-sm font-medium text-brand-contrast">
        Volver al inicio
      </Link>
    </main>
  )
}
