'use client'

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { priceFor } from '@/lib/domain/pricing'
import { formatMoney } from '@/lib/domain/selection'
import type { TabProps } from './types'

const numOrNaN = (raw: string) => (raw === '' ? Number.NaN : Number(raw))
const shown = (n: number) => (Number.isNaN(n) ? '' : n)

/** "17 boletos = $1,003" con los paquetes válidos del formulario. */
export function pricePreview(packages: { qty: number; total: number }[], qty: number): string | null {
  if (!Number.isInteger(qty) || qty <= 0) return null
  const valid = packages.filter((p) => Number.isInteger(p.qty) && p.qty > 0 && Number.isFinite(p.total) && p.total >= 0)
  if (valid.length === 0) return null
  const { total } = priceFor(valid, qty)
  return `${qty.toLocaleString('es-MX')} ${qty === 1 ? 'boleto' : 'boletos'} = ${formatMoney(total)}`
}

export function PricesTab({ form, set, errors, touch }: TabProps) {
  const [previewQty, setPreviewQty] = useState(17)
  const pkgs = form.packages
  const setRow = (i: number, patch: Partial<{ qty: number; total: number }>) =>
    set('packages', pkgs.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  const preview = pricePreview(pkgs, previewQty)

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <section aria-labelledby="packages-title" className="space-y-3">
        <div>
          <h3 id="packages-title" className="text-sm font-semibold">
            Paquetes de precio
          </h3>
          <p className="text-xs text-neutral-500">
            El precio de cualquier cantidad se arma con los paquetes más grandes primero; el resto se cobra al precio de 1 boleto.
          </p>
        </div>
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-neutral-200 bg-neutral-50 text-xs text-neutral-500">
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Cantidad de boletos
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Total (MXN)
                </th>
                <th scope="col" className="w-12 px-3 py-2">
                  <span className="sr-only">Quitar</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {pkgs.map((p, i) => (
                <tr key={i}>
                  <td className="px-3 py-2">
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1}
                      aria-label={`Cantidad del paquete ${i + 1}`}
                      value={shown(p.qty)}
                      onChange={(e) => setRow(i, { qty: numOrNaN(e.target.value) })}
                      onBlur={() => touch('packages')}
                      className="h-9 bg-white tabular-nums"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      aria-label={`Total del paquete ${i + 1}`}
                      value={shown(p.total)}
                      onChange={(e) => setRow(i, { total: numOrNaN(e.target.value) })}
                      onBlur={() => touch('packages')}
                      className="h-9 bg-white tabular-nums"
                    />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Quitar paquete ${i + 1}`}
                      onClick={() => set('packages', pkgs.filter((_, j) => j !== i))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {errors.packages ? <p className="text-xs font-medium text-red-700">{errors.packages}</p> : null}
        <Button
          type="button"
          variant="outline"
          onClick={() => set('packages', [...pkgs, { qty: Number.NaN, total: Number.NaN }])}
          disabled={pkgs.length >= 200}
        >
          <Plus aria-hidden /> Agregar paquete
        </Button>
      </section>

      <aside aria-labelledby="price-preview-title" className="h-fit space-y-3 rounded-xl border border-neutral-200 bg-white p-4 lg:sticky lg:top-4">
        <h3 id="price-preview-title" className="text-sm font-semibold">
          Vista previa
        </h3>
        <div className="space-y-1.5">
          <Label htmlFor="preview-qty">Boletos</Label>
          <Input
            id="preview-qty"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={shown(previewQty)}
            onChange={(e) => setPreviewQty(numOrNaN(e.target.value))}
            className="h-9 bg-white tabular-nums"
          />
        </div>
        <p data-testid="price-preview" aria-live="polite" className="text-lg font-semibold tabular-nums">
          {preview ?? '—'}
        </p>
      </aside>
    </div>
  )
}
