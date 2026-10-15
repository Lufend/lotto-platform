import { handleBitmap } from '@/lib/api/raffle-read'

export async function GET(req: Request, ctx: { params: Promise<{ raffleId: string }> }) {
  return handleBitmap(req, (await ctx.params).raffleId)
}
