import { handleReserve } from '@/lib/api/reserve'

export const POST = (req: Request) => handleReserve(req)
