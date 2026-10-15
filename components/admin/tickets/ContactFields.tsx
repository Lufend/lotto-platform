'use client'

import { Input } from '@/components/ui/input'
import { FormField, SELECT_CLASS } from './shared'

export type ContactValue = { phone: string; name: string; lastName: string; state: string }

export const emptyContact = (): ContactValue => ({ phone: '', name: '', lastName: '', state: '' })

/** Teléfono, nombre, apellido y estado del titular (apartado manual y reasignación). */
export function ContactFields({
  idPrefix,
  value,
  onChange,
  states,
  stateRequired,
}: {
  idPrefix: string
  value: ContactValue
  onChange: (v: ContactValue) => void
  states: readonly string[]
  stateRequired?: boolean
}) {
  const set = (k: keyof ContactValue) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    onChange({ ...value, [k]: e.target.value })
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField id={`${idPrefix}-phone`} label="Teléfono" hint="10 dígitos.">
        <Input
          id={`${idPrefix}-phone`}
          inputMode="tel"
          autoComplete="off"
          required
          maxLength={20}
          value={value.phone}
          onChange={set('phone')}
          className="h-9 bg-white"
        />
      </FormField>
      <FormField id={`${idPrefix}-state`} label="Estado">
        <select id={`${idPrefix}-state`} value={value.state} onChange={set('state')} required={stateRequired} className={SELECT_CLASS}>
          <option value="">{stateRequired ? 'Elige…' : 'Sin estado'}</option>
          {states.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </FormField>
      <FormField id={`${idPrefix}-name`} label="Nombre">
        <Input id={`${idPrefix}-name`} required maxLength={100} value={value.name} onChange={set('name')} className="h-9 bg-white" />
      </FormField>
      <FormField id={`${idPrefix}-last`} label="Apellido">
        <Input id={`${idPrefix}-last`} maxLength={100} value={value.lastName} onChange={set('lastName')} className="h-9 bg-white" />
      </FormField>
    </div>
  )
}
