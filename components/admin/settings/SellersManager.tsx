'use client'

import { useMemo, useState, useSyncExternalStore } from 'react'
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CheckField, TextField } from '@/components/admin/raffles/fields'
import { deleteSeller, reorderSellers, saveSeller, setSellerRotation } from '@/lib/admin/actions/sellers'
import { issuesByKey } from '@/lib/admin/schemas'
import { sellerOnShift, sellerSchema } from '@/lib/admin/config-lists'
import type { SellerRow } from '@/lib/admin/settings-lists'
import { ConfirmDialog, EmptyList, ListItem, ReorderButtons, useListAction, withoutKey } from './list-shared'

type Form = { id?: string; name: string; phone: string; in_rotation: boolean }

/**
 * Minuto actual (epoch / 60 000), revisado cada 5 s: el turno cambia cada minuto. En el servidor y la
 * hidratación es null (sin indicador) para no desajustar el HTML.
 */
const subscribeTick = (cb: () => void) => {
  const t = setInterval(cb, 5_000)
  return () => clearInterval(t)
}
const currentMinute = () => Math.floor(Date.now() / 60_000)
const useMinute = () => useSyncExternalStore(subscribeTick, currentMinute, () => null)

export function SellersManager({ sellers }: { sellers: SellerRow[] }) {
  const [editing, setEditing] = useState<Form | null>(null)
  const [deleting, setDeleting] = useState<SellerRow | null>(null)
  const { pending, run } = useListAction()
  const minute = useMinute()
  const onShift = minute === null ? null : sellerOnShift(sellers, new Date(minute * 60_000))
  const ids = sellers.map((s) => s.id)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-neutral-600">
          Los vendedores en rotación atienden por turnos de un minuto el botón de WhatsApp (dudas) y se les atribuyen los apartados
          de las rifas sin vendedores asignados.
        </p>
        <Button type="button" onClick={() => setEditing({ name: '', phone: '', in_rotation: true })}>
          <Plus aria-hidden />
          Agregar vendedor
        </Button>
      </div>

      {sellers.length === 0 ? (
        <EmptyList>Aún no hay vendedores.</EmptyList>
      ) : (
        <ul className="space-y-2" aria-label="Vendedores">
          {sellers.map((s, i) => (
            <ListItem key={s.id} testId={`seller-${s.id}`} muted={!s.in_rotation}>
              <ReorderButtons ids={ids} index={i} label={s.name} disabled={pending} onReorder={(next) => run(() => reorderSellers(next))} />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {s.name}
                  {onShift?.id === s.id ? (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">En turno ahora</span>
                  ) : null}
                </p>
                <p className="font-mono text-sm text-neutral-600">{s.phone}</p>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id={`rotation-${s.id}`}
                  checked={s.in_rotation}
                  disabled={pending}
                  onCheckedChange={(v) =>
                    run(() => setSellerRotation(s.id, v === true), v === true ? 'Vendedor en rotación' : 'Vendedor fuera de rotación')
                  }
                />
                <Label htmlFor={`rotation-${s.id}`} className="text-sm">
                  En rotación
                </Label>
              </div>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Editar ${s.name}`}
                  onClick={() => setEditing({ id: s.id, name: s.name, phone: s.phone, in_rotation: s.in_rotation })}
                >
                  <Pencil aria-hidden />
                  Editar
                </Button>
                <Button type="button" variant="ghost" size="sm" aria-label={`Borrar ${s.name}`} onClick={() => setDeleting(s)}>
                  <Trash2 aria-hidden />
                  Borrar
                </Button>
              </div>
            </ListItem>
          ))}
        </ul>
      )}

      {editing ? <SellerDialog initial={editing} onClose={() => setEditing(null)} /> : null}
      {deleting ? (
        <ConfirmDialog
          title="Borrar vendedor"
          description={`Se borrará a ${deleting.name}. Sus boletos y apartados conservan su historial sin vendedor.`}
          confirmLabel="Borrar"
          successMessage="Vendedor borrado"
          onConfirm={() => deleteSeller(deleting.id)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </div>
  )
}

function SellerDialog({ initial, onClose }: { initial: Form; onClose: () => void }) {
  const [form, setForm] = useState<Form>(initial)
  const [submitted, setSubmitted] = useState(false)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const { pending, run } = useListAction()
  const clientErrors = useMemo(() => {
    const r = sellerSchema.safeParse(form)
    return r.success ? {} : issuesByKey(r.error)
  }, [form])
  const errors = { ...serverErrors, ...(submitted ? clientErrors : {}) }
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setServerErrors((e) => withoutKey(e, k))
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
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
            run(() => saveSeller(form), form.id ? 'Vendedor guardado' : 'Vendedor agregado', (res) => {
              if (res.ok) onClose()
              else {
                setServerErrors(res.fieldErrors ?? {})
                setFormError(res.error)
              }
            })
          }}
        >
          <DialogHeader>
            <DialogTitle>{form.id ? 'Editar vendedor' : 'Agregar vendedor'}</DialogTitle>
            <DialogDescription>El teléfono es el WhatsApp al que escriben los clientes con dudas.</DialogDescription>
          </DialogHeader>
          <TextField id="seller-name" label="Nombre" value={form.name} onChange={(v) => set('name', v)} error={errors.name} maxLength={60} />
          <TextField
            id="seller-phone"
            label="Teléfono"
            value={form.phone}
            onChange={(v) => set('phone', v)}
            error={errors.phone}
            maxLength={20}
            hint="10 dígitos."
          />
          <CheckField id="seller-rotation" label="En rotación" checked={form.in_rotation} onChange={(v) => set('in_rotation', v)} />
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
