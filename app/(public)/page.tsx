import { getTenant } from '@/lib/tenant'

/** Home mínima del cliente: logo y nombre (el home completo llega en el Plan 2). */
export default async function HomePage() {
  const tenant = await getTenant()
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      {tenant.logo_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- logo en dominio externo configurable por cliente
        <img src={tenant.logo_url} alt={`Logo de ${tenant.name}`} className="h-28 w-28 rounded-full object-contain" />
      ) : (
        <div
          aria-hidden
          className="flex h-28 w-28 items-center justify-center rounded-full bg-brand text-4xl font-semibold text-brand-contrast"
        >
          {tenant.name.slice(0, 1).toUpperCase()}
        </div>
      )}
      <h1 className="text-2xl font-semibold text-brand">{tenant.name}</h1>
    </main>
  )
}
