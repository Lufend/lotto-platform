'use client'

import { useMemo, useState } from 'react'
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckField, SelectField, TextAreaField, TextField } from '@/components/admin/raffles/fields'
import { deleteAccount, reorderAccounts, saveAccount, setAccountActive } from '@/lib/admin/actions/accounts'
import { issuesByKey } from '@/lib/admin/schemas'
import {
  ACCOUNT_FIELDS,
  ACCOUNT_FIELD_LABEL,
  ACCOUNT_REQUIRED,
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABEL,
  accountSchema,
  type AccountDetailField,
  type AccountType,
} from '@/lib/admin/config-lists'
import type { AccountRow } from '@/lib/admin/settings-lists'
import { ConfirmDialog, EmptyList, ListItem, ReorderButtons, useListAction, withoutKey } from './list-shared'

type Form = {
  id?: string
  type: AccountType
  bank: string
  number: string
  holder_name: string
  clabe: string
  account: string
  address: string
  note: string
  active: boolean
}

const EMPTY: Form = { type: 'transfer', bank: '', number: '', holder_name: '', clabe: '', account: '', address: '', note: '', active: true }

const toForm = (a: AccountRow): Form => ({
  id: a.id,
  type: a.type,
  bank: a.bank ?? '',
  number: a.number ?? '',
  holder_name: a.holder_name ?? '',
  clabe: a.clabe ?? '',
  account: a.account ?? '',
  address: a.address ?? '',
  note: a.note ?? '',
  active: a.active,
})

/** Dato principal de la cuenta para la lista (número, CLABE o cuenta según el tipo). */
const mainValue = (a: AccountRow) => a[ACCOUNT_REQUIRED[a.type]] ?? ''

