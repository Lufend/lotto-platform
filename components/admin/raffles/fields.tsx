'use client'

import type { ReactNode } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

/** Etiqueta + control + ayuda/error de un campo del editor. */
export function Field({
  id,
  label,
  error,
  hint,
  children,
  className = '',
}: {
  id: string
  label: string
  error?: string
  hint?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-xs font-medium text-red-700">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-neutral-500">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

const describedBy = (id: string, error?: string, hint?: ReactNode) => (error ? `${id}-error` : hint ? `${id}-hint` : undefined)

export function TextField({
  id,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  disabled,
  maxLength,
  placeholder,
  className,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  onBlur?: () => void
  error?: string
  hint?: ReactNode
  disabled?: boolean
  maxLength?: number
  placeholder?: string
  className?: string
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint} className={className}>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        disabled={disabled}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        className="h-9 bg-white"
      />
    </Field>
  )
}

/** Número entero/decimal; vacío → NaN (lo rechaza el esquema) o null si `nullable`. */
export function NumberField({
  id,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  disabled,
  nullable,
  step = 1,
  min,
  className,
}: {
  id: string
  label: string
  value: number | null
  onChange: (v: number | null) => void
  onBlur?: () => void
  error?: string
  hint?: ReactNode
  disabled?: boolean
  nullable?: boolean
  step?: number | 'any'
  min?: number
  className?: string
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint} className={className}>
      <Input
        id={id}
        type="number"
        inputMode={step === 1 ? 'numeric' : 'decimal'}
        step={step}
        min={min}
        value={value === null || Number.isNaN(value) ? '' : value}
        onChange={(e) => {
          const raw = e.target.value
          onChange(raw === '' ? (nullable ? null : Number.NaN) : Number(raw))
        }}
        onBlur={onBlur}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        className="h-9 bg-white tabular-nums"
      />
    </Field>
  )
}

export function TextAreaField({
  id,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  rows = 3,
  maxLength,
  className,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  onBlur?: () => void
  error?: string
  hint?: ReactNode
  rows?: number
  maxLength?: number
  className?: string
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint} className={className}>
      <Textarea
        id={id}
        rows={rows}
        value={value}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        className="bg-white"
      />
    </Field>
  )
}

export function SelectField<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  error,
  hint,
  className,
}: {
  id: string
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (v: T) => void
  error?: string
  hint?: ReactNode
  className?: string
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint} className={className}>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        aria-describedby={describedBy(id, error, hint)}
        className="h-9 w-full rounded-lg border border-input bg-white px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  )
}

export function CheckField({
  id,
  label,
  checked,
  onChange,
  hint,
  error,
  disabled,
}: {
  id: string
  label: string
  checked: boolean
  onChange: (v: boolean) => void
  hint?: ReactNode
  error?: string
  disabled?: boolean
}) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-neutral-200 bg-white p-3">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        disabled={disabled}
        aria-describedby={describedBy(id, error, hint)}
        className="mt-0.5"
      />
      <div className="space-y-1">
        <Label htmlFor={id} className="leading-snug">
          {label}
        </Label>
        {error ? (
          <p id={`${id}-error`} className="text-xs font-medium text-red-700">
            {error}
          </p>
        ) : hint ? (
          <p id={`${id}-hint`} className="text-xs text-neutral-500">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  )
}

/** Aviso de campos de forma bloqueados porque la rifa ya tiene boletos. */
export function LockedNotice({ children }: { children: ReactNode }) {
  return (
    <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
      {children}
    </p>
  )
}
