import { handleContact } from '@/lib/api/contact'

export const GET = (req: Request) => handleContact(req)
