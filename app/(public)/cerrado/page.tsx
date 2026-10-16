import Link from 'next/link'

export default function Page() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-5 px-4 py-16 text-center">
      <h1 className="text-2xl font-bold uppercase text-brand-text">Esta rifa ya está cerrada</h1>
      <Link href="/" className="rounded-xl border-2 border-brand bg-white px-6 py-4 text-base font-bold uppercase text-brand-text shadow-sm">
        VOLVER AL INICIO
      </Link>
    </main>
  )
}
