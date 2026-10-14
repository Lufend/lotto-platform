import { handleRandom } from '@/lib/api/raffle-read'

export async function GET(req: Request, ctx: { params: Promise<{ raffleId: string }> }) {
  return handleRandom(req, (await ctx.params).raffleId)
}
