import { describe, expect, test, vi } from 'vitest'
import { NOT_ADDABLE, decideInvite, decideResend, inviteOutcomeResult, resendOutcomeResult, type ExistingUser, type InsertResult, type SendResult } from './invite-flow'

function deps(opts: { existing?: ExistingUser | null; send?: SendResult; insert?: InsertResult } = {}) {
  return {
    lookup: vi.fn(async () => opts.existing ?? null),
    send: vi.fn(async () => opts.send ?? ({ ok: true, userId: 'new-user' } as SendResult)),
    insertMember: vi.fn(async () => opts.insert ?? ('ok' as InsertResult)),
    deleteUser: vi.fn(async () => {}),
  }
}

describe('decideInvite', () => {
  test('correo nuevo: envía y agrega membresía', async () => {
    const d = deps()
    expect(await decideInvite('a@b.mx', d)).toEqual({ outcome: 'invited', userId: 'new-user' })
    expect(d.send).toHaveBeenCalledWith('a@b.mx')
    expect(d.insertMember).toHaveBeenCalledWith('new-user')
  })

  test('límite de envío: sin membresía', async () => {
    const d = deps({ send: { ok: false, reason: 'send_failed' } })
    expect((await decideInvite('a@b.mx', d)).outcome).toBe('send_failed')
    expect(d.insertMember).not.toHaveBeenCalled()
    expect(inviteOutcomeResult('send_failed', 'a@b.mx')).toEqual({ ok: false, error: 'No se pudo enviar la invitación; intenta más tarde.' })
  })

  test('correo rechazado por Auth: error de campo, sin membresía', async () => {
    const d = deps({ send: { ok: false, reason: 'invalid_email' } })
    expect((await decideInvite('a@b.mx', d)).outcome).toBe('invalid_email')
    expect(d.insertMember).not.toHaveBeenCalled()
  })

  test('membresía falla tras invitar a un correo nuevo: se borra el usuario recién creado', async () => {
    const d = deps({ insert: 'error' })
    expect((await decideInvite('a@b.mx', d)).outcome).toBe('error')
    expect(d.deleteUser).toHaveBeenCalledWith('new-user')
  })

  test('cuenta pendiente (sin confirmar): reenvía la invitación y agrega acceso', async () => {
    const d = deps({ existing: { id: 'u1', active: false, superadmin: false }, send: { ok: true, userId: 'u1' } })
    expect(await decideInvite('a@b.mx', d)).toEqual({ outcome: 'invited', userId: 'u1' })
    expect(d.send).toHaveBeenCalledOnce()
    expect(d.insertMember).toHaveBeenCalledWith('u1')
  })

  test('cuenta pendiente que ya es miembro: solo reenvía', async () => {
    const d = deps({ existing: { id: 'u1', active: false, superadmin: false }, send: { ok: true, userId: 'u1' }, insert: 'duplicate' })
    expect((await decideInvite('a@b.mx', d)).outcome).toBe('resent')
    expect(inviteOutcomeResult('resent', 'a@b.mx')).toEqual(inviteOutcomeResult('invited', 'a@b.mx'))
  })

  test('cuenta pendiente y falla el envío: sin membresía y sin borrar la cuenta existente', async () => {
    const d = deps({ existing: { id: 'u1', active: false, superadmin: false }, send: { ok: false, reason: 'send_failed' } })
    expect((await decideInvite('a@b.mx', d)).outcome).toBe('send_failed')
    expect(d.insertMember).not.toHaveBeenCalled()
    expect(d.deleteUser).not.toHaveBeenCalled()
  })

  test('cuenta activa: agrega acceso sin enviar correo', async () => {
    const d = deps({ existing: { id: 'u2', active: true, superadmin: false } })
    expect(await decideInvite('a@b.mx', d)).toEqual({ outcome: 'added_existing', userId: 'u2' })
    expect(d.send).not.toHaveBeenCalled()
    expect(inviteOutcomeResult('added_existing', 'a@b.mx')).toEqual(inviteOutcomeResult('invited', 'a@b.mx'))
  })

  test('cuenta activa que ya es miembro', async () => {
    const d = deps({ existing: { id: 'u2', active: true, superadmin: false }, insert: 'duplicate' })
    expect((await decideInvite('a@b.mx', d)).outcome).toBe('already_member')
  })

  test('superadmin: se rechaza sin enviar ni crear nada', async () => {
    for (const active of [true, false]) {
      const d = deps({ existing: { id: 'sa', active, superadmin: true } })
      expect((await decideInvite('a@b.mx', d)).outcome).toBe('refused_superadmin')
      expect(d.send).not.toHaveBeenCalled()
      expect(d.insertMember).not.toHaveBeenCalled()
    }
    // No se finge un alta (la lista no muestra ninguna fila): error neutro, sin decir "superadmin".
    const r = inviteOutcomeResult('refused_superadmin', 'a@b.mx')
    expect(r).toEqual({ ok: false, error: NOT_ADDABLE })
    expect(JSON.stringify(r)).not.toMatch(/superadmin|tiene acceso/i)
  })
})

test('mensaje neutro (sin enumerar cuentas): correo nuevo, cuenta existente y pendiente dicen lo mismo', () => {
  const done = { ok: true, message: 'Listo: a@b.mx tiene acceso. Si aún no tiene contraseña, recibirá un correo para definirla.' }
  for (const o of ['invited', 'resent', 'added_existing'] as const) {
    expect(inviteOutcomeResult(o, 'a@b.mx')).toEqual(done)
  }
  expect(inviteOutcomeResult('error', 'a@b.mx').ok).toBe(false)
})

describe('decideResend', () => {
  const user = { id: 'u1', email: 'a@b.mx', active: false, superadmin: false }
  test('pendiente → reenvía; activo o superadmin → no envía', async () => {
    const send = vi.fn(async (): Promise<SendResult> => ({ ok: true, userId: 'u1' }))
    expect((await decideResend(user, send)).outcome).toBe('resent')
    expect((await decideResend({ ...user, active: true }, send)).outcome).toBe('already_active')
    expect((await decideResend({ ...user, superadmin: true }, send)).outcome).toBe('refused_superadmin')
    expect(send).toHaveBeenCalledOnce()
    const failing = vi.fn(async (): Promise<SendResult> => ({ ok: false, reason: 'send_failed' }))
    expect((await decideResend(user, failing)).outcome).toBe('send_failed')
    expect(resendOutcomeResult('resent', 'a@b.mx')).toEqual({ ok: true, message: 'Invitación reenviada a a@b.mx.' })
    expect(resendOutcomeResult('send_failed', 'a@b.mx')).toEqual({ ok: false, error: 'No se pudo enviar la invitación; intenta más tarde.' })
  })
})
