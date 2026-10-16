'use client'

import { useState } from 'react'

export type AccountView = {
  id: string
  type: string
  bank: string | null
  holder_name: string | null
  number: string | null
  clabe: string | null
  account: string | null
  address: string | null
  note: string | null
}

const GROUPS: { type: string; label: string }[] = [
  { type: 'card', label: 'Tarjeta' },
  { type: 'oxxo', label: 'OXXO' },
  { type: 'transfer', label: 'Transferencia' },
  { type: 'usa', label: 'Desde Estados Unidos' },
]

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // cae al respaldo con textarea
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  async function onCopy() {
    if (await copyText(value)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase text-neutral-500">{label}</p>
        <p className="break-all text-base font-bold text-neutral-900">{value}</p>
      </div>
      <button
        type="button"
        onClick={onCopy}
        aria-label={`Copiar ${label}`}
        className="shrink-0 rounded-xl border border-brand px-3 py-2 text-sm font-bold uppercase text-brand-text"
      >
        {copied ? 'Copiado' : 'Copiar'}
      </button>
    </div>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <p className="text-sm text-neutral-700">
      <span className="font-semibold">{label}:</span> {value}
    </p>
  )
}

export function PaymentAccounts({ accounts }: { accounts: AccountView[] }) {
  const groups = GROUPS.map((g) => ({ ...g, items: accounts.filter((a) => a.type === g.type) })).filter((g) => g.items.length)
  if (!groups.length) return <p className="text-center text-sm text-neutral-600">Pronto publicaremos los métodos de pago.</p>
  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => (
        <section key={g.type} aria-label={g.label} className="flex flex-col gap-3">
          <h2 className="text-lg font-bold uppercase text-brand-text">{g.label}</h2>
          {g.items.map((a) => (
            <div key={a.id} className="flex flex-col gap-3 rounded-xl border border-brand/40 bg-white p-4 shadow-sm">
              {a.bank ? <p className="text-base font-bold text-neutral-900">{a.bank}</p> : null}
              {a.holder_name ? <Line label="Titular" value={a.holder_name} /> : null}
              {a.number ? <CopyRow label="Número" value={a.number} /> : null}
              {a.clabe ? <CopyRow label="CLABE" value={a.clabe} /> : null}
              {a.account ? <CopyRow label="Cuenta" value={a.account} /> : null}
              {a.address ? <Line label="Dirección" value={a.address} /> : null}
              {a.note ? <Line label="Nota" value={a.note} /> : null}
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}
