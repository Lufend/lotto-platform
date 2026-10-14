import type { PublicTenant } from '@/lib/tenant'

/** Logo redondo del cliente, o su inicial sobre el color de marca. */
export function Logo({ tenant, size, className = '' }: { tenant: PublicTenant; size: number; className?: string }) {
  const style = { width: size, height: size }
  return tenant.logo_url ? (
    // eslint-disable-next-line @next/next/no-img-element -- logo en dominio externo configurable por cliente
    <img src={tenant.logo_url} alt={`Logo de ${tenant.name}`} style={style} className={`rounded-full bg-white object-contain ${className}`} />
  ) : (
    <div
      aria-hidden
      style={{ ...style, fontSize: size * 0.45 }}
      className={`flex items-center justify-center rounded-full bg-brand font-semibold text-brand-contrast ${className}`}
    >
      {tenant.name.slice(0, 1).toUpperCase()}
    </div>
  )
}
