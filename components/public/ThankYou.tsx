import Link from 'next/link'

const btn = 'block w-full rounded-xl border-2 border-brand px-4 py-4 text-center text-base font-bold uppercase shadow-sm'

/** Solo letras/dígitos del folio (A-Z, 0-9, Ñ), en mayúsculas y máximo 20 caracteres. */
export function cleanFolio(raw: string | undefined): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9Ñ]/g, '').slice(0, 20)
}

/** Página de gracias tras reservar. React escapa el folio; además se filtra a caracteres seguros. */
export function ThankYou({ code, folio }: { code: string; folio?: string }) {
  const clean = cleanFolio(folio)
  return (
    <main className="flex flex-1 flex-col items-center gap-5 px-4 py-8 text-center">
      <h1 className="text-3xl font-bold uppercase text-brand-text">¡Gracias!</h1>
      <p className="text-base text-neutral-700">Tus boletos quedaron apartados. Realiza tu pago para confirmarlos.</p>
      {clean ? (
        <div className="rounded-xl border border-brand bg-brand-soft px-6 py-3">
          <p className="text-xs font-semibold uppercase text-neutral-600">Tu folio</p>
          <p className="text-2xl font-bold tracking-wider text-brand-text">{clean}</p>
        </div>
      ) : null}
      <div className="flex w-full flex-col gap-3">
        <Link href="/pagos" className={`${btn} bg-brand text-brand-contrast`}>
          IR A PAGAR
        </Link>
        <Link href={`/${code}-verificador`} className={`${btn} bg-white text-brand-text`}>
          SUBIR COMPROBANTE
        </Link>
      </div>
    </main>
  )
}
