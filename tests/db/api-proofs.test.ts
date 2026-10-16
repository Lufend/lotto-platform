import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { createTenant, sql } from './helpers'
import { handleProof, MAX_PROOF_BYTES } from '@/lib/api/proofs'
import { handleReserve } from '@/lib/api/reserve'
import { createServiceClient } from '@/lib/supabase/service'
import { MESSAGES } from '@/lib/api/errors'

// Registra cada escritura en Storage que hace el handler (sin cambiar su comportamiento).
const uploads = vi.hoisted(() => [] as string[])
vi.mock('@/lib/supabase/service', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/supabase/service')>()
  return {
    ...mod,
    createServiceClient: () => {
      const client = mod.createServiceClient()
      const from = client.storage.from.bind(client.storage)
      client.storage.from = (bucket: string) => {
        const api = from(bucket)
        const upload = api.upload.bind(api)
        api.upload = (path, ...rest) => {
          uploads.push(`${bucket}/${path}`)
          return upload(path, ...rest)
        }
        return api
      }
      return client
    },
  }
})

const storage = () => createServiceClient().storage.from('proofs')

/** Lista (recursiva) los objetos del bucket bajo el prefijo `prefix`. */
async function listBucket(prefix: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (p: string) => {
    const { data, error } = await storage().list(p, { limit: 1000 })
    if (error) throw error
    for (const e of data ?? []) {
      if (e.id) out.push(`${p}/${e.name}`)
      else await walk(`${p}/${e.name}`)
    }
  }
  await walk(prefix)
  return out.sort()
}

let ipSeq = 0
const ip = () => `10.79.${Math.floor(Math.random() * 250)}.${(ipSeq++ % 250) + 1}`
const phone = () => '78' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')

const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])

const reserveReq = (tenantId: string, raffleId: string, p: string, numbers: number[]) =>
  new Request('http://demo.test/api/reserve', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip(), 'x-tenant-id': tenantId },
    body: JSON.stringify({
      raffleId, phone: p, name: 'Ana', lastName: 'López', state: 'Tamaulipas',
      numbers, sign: null, source: null, idempotencyKey: crypto.randomUUID(),
    }),
  })

function proofReq(tenantId: string | null, fields: { raffleId?: string; phone?: string; file?: File | null }) {
  const fd = new FormData()
  if (fields.raffleId !== undefined) fd.set('raffleId', fields.raffleId)
  if (fields.phone !== undefined) fd.set('phone', fields.phone)
  if (fields.file) fd.set('file', fields.file)
  return new Request('http://demo.test/api/proofs', {
    method: 'POST',
    headers: { 'x-forwarded-for': ip(), ...(tenantId ? { 'x-tenant-id': tenantId } : {}) },
    body: fd,
  })
}

