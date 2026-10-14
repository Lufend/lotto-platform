import Link from 'next/link'
import { CheckIcon } from './Icons'

/** Barra fija inferior de confianza; enlaza al aviso de privacidad. */
export function TrustBar() {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-3">
      <Link
        href="/aviso-privacidad"
        className="pointer-events-auto flex w-full max-w-[420px] items-center gap-3 rounded-full border-2 border-brand bg-white px-4 py-2 shadow-lg"
      >
        <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand text-brand-contrast">
          <CheckIcon className="h-4 w-4" />
        </span>
        <span className="flex flex-col text-center leading-tight text-neutral-900">
          <span className="text-xs font-bold uppercase">ÉSTOS SORTEOS SON SEGUROS</span>
          <span className="text-[10px] font-medium uppercase text-neutral-600">CLICK AQUÍ PARA MÁS DETALLES</span>
        </span>
      </Link>
    </div>
  )
}
