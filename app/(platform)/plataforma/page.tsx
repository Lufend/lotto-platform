import type { Metadata } from 'next'
import { Ticket, ShieldCheck, Smartphone, Trophy, LayoutDashboard, Mail } from 'lucide-react'
import { platformContactEmail, platformName } from '@/lib/platform'

/**
 * Landing del dominio de plataforma (`PLATFORM_DOMAIN`). El proxy reescribe `/` a esta ruta; por su
 * ruta interna (o en un dominio de cliente) responde 404. Sin datos de clientes.
 */
export function generateMetadata(): Metadata {
  return {
    title: platformName(),
    description: 'Sitios de rifas con boletos en línea, pagos verificados y panel de administración.',
  }
}

const FEATURES = [
  { icon: Ticket, title: 'Tu sitio de rifas', body: 'Con tu dominio, tu logo y tus colores. Boletos en línea con búsqueda, maquinita de la suerte y lista de números.' },
  { icon: ShieldCheck, title: 'Pagos verificados', body: 'Tus clientes suben su comprobante y tú lo apruebas o rechazas desde el panel; el verificador público muestra el estado de cada boleto.' },
  { icon: LayoutDashboard, title: 'Panel de administración', body: 'Ventas, apartados, comprobantes, participantes y vendedores con sus propios accesos.' },
  { icon: Trophy, title: 'Ruleta y ganadores', body: 'Sorteo auditable entre los boletos pagados o por número de Lotería Nacional, y publicación del ganador.' },
  { icon: Smartphone, title: 'Pensado para el celular', body: 'Tus participantes apartan y pagan desde el teléfono en pocos pasos.' },
] as const

export default function PlatformLanding() {
  const name = platformName()
  const email = platformContactEmail()
  return (
    <div className="flex min-h-dvh flex-1 flex-col bg-white text-neutral-900">
      <header className="border-b border-neutral-200">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-2 px-4">
          <span aria-hidden className="flex size-8 items-center justify-center rounded-lg bg-brand text-brand-contrast">
            <Ticket className="size-4" />
          </span>
          <span className="font-semibold">{name}</span>
        </div>
      </header>

      <main className="flex-1">
        <section className="mx-auto max-w-5xl px-4 py-14 md:py-20">
          <h1 className="max-w-3xl text-3xl font-bold tracking-tight md:text-5xl">{name}</h1>
          <p className="mt-4 max-w-2xl text-lg text-neutral-600">
            La plataforma para organizar rifas en línea: tu propio sitio, apartado de boletos, comprobantes de pago y un panel para
            administrarlo todo.
          </p>
          {email ? (
            <a
              href={`mailto:${email}`}
              className="mt-8 inline-flex h-11 items-center gap-2 rounded-lg bg-brand px-5 font-medium text-brand-contrast"
            >
              <Mail className="size-4" aria-hidden /> Quiero mi sitio
            </a>
          ) : null}
        </section>

        <section aria-labelledby="ofrece" className="border-t border-neutral-200 bg-neutral-50">
          <div className="mx-auto max-w-5xl px-4 py-14">
            <h2 id="ofrece" className="text-2xl font-semibold">
              Qué ofrecemos
            </h2>
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <li key={title} className="rounded-xl border border-neutral-200 bg-white p-5">
                  <Icon className="size-6 text-brand" aria-hidden />
                  <h3 className="mt-3 font-semibold">{title}</h3>
                  <p className="mt-1 text-sm text-neutral-600">{body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="contacto" className="mx-auto max-w-5xl px-4 py-14">
          <h2 id="contacto" className="text-2xl font-semibold">
            Contacto
          </h2>
          {email ? (
            <p className="mt-3 text-neutral-600">
              Escríbenos a{' '}
              <a href={`mailto:${email}`} className="font-medium text-brand-text underline underline-offset-2">
                {email}
              </a>{' '}
              y te ayudamos a publicar tu sitio de rifas.
            </p>
          ) : (
            <p className="mt-3 text-neutral-600">Pide información a tu asesor para publicar tu sitio de rifas.</p>
          )}
        </section>
      </main>

      <footer className="border-t border-neutral-200 py-6 text-center text-sm text-neutral-500">
        © {name}
      </footer>
    </div>
  )
}