describe('API de comprobante', () => {
  type T = Awaited<ReturnType<typeof createTenant>>
  let t: T
  let other: T

  beforeAll(async () => {
    t = await createTenant()
    other = await createTenant()
  })

  afterAll(async () => {
    // Solo objetos bajo el prefijo de los tenants de esta prueba.
    for (const tid of [t?.tenantId, other?.tenantId].filter(Boolean) as string[]) {
      const paths: string[] = []
      const walk = async (prefix: string) => {
        const { data } = await storage().list(prefix, { limit: 1000 })
        for (const e of data ?? []) {
          if (e.id) paths.push(`${prefix}/${e.name}`)
          else await walk(`${prefix}/${e.name}`)
        }
      }
      await walk(tid)
      if (paths.length) await storage().remove(paths)
    }
    for (const tid of [t?.tenantId, other?.tenantId].filter(Boolean) as string[]) {
      await sql`delete from rate_limits where key like ${'proof:phone:' + tid + ':%'}`
    }
    await t?.cleanup()
    await other?.cleanup()
    await sql.end()
  })

  const objects = async (tid: string) => {
    const rows = await sql<{ name: string }[]>`select name from storage.objects where bucket_id = 'proofs' and name like ${tid + '/%'}`
    return rows.map((r) => r.name)
  }

  const reserved = async (p: string, numbers: number[]) => {
    const res = await handleReserve(reserveReq(t.tenantId, t.raffleId, p, numbers))
    expect(res.status).toBe(200)
  }

  test('con apartado previo: JPG → 200, proof pending y boletos in_review', async () => {
    const p = phone()
    await reserved(p, [20, 21])
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: p, file: new File([JPG], 'c.jpg', { type: 'image/jpeg' }) }))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const { proofId } = await res.json()
    expect(proofId).toMatch(/^[0-9a-f-]{36}$/)
    const proofs = await sql<{ id: string; status: string; storage_path: string }[]>`
      select id, status, storage_path from payment_proofs where tenant_id = ${t.tenantId} and id = ${proofId}`
    expect(proofs).toHaveLength(1)
    expect(proofs[0].status).toBe('pending')
    expect(proofs[0].storage_path).toMatch(new RegExp(`^${t.tenantId}/${t.raffleId}/${p}/[0-9a-f-]{36}\\.jpg$`))
    expect(await objects(t.tenantId)).toContain(proofs[0].storage_path)
    const tk = await sql<{ status: string }[]>`
      select status from tickets where raffle_id = ${t.raffleId} and number in (20, 21)`
    expect(tk.map((r) => r.status)).toEqual(['in_review', 'in_review'])
  })

  test("teléfono '+52 899 123 4567' → 200", async () => {
    await reserved('8991234567', [30])
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: '+52 899 123 4567', file: new File([JPG], 'c.png', { type: 'image/jpeg' }) }))
    expect(res.status).toBe(200)
  })

  test('sin apartado → 422 no_reserved_tickets y sin objeto nuevo', async () => {
    const p = phone()
    const before = await objects(t.tenantId)
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: p, file: new File([JPG], 'c.jpg', { type: 'image/jpeg' }) }))
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('no_reserved_tickets')
    const after = await objects(t.tenantId)
    expect(after).toEqual(before)
    expect(after.some((n) => n.includes(`/${p}/`))).toBe(false)
  })

  test('pre-chequeo: sin apartados → 422 sin ninguna escritura en Storage (prefijo del tenant igual)', async () => {
    const p = phone()
    const before = await listBucket(t.tenantId)
    const n = uploads.length
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: p, file: new File([JPG], 'c.jpg', { type: 'image/jpeg' }) }))
    expect(res.status).toBe(422)
    expect((await res.json()).message).toBe(MESSAGES.no_reserved_tickets)
    expect(uploads.length).toBe(n)
    expect(await listBucket(t.tenantId)).toEqual(before)
  })

  test('pre-chequeo: boletos ya pagados (sin reserved/in_review) → 422 sin escritura', async () => {
    const p = phone()
    await reserved(p, [50])
    await sql`update tickets set status = 'paid', paid_at = now() where raffle_id = ${t.raffleId} and number = 50`
    const n = uploads.length
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: p, file: new File([JPG], 'c.jpg', { type: 'image/jpeg' }) }))
    expect(res.status).toBe(422)
    expect(uploads.length).toBe(n)
  })

  test('proof:phone: el 429 llega sin escribir en Storage y cada subida cuenta una sola vez', async () => {
    const p = phone()
    await reserved(p, [60])
    const file = () => new File([JPG], 'c.jpg', { type: 'image/jpeg' })
    // Límite 5 por cubeta de 10 min. Con conteo único el primer 429 llega tras ≥ 5 subidas aunque se cruce
    // de cubeta; si pre-chequeo y attach_proof contaran ambos, llegaría tras ≤ 4. Sin depender del reloj.
    let limited: Response | null = null
    let ok = 0
    for (let i = 0; i < 11 && !limited; i++) {
      const n = uploads.length
      const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: p, file: file() }))
      if (res.status === 429) {
        limited = res
        expect(uploads.length).toBe(n)
      } else {
        expect(res.status).toBe(200)
        expect(uploads.length).toBe(n + 1)
        ok++
      }
    }
    expect(limited).not.toBeNull()
    expect((await limited!.json()).message).toBe(MESSAGES.rate_limited)
    expect(ok).toBeGreaterThanOrEqual(5)
    const objs = (await listBucket(t.tenantId)).filter((n) => n.includes(`/${p}/`))
    expect(objs).toHaveLength(ok)
  }, 120_000)

  test('archivo de 5 MB → 413 file_too_large y sin objeto', async () => {
    const p = phone()
    const big = new File([new Uint8Array(5 * 1024 * 1024).fill(0xff)], 'big.jpg', { type: 'image/jpeg' })
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: p, file: big }))
    expect(res.status).toBe(413)
    expect((await res.json()).error).toBe('file_too_large')
    expect((await objects(t.tenantId)).some((n) => n.includes(`/${p}/`))).toBe(false)
  })

  test('límite 4 MB: 4 MB + 1 byte → 413 (aunque el Content-Length pase el pre-chequeo)', async () => {
    expect(MAX_PROOF_BYTES).toBe(4 * 1024 * 1024)
    const p = phone()
    const bytes = new Uint8Array(MAX_PROOF_BYTES + 1).fill(0xff)
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: p, file: new File([bytes], 'x.jpg', { type: 'image/jpeg' }) }))
    expect(res.status).toBe(413)
    expect((await res.json()).message).toBe('El archivo es muy grande (máx 4 MB).')
  })

  test('Content-Length de 4 MB + 1 MB + 1 → 413 sin leer el cuerpo', async () => {
    const req = proofReq(t.tenantId, { raffleId: t.raffleId, phone: phone(), file: new File([JPG], 'c.jpg', { type: 'image/jpeg' }) })
    const headers = new Headers(req.headers)
    headers.set('content-length', String(5 * 1024 * 1024 + 1))
    const res = await handleProof(new Request(req.url, { method: 'POST', headers, body: await req.blob() }))
    expect(res.status).toBe(413)
  })

  test('Content-Length enorme → 413 sin leer el cuerpo', async () => {
    const req = proofReq(t.tenantId, { raffleId: t.raffleId, phone: phone(), file: new File([JPG], 'c.jpg', { type: 'image/jpeg' }) })
    const headers = new Headers(req.headers)
    headers.set('content-length', String(50 * 1024 * 1024))
    const res = await handleProof(new Request(req.url, { method: 'POST', headers, body: await req.blob() }))
    expect(res.status).toBe(413)
  })

  test('text/plain → 415', async () => {
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: phone(), file: new File(['hola'], 'a.txt', { type: 'text/plain' }) }))
    expect(res.status).toBe(415)
    expect((await res.json()).error).toBe('unsupported_type')
  })

  test('MIME image/jpeg con bytes de texto → 415', async () => {
    const p = phone()
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: p, file: new File(['esto no es una imagen'], 'x.jpg', { type: 'image/jpeg' }) }))
    expect(res.status).toBe(415)
    expect((await objects(t.tenantId)).some((n) => n.includes(`/${p}/`))).toBe(false)
  })

  test('PDF válido → 200', async () => {
    const p = phone()
    await reserved(p, [40])
    const pdf = new File([new TextEncoder().encode('%PDF-1.4\n%%EOF')], 'c.pdf', { type: 'application/pdf' })
    const res = await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: p, file: pdf }))
    expect(res.status).toBe(200)
  })

  test('validaciones: sin tenant, rifa ajena, teléfono inválido, sin archivo, cuerpo no multipart', async () => {
    const file = () => new File([JPG], 'c.jpg', { type: 'image/jpeg' })
    expect((await handleProof(proofReq(null, { raffleId: t.raffleId, phone: phone(), file: file() }))).status).toBe(404)
    expect((await handleProof(proofReq(other.tenantId, { raffleId: t.raffleId, phone: phone(), file: file() }))).status).toBe(404)
    expect((await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: '123', file: file() }))).status).toBe(400)
    expect((await handleProof(proofReq(t.tenantId, { raffleId: t.raffleId, phone: phone() }))).status).toBe(400)
    const bad = new Request('http://demo.test/api/proofs', {
      method: 'POST', headers: { 'x-tenant-id': t.tenantId, 'content-type': 'application/json' }, body: '{}',
    })
    expect((await handleProof(bad)).status).toBe(400)
  })
})
