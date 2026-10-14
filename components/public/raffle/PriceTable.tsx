import type { PricePackage } from '@/lib/domain/pricing'
import { priceLine } from '@/lib/domain/selection'

/** Tarjeta oscura con los paquetes: "1 BOLETO POR $59", "2 BOLETOS POR $118"… */
export function PriceTable({ packages, isFree }: { packages: PricePackage[]; isFree: boolean }) {
  if (isFree) {
    return (
      <div className="rounded-xl bg-[#1f1f1f] px-4 py-4 text-center text-lg font-bold uppercase text-white">BOLETO GRATIS</div>
    )
  }
  if (packages.length === 0) return null
  return (
    <ul aria-label="Precios" className="flex flex-col gap-1 rounded-xl bg-[#1f1f1f] px-4 py-4 text-center text-base font-bold uppercase text-white">
      {packages.map((p) => (
        <li key={p.qty}>{priceLine(p.qty, p.total, false)}</li>
      ))}
    </ul>
  )
}
