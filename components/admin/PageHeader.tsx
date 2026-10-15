import type { ReactNode } from 'react'

/** Título de página del panel con descripción y acciones opcionales. */
export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="text-sm text-neutral-600">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  )
}

/** Marcador de sección pendiente (las tareas siguientes reemplazan estas páginas). */
export function ComingSoon({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
        Esta sección estará disponible pronto.
      </div>
    </>
  )
}

/** Esqueleto de página del panel (fallback del `<Suspense>` de cada página). */
export function PageSkeleton() {
  return (
    <div aria-hidden className="space-y-4">
      <div className="h-8 w-48 animate-pulse rounded-lg bg-neutral-200" />
      <div className="h-40 animate-pulse rounded-xl bg-neutral-200/70" />
    </div>
  )
}
