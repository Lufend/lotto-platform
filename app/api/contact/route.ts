import { handleContact } from '@/lib/api/contact'

// Solo POST: el teléfono va en el cuerpo, nunca en la URL (GET → 405 automático).
export const POST = (req: Request) => handleContact(req)
