import { getTenant } from '@/lib/tenant'
import { getPaymentAccounts, getRotationSellers, getTenantConfig } from '@/lib/public-data'
import { pickSeller } from '@/lib/domain/rotation'
import { formatPhone, waLink } from '@/lib/domain/phone'
import { PaymentAccounts } from '@/components/public/PaymentAccounts'
import { WhatsAppIcon } from '@/components/public/Icons'

/**
 * Sitio público: todo depende del cliente de la request y se lee en cada visita, así que la navegación espera al
 * servidor a propósito en lugar de transmitir un esqueleto (las páginas de rifa además responden 404/redirección
 * reales desde el render). Mismo criterio que el layout `(public)`; sin esto, `next dev` avisa "uncached data".
 */
export const instant = false

export default async function PagosPage() {
  const tenant = await getTenant()
  const [config, accounts] = await Promise.all([getTenantConfig(tenant.id), getPaymentAccounts(tenant.id)])
  const s = config.settings
  let phone: string | null = null
  if (s.show_whatsapp_in_payments) {
    phone = s.rotate_phones_in_payments
      ? (pickSeller(await getRotationSellers(tenant.id, null), new Date())?.phone ?? tenant.primary_phone)
      : tenant.primary_phone
  }
  return (
    <main className="flex flex-1 flex-col gap-5 px-4 pb-6">
      <h1 className="text-center text-2xl font-bold uppercase text-brand-text">MÉTODOS DE PAGO</h1>
      {tenant.payment_warning_text ? (
        <div role="note" className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
          {tenant.payment_warning_text}
        </div>
      ) : null}
      <PaymentAccounts
        accounts={accounts.map(({ id, type, bank, holder_name, number, clabe, account, address, note }) => ({
          id, type, bank, holder_name, number, clabe, account, address, note,
        }))}
      />
      {phone ? (
        <a
          href={waLink(phone, tenant.phone_country_code)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-brand bg-white px-4 py-4 text-center text-base font-bold uppercase text-brand-text shadow-sm"
        >
          <WhatsAppIcon className="h-5 w-5 shrink-0" /> ¿DUDAS? ESCRÍBENOS POR WHATSAPP · {formatPhone(phone, s.phone_format)}
        </a>
      ) : null}
    </main>
  )
}
