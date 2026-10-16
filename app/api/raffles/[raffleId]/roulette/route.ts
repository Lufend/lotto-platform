import { handleRoulette } from '@/lib/api/raffle-read'

export async function GET(req: Request, ctx: { params: Promise<{ raffleId: string }> }) {
  return handleRoulette(req, (await ctx.params).raffleId)
}
