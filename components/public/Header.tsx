import Link from 'next/link'
import { getTenant } from '@/lib/tenant'
import { getTenantConfig, listPublicRaffles, pickOpenRaffle } from '@/lib/public-data'
import { Logo } from './Logo'
import { CheckIcon } from './Icons'

const linkClass = 'flex-1 text-xs font-bold uppercase leading-tight text-brand-text'

/** Encabezado fijo: métodos de pago · logo (con insignia) · subir comprobante. */
export async function Header() {
  const tenant = await getTenant()
  const [config, raffles] = await Promise.all([getTenantConfig(tenant.id), listPublicRaffles(tenant.id)])
  // Igual que el inicio: "SUBE TU PAGO" solo con una rifa abierta (con solo rifas cerradas no aparece).
  const latest = pickOpenRaffle(raffles)
  const showProof = latest !== null && config.settings.proof_upload_enabled
  return (
    <header className="fixed inset-x-0 top-0 z-40 border-b-4 border-brand bg-white shadow-sm">
      <div className="mx-auto flex h-16 w-full max-w-[520px] items-center gap-3 px-4">
        <Link href="/pagos" className={`${linkClass} text-left`}>
          MÉTODOS DE PAGO
        </Link>
        <Link href="/" aria-label={`Inicio de ${tenant.name}`} className="relative shrink-0">
          <Logo tenant={tenant} size={48} className="ring-1 ring-neutral-200" />
          {config.settings.show_verified_badge ? (
            <span
              role="img"
              aria-label="Cuenta verificada"
              className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-[#1d9bf0] text-white"
            >
              <CheckIcon className="h-3 w-3" />
            </span>
          ) : null}
        </Link>
        <div className={`${linkClass} text-right`}>
          {showProof && latest ? <Link href={`/${latest.code}-verificador`}>SUBE TU PAGO</Link> : null}
        </div>
      </div>
    </header>
  )
}
