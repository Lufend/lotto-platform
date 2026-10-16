import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/**
 * apartar.spec.ts y verificador.spec.ts usan el mismo teléfono de prueba y cada uno borra lo de ese
 * teléfono en su limpieza; Playwright corre archivos en paralelo, así que se serializan con un
 * archivo-candado local (no con un candado de BD: el pooler de sesión puede retenerlo si el proceso muere).
 * Un candado cuyo proceso ya no existe se considera abandonado y se reemplaza.
 */
const lockPath = (name: string) => path.join(tmpdir(), `lotto-e2e-${name}.lock`)

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Candado genérico entre archivos de specs (mismo mecanismo): p. ej. 'demo-theme' serializa
 * smoke.spec (espera el color #CB3C35) con admin-settings.spec (lo cambia y lo restaura).
 */
export async function lockResource(name: string, timeoutMs = 170_000): Promise<void> {
  const file = lockPath(name)
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const fd = openSync(file, 'wx')
      writeSync(fd, String(process.pid))
      closeSync(fd)
      return
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    let owner = NaN
    try {
      owner = Number(readFileSync(file, 'utf8'))
    } catch {
      continue // se liberó entre el intento y la lectura
    }
    if (Number.isInteger(owner) && owner > 0 && !alive(owner)) {
      try {
        unlinkSync(file)
      } catch {}
      continue
    }
    if (Date.now() > deadline) throw new Error(`Tiempo agotado esperando el candado de prueba ${name}`)
    await new Promise((r) => setTimeout(r, 250))
  }
}

export function unlockResource(name: string): void {
  const file = lockPath(name)
  try {
    if (Number(readFileSync(file, 'utf8')) === process.pid) unlinkSync(file)
  } catch {}
}

export const lockTestPhone = (phone: string, timeoutMs?: number) => lockResource(`phone-${phone}`, timeoutMs)
export const unlockTestPhone = (phone: string) => unlockResource(`phone-${phone}`)
