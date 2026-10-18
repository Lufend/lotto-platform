import { connection } from 'next/server'
import { handleHealth } from '@/lib/api/health'

// Chequeo de salud para monitores (ops/README.md). `connection()`: siempre en tiempo de petición, nunca prerenderizado.
export async function GET() {
  await connection()
  return handleHealth('GET')
}

export async function HEAD() {
  await connection()
  return handleHealth('HEAD')
}
