import Link from 'next/link'

/** Enlace de invitación/recuperación inválido, caducado o ya usado (panel y plataforma). */
export function InvalidLink({ recoverHref, loginHref }: { recoverHref: string; loginHref: string }) {
  return (
    <div className="space-y-3">
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
        El enlace no es válido o ya caducó. Solicita uno nuevo o pide al administrador una nueva invitación.
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link href={recoverHref} className="font-medium text-brand-text underline-offset-4 hover:underline">
          Solicitar un enlace nuevo
        </Link>
        <Link href={loginHref} className="font-medium text-brand-text underline-offset-4 hover:underline">
          Ir a iniciar sesión
        </Link>
      </div>
    </div>
  )
}
