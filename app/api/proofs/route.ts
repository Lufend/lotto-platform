import { handleProof } from '@/lib/api/proofs'

export const POST = (req: Request) => handleProof(req)
