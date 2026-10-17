'use client'

import { useState, useTransition, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { MESSAGES } from '@/lib/domain/messages'
import { moveId, type ListActionResult } from '@/lib/admin/config-lists'

/**
 * Ejecuta una Server Action de lista: toast de éxito (`message` del servidor o `success`) o de error.
 * Devuelve el resultado para que el llamador cierre diálogos o muestre errores por campo.
 */
export function useListAction() {
  const [pending, start] = useTransition()
  function run(action: () => Promise<ListActionResult>, success?: string, onDone?: (res: ListActionResult) => void) {
    start(async () => {
      let res: ListActionResult
      try {
        res = await action()
      } catch {
        res = { ok: false, error: MESSAGES.internal }
      }
      if (res.ok) {
        const msg = res.message ?? success
        if (msg) toast.success(msg)
      } else if (!onDone) {
        toast.error(res.error)
      }
      onDone?.(res)
    })
  }
  return { pending, run }
}

/**
 * Botones Subir/Bajar de un elemento. `onReorder` recibe la lista COMPLETA de ids en el nuevo orden
 * (lo que exige `admin_reorder`).
 */
export function ReorderButtons({
  ids,
  index,
  label,
  disabled,
  onReorder,
}: {
  ids: readonly string[]
  index: number
  label: string
  disabled?: boolean
  onReorder: (ids: string[]) => void
}) {
  const move = (delta: -1 | 1) => {
    const next = moveId(ids, index, delta)
    if (next) onReorder(next)
  }
  return (
    <div className="flex gap-1">
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label={`Subir ${label}`}
        disabled={disabled || index === 0}
        onClick={() => move(-1)}
      >
        <ArrowUp aria-hidden />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        aria-label={`Bajar ${label}`}
        disabled={disabled || index === ids.length - 1}
        onClick={() => move(1)}
      >
        <ArrowDown aria-hidden />
      </Button>
    </div>
  )
}

/**
 * Confirmación de una acción destructiva. El error del servidor se muestra dentro del diálogo
 * (p. ej. "Este vendedor tiene un usuario del panel…").
 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  successMessage,
  onConfirm,
  onClose,
  destructive = true,
}: {
  title: string
  description: ReactNode
  confirmLabel: string
  successMessage: string
  onConfirm: () => Promise<ListActionResult>
  onClose: () => void
  /** Botón rojo solo para acciones destructivas (quitar, suspender…); p. ej. "Activar" va con el color normal. */
  destructive?: boolean
}) {
  const [error, setError] = useState<string | null>(null)
  const { pending, run } = useListAction()
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant={destructive ? 'destructive' : 'default'}
            disabled={pending}
            onClick={() => {
              setError(null)
              run(onConfirm, successMessage, (res) => (res.ok ? onClose() : setError(res.error)))
            }}
          >
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Lista vacía. */
export function EmptyList({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-neutral-300 bg-white p-6 text-center text-sm text-neutral-500">{children}</p>
  )
}

/** Fila/tarjeta de un elemento de la lista. */
export function ListItem({ children, testId, muted }: { children: ReactNode; testId?: string; muted?: boolean }) {
  return (
    <li
      data-testid={testId}
      className={`flex flex-wrap items-center gap-3 rounded-xl border border-neutral-200 bg-white p-3 md:p-4 ${muted ? 'opacity-70' : ''}`}
    >
      {children}
    </li>
  )
}

/** Errores sin la clave `key` (mismo objeto si no estaba). */
export function withoutKey(errors: Record<string, string>, key: string): Record<string, string> {
  if (!(key in errors)) return errors
  const next = { ...errors }
  delete next[key]
  return next
}
