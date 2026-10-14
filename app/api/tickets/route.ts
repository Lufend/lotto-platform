import { handleTickets } from '@/lib/api/tickets'

export const GET = (req: Request) => handleTickets(req)
