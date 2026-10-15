import { PageHeader } from '@/components/admin/PageHeader'
import { SettingsNav } from '@/components/admin/settings/shared'

/** Encabezado y pestañas comunes de Configuración (cada página exige su rol y carga sus datos). */
export default function ConfigLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PageHeader title="Configuración" description="Marca, contenido, opciones, portadas, cuentas de pago, vendedores y usuarios del panel." />
      <SettingsNav />
      {children}
    </>
  )
}
