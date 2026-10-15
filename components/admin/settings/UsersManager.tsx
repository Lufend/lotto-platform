'use client'

import { useMemo, useState } from 'react'
import { Loader2, MailPlus, Send, UserMinus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SelectField, TextField } from '@/components/admin/raffles/fields'
import { inviteUser, removeAccess, resendInvite } from '@/lib/admin/actions/users'
import { issuesByKey } from '@/lib/admin/schemas'
import { ROLE_LABEL } from '@/lib/admin/member'
import { MEMBER_STATUS_LABEL, inviteSchema, type InviteRole } from '@/lib/admin/config-lists'
import type { MemberView, SellerRow } from '@/lib/admin/settings-lists'
import { ConfirmDialog, EmptyList, useListAction, withoutKey } from './list-shared'

type Form = { email: string; role: InviteRole; seller_id: string }
const EMPTY: Form = { email: '', role: 'admin', seller_id: '' }

export function UsersManager({ members, sellers, currentUserId }: { members: MemberView[]; sellers: SellerRow[]; currentUserId: string }) {
  const [removing, setRemoving] = useState<MemberView | null>(null)
  const resend = useListAction()

  return (
    <div className="space-y-6">
      <InviteForm sellers={sellers} />

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Usuarios con acceso</h2>
        {members.length === 0 ? (
          <EmptyList>Aún no hay usuarios.</EmptyList>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Correo</th>
                  <th className="px-4 py-2 font-medium">Rol</th>
                  <th className="px-4 py-2 font-medium">Vendedor</th>
                  <th className="px-4 py-2 font-medium">Estado</th>
                  <th className="px-4 py-2" aria-label="Acciones" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {members.map((m) => {
                  const self = m.userId === currentUserId
                  return (
                    <tr key={m.id} data-testid={`member-${m.id}`}>
                      <td className="break-all px-4 py-2.5 font-medium">
                        {m.email}
                        {self ? <span className="ml-1 text-xs font-normal text-neutral-500">(tú)</span> : null}
                      </td>
                      <td className="px-4 py-2.5">{ROLE_LABEL[m.role]}</td>
                      <td className="px-4 py-2.5 text-neutral-600">{m.role === 'seller' ? (m.sellerName ?? '—') : '—'}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${
                            m.status === 'invited' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {MEMBER_STATUS_LABEL[m.status]}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        {m.status === 'invited' && !self ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={resend.pending}
                            aria-label={`Reenviar invitación a ${m.email}`}
                            onClick={() => resend.run(() => resendInvite(m.id))}
                          >
                            <MailPlus aria-hidden />
                            Reenviar invitación
                          </Button>
                        ) : null}
                        {self ? null : (
                          <Button type="button" variant="ghost" size="sm" aria-label={`Quitar acceso a ${m.email}`} onClick={() => setRemoving(m)}>
                            <UserMinus aria-hidden />
                            Quitar acceso
                          </Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {removing ? (
        <ConfirmDialog
          title="Quitar acceso"
          description={`${removing.email} ya no podrá entrar a este panel. Su cuenta no se borra; puedes volver a invitarlo después.`}
          confirmLabel="Quitar acceso"
          successMessage="Acceso quitado"
          onConfirm={() => removeAccess(removing.id)}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </div>
  )
}

function InviteForm({ sellers }: { sellers: SellerRow[] }) {
  const [form, setForm] = useState<Form>(EMPTY)
  const [submitted, setSubmitted] = useState(false)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const { pending, run } = useListAction()
  const clientErrors = useMemo(() => {
    const r = inviteSchema.safeParse(form)
    return r.success ? {} : issuesByKey(r.error)
  }, [form])
  const errors = { ...serverErrors, ...(submitted ? clientErrors : {}) }
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setServerErrors((e) => withoutKey(e, k))
  }

  return (
    <form
      noValidate
      className="space-y-4 rounded-xl border border-neutral-200 bg-neutral-50/50 p-4 md:p-6"
      onSubmit={(e) => {
        e.preventDefault()
        setSubmitted(true)
        setFormError(null)
        if (Object.keys(clientErrors).length > 0) {
          setFormError('Revisa los campos marcados.')
          return
        }
        run(() => inviteUser(form), undefined, (res) => {
          if (res.ok) {
            setForm(EMPTY)
            setSubmitted(false)
            setServerErrors({})
          } else {
            setServerErrors(res.fieldErrors ?? {})
            setFormError(res.error)
          }
        })
      }}
    >
      <div className="space-y-1">
        <h2 className="text-sm font-semibold">Invitar usuario</h2>
        <p className="text-xs text-neutral-500">
          Le llega un correo para definir su contraseña. Un vendedor solo ve sus propios boletos y comprobantes.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <TextField id="invite-email" label="Correo" value={form.email} onChange={(v) => set('email', v)} error={errors.email} maxLength={254} />
        <SelectField
          id="invite-role"
          label="Rol"
          value={form.role}
          options={[
            { value: 'admin', label: 'Administrador' },
            { value: 'seller', label: 'Vendedor' },
          ]}
          onChange={(v) => set('role', v)}
          error={errors.role}
        />
        {form.role === 'seller' ? (
          <SelectField
            id="invite-seller"
            label="Vendedor"
            value={form.seller_id}
            options={[{ value: '', label: 'Elige un vendedor' }, ...sellers.map((s) => ({ value: s.id, label: s.name }))]}
            onChange={(v) => set('seller_id', v)}
            error={errors.seller_id}
          />
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {formError ? (
          <p role="alert" className="mr-auto text-sm font-medium text-red-700">
            {formError}
          </p>
        ) : null}
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
          {pending ? 'Enviando…' : 'Invitar'}
        </Button>
      </div>
    </form>
  )
}
