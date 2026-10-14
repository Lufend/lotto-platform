import { handleSearch } from '@/lib/api/raffle-read'

export async function GET(req: Request, ctx: { params: Promise<{ raffleId: string }> }) {
  return handleSearch(req, (await ctx.params).raffleId)
}
