import { Ticket } from 'lucide-react'
import { platformName } from '@/lib/platform'

/** Marca de la plataforma (ícono + nombre) para el área `/super`. */
export function PlatformMark({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <span aria-hidden className="flex size-8 items-center justify-center rounded-lg bg-brand text-brand-contrast">
        <Ticket className="size-4" />
      </span>
      <span className="text-sm font-semibold">{platformName()}</span>
    </div>
  )
}
