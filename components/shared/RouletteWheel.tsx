'use client'

import { useEffect, useRef } from 'react'
import { SEGMENT_DEG, WHEEL_SEGMENTS } from '@/lib/domain/roulette-wheel'

export const SPIN_MS = 4000

const R = 100
const C = 110

function segmentPath(i: number) {
  // Segmento i centrado en i·36° desde arriba (sentido horario).
  const a0 = ((i * SEGMENT_DEG - SEGMENT_DEG / 2 - 90) * Math.PI) / 180
  const a1 = ((i * SEGMENT_DEG + SEGMENT_DEG / 2 - 90) * Math.PI) / 180
  const p = (a: number) => `${(C + R * Math.cos(a)).toFixed(3)} ${(C + R * Math.sin(a)).toFixed(3)}`
  return `M ${C} ${C} L ${p(a0)} A ${R} ${R} 0 0 1 ${p(a1)} Z`
}

function labelPos(i: number) {
  const a = ((i * SEGMENT_DEG - 90) * Math.PI) / 180
  return { x: C + R * 0.72 * Math.cos(a), y: C + R * 0.72 * Math.sin(a) }
}

/**
 * Rueda SVG de dígitos 0–9. Solo **muestra** un resultado ya decidido en el servidor: gira hasta
 * `rotation` (~4 s) y avisa con `onSettled`. Con `reducedMotion` no anima (salta al final).
 */
export function RouletteWheel({
  rotation,
  spinning,
  reducedMotion,
  onSettled,
  center,
}: {
  rotation: number
  spinning: boolean
  reducedMotion: boolean
  onSettled: () => void
  center?: string
}) {
  const settled = useRef(onSettled)
  useEffect(() => {
    settled.current = onSettled
  })

  useEffect(() => {
    if (!spinning) return
    // `transitionend` puede no llegar (pestaña oculta, sin animación): respaldo con temporizador.
    const t = window.setTimeout(() => settled.current(), reducedMotion ? 0 : SPIN_MS + 150)
    return () => window.clearTimeout(t)
  }, [spinning, rotation, reducedMotion])

  return (
    <div className="relative mx-auto aspect-square w-full max-w-72">
      {/* Puntero */}
      <svg aria-hidden viewBox="0 0 20 16" className="absolute left-1/2 top-0 z-10 w-6 -translate-x-1/2 -translate-y-1 drop-shadow">
        <path d="M0 0 H20 L10 16 Z" className="fill-neutral-900" />
      </svg>
      <svg
        role="img"
        aria-label="Ruleta"
        viewBox="0 0 220 220"
        className="size-full"
        style={{
          transform: `rotate(${rotation}deg)`,
          transition: spinning && !reducedMotion ? `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.8, 0.2, 1)` : 'none',
        }}
      >
        <circle cx={C} cy={C} r={R + 6} className="fill-neutral-900" />
        {Array.from({ length: WHEEL_SEGMENTS }, (_, i) => {
          const { x, y } = labelPos(i)
          return (
            <g key={i}>
              <path d={segmentPath(i)} fill={i % 2 === 0 ? 'var(--brand)' : '#FFFFFF'} stroke="#171717" strokeWidth={0.75} />
              <text
                x={x}
                y={y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={18}
                fontWeight={700}
                fill={i % 2 === 0 ? 'var(--brand-contrast)' : '#171717'}
                transform={`rotate(${i * SEGMENT_DEG} ${x} ${y})`}
              >
                {i}
              </text>
            </g>
          )
        })}
        <circle cx={C} cy={C} r={30} className="fill-white" stroke="#171717" strokeWidth={1.5} />
      </svg>
      {/* El centro no gira: muestra el número cuando la rueda se detiene. */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span className="max-w-[26%] truncate text-center text-sm font-bold tabular-nums text-neutral-900">{center ?? ''}</span>
      </div>
    </div>
  )
}
