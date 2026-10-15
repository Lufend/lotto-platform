import { handleTickets } from '@/lib/api/tickets'

// Solo POST: la búsqueda puede ser un teléfono, nunca en la URL (GET → 405 automático).
export const POST = (req: Request) => handleTickets(req)
