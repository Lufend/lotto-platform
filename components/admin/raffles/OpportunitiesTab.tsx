'use client'

import { useState } from 'react'
import { extraNumbers, formatNumber, type OpportunityType } from '@/lib/domain/opportunities'
import { Field, SelectField } from './fields'
import { Input } from '@/components/ui/input'
import type { TabProps } from './types'

const TYPES: readonly { value: OpportunityType; label: string }[] = [
  { value: 'direct', label: 'Directa (número + oportunidad)' },
  { value: 'inverse', label: 'Inversa (alterna desde el final)' },
  { value: 'mixed', label: 'Mixta' },
]

/** "100, 200" → [100, 200]; lo no numérico queda como NaN para que el esquema lo marque. */
export function parseOffsets(raw: string): number[] {
  return raw
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((t) => (/^-?\d+(\.\d+)?$/.test(t) ? Number(t) : Number.NaN))
}

export function OpportunitiesTab({ form, set, errors, touch }: TabProps) {
  const [raw, setRaw] = useState(form.opportunity_offsets.join(', '))
  const offsets = form.opportunity_offsets
  const validOffsets = offsets.length > 0 && offsets.every((n) => Number.isInteger(n) && n >= 1)
  const digits = Number.isInteger(form.digits) && form.digits > 0 ? form.digits : 1
  const start = Number.isInteger(form.start_from) && form.start_from >= 0 ? form.start_from : 1
  const extras = validOffsets ? extraNumbers(start, offsets, form.opportunity_type, digits) : []

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="space-y-4">
        <SelectField
          id="opportunity_type"
          label="Tipo de oportunidades"
          value={form.opportunity_type}
          options={TYPES}
          onChange={(v) => set('opportunity_type', v)}
        />
        <Field
          id="opportunity_offsets"
          label="Oportunidades (separadas por coma)"
          error={errors.opportunity_offsets}
          hint="Cada número suma un boleto extra por boleto comprado. Vacío = sin oportunidades."
        >
          <Input
            id="opportunity_offsets"
            value={raw}
            placeholder="Ej. 10000, 20000"
            onChange={(e) => {
              setRaw(e.target.value)
              set('opportunity_offsets', parseOffsets(e.target.value))
            }}
            onBlur={() => touch('opportunity_offsets')}
            aria-invalid={errors.opportunity_offsets ? true : undefined}
            className="h-9 bg-white"
          />
        </Field>
      </div>
      <aside aria-labelledby="opp-preview-title" className="h-fit space-y-2 rounded-xl border border-neutral-200 bg-white p-4">
        <h3 id="opp-preview-title" className="text-sm font-semibold">
          Ejemplo
        </h3>
        {extras.length > 0 ? (
          <p data-testid="opportunities-preview" className="text-sm">
            Con el boleto <span className="font-semibold tabular-nums">{formatNumber(start, digits)}</span> también juegas:{' '}
            <span className="font-semibold tabular-nums">{extras.map((n) => formatNumber(n, digits)).join(', ')}</span>
          </p>
        ) : (
          <p className="text-sm text-neutral-500">Sin oportunidades: cada boleto juega con un solo número.</p>
        )}
      </aside>
    </div>
  )
}