export function AccountsManager({ accounts }: { accounts: AccountRow[] }) {
  const [editing, setEditing] = useState<Form | null>(null)
  const [deleting, setDeleting] = useState<AccountRow | null>(null)
  const { pending, run } = useListAction()
  const ids = accounts.map((a) => a.id)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-neutral-600">Cuentas que ve el cliente en “Métodos de pago”, en este orden. Las inactivas no se muestran.</p>
        <Button type="button" onClick={() => setEditing({ ...EMPTY })}>
          <Plus aria-hidden />
          Agregar cuenta
        </Button>
      </div>

      {accounts.length === 0 ? (
        <EmptyList>Aún no hay cuentas de pago.</EmptyList>
      ) : (
        <ul className="space-y-2" aria-label="Cuentas de pago">
          {accounts.map((a, i) => {
            const label = `${ACCOUNT_TYPE_LABEL[a.type]} ${a.bank ?? ''}`.trim()
            return (
              <ListItem key={a.id} testId={`account-${a.id}`} muted={!a.active}>
                <ReorderButtons ids={ids} index={i} label={label} disabled={pending} onReorder={(next) => run(() => reorderAccounts(next))} />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    <span className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-xs font-medium text-neutral-700">
                      {ACCOUNT_TYPE_LABEL[a.type]}
                    </span>
                    <span>{a.bank || 'Sin banco'}</span>
                    {!a.active ? <span className="text-xs font-normal text-neutral-500">(inactiva)</span> : null}
                  </p>
                  <p className="break-all font-mono text-sm text-neutral-700">{mainValue(a)}</p>
                  {a.holder_name ? <p className="text-xs text-neutral-500">{a.holder_name}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={`active-${a.id}`}
                    checked={a.active}
                    disabled={pending}
                    onCheckedChange={(v) => run(() => setAccountActive(a.id, v === true), v === true ? 'Cuenta activada' : 'Cuenta desactivada')}
                  />
                  <Label htmlFor={`active-${a.id}`} className="text-sm">
                    Activa
                  </Label>
                </div>
                <div className="flex gap-1">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(toForm(a))} aria-label={`Editar ${label}`}>
                    <Pencil aria-hidden />
                    Editar
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setDeleting(a)} aria-label={`Borrar ${label}`}>
                    <Trash2 aria-hidden />
                    Borrar
                  </Button>
                </div>
              </ListItem>
            )
          })}
        </ul>
      )}

      {editing ? <AccountDialog initial={editing} onClose={() => setEditing(null)} /> : null}
      {deleting ? (
        <ConfirmDialog
          title="Borrar cuenta"
          description={`Se quitará la cuenta ${ACCOUNT_TYPE_LABEL[deleting.type]} ${deleting.bank ?? ''} ${mainValue(deleting)} de la página de pagos.`}
          confirmLabel="Borrar"
          successMessage="Cuenta borrada"
          onConfirm={() => deleteAccount(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </div>
  )
}

function AccountDialog({ initial, onClose }: { initial: Form; onClose: () => void }) {
  const [form, setForm] = useState<Form>(initial)
  const [submitted, setSubmitted] = useState(false)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const { pending, run } = useListAction()

  const clientErrors = useMemo(() => {
    const r = accountSchema.safeParse(form)
    return r.success ? {} : issuesByKey(r.error)
  }, [form])
  const errors = { ...serverErrors, ...(submitted ? clientErrors : {}) }
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setServerErrors((e) => withoutKey(e, k))
  }
  const fields = ACCOUNT_FIELDS[form.type]
  const label = (f: AccountDetailField) => (f === 'number' && form.type === 'oxxo' ? 'Número de tarjeta (OXXO)' : ACCOUNT_FIELD_LABEL[f])

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            setSubmitted(true)
            setFormError(null)
            if (Object.keys(clientErrors).length > 0) {
              setFormError('Revisa los campos marcados.')
              return
            }
            run(() => saveAccount(form), form.id ? 'Cuenta guardada' : 'Cuenta agregada', (res) => {
              if (res.ok) onClose()
              else {
                setServerErrors(res.fieldErrors ?? {})
                setFormError(res.error)
              }
            })
          }}
        >
          <DialogHeader>
            <DialogTitle>{form.id ? 'Editar cuenta' : 'Agregar cuenta'}</DialogTitle>
            <DialogDescription>Los datos se muestran tal cual en la página de pagos.</DialogDescription>
          </DialogHeader>
          <SelectField
            id="account-type"
            label="Tipo"
            value={form.type}
            options={ACCOUNT_TYPES.map((t) => ({ value: t, label: ACCOUNT_TYPE_LABEL[t] }))}
            onChange={(v) => set('type', v)}
            error={errors.type}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            {fields.map((f) =>
              f === 'address' ? (
                <TextAreaField
                  key={f}
                  id={`account-${f}`}
                  label={ACCOUNT_FIELD_LABEL[f]}
                  value={form[f]}
                  onChange={(v) => set(f, v)}
                  error={errors[f]}
                  maxLength={300}
                  rows={2}
                  className="sm:col-span-2"
                />
              ) : (
                <TextField
                  key={f}
                  id={`account-${f}`}
                  label={ACCOUNT_REQUIRED[form.type] === f ? `${label(f)} *` : label(f)}
                  value={form[f]}
                  onChange={(v) => set(f, v)}
                  error={errors[f]}
                  maxLength={f === 'clabe' ? 22 : f === 'holder_name' ? 120 : 100}
                  hint={f === 'clabe' ? '18 dígitos.' : undefined}
                />
              ),
            )}
          </div>
          <TextAreaField
            id="account-note"
            label="Nota"
            value={form.note}
            onChange={(v) => set('note', v)}
            error={errors.note}
            maxLength={500}
            rows={2}
            hint="Opcional. Por ejemplo: “Solo depósitos en ventanilla”."
          />
          <CheckField id="account-active" label="Activa (se muestra en el sitio)" checked={form.active} onChange={(v) => set('active', v)} />
          {formError ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {formError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
