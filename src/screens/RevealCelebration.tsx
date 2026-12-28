import { useMemo } from 'react'

interface ConfettiPiece {
  readonly id: number
  readonly leftPct: number
  readonly delayMs: number
  readonly durationMs: number
  readonly driftPx: number
  readonly spinDeg: number
  readonly color: string
  readonly widthPx: number
  readonly heightPx: number
  readonly radius: string
}

const COLORS = ['#ffd12c', '#0b57d0', '#082443', '#38bdf8', '#f59e0b', '#ffffff']

function seededUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

export function RevealCelebration({
  roundId,
  points,
}: {
  readonly roundId: string
  readonly points: number
}) {
  const count = points >= 900 ? 36 : points >= 600 ? 18 : 0

  const pieces = useMemo<ConfettiPiece[]>(() => {
    if (count === 0) return []
    const baseSeed = roundId
      .split('')
      .reduce((acc, ch, i) => acc + ch.charCodeAt(0) * (i + 1), 17)

    return Array.from({ length: count }, (_, idx) => {
      const s = baseSeed + idx * 31
      const isDot = seededUnit(s + 1) > 0.72
      return {
        id: idx,
        leftPct: 18 + seededUnit(s + 2) * 64,
        delayMs: Math.round(seededUnit(s + 3) * 260),
        durationMs: 1450 + Math.round(seededUnit(s + 4) * 650),
        driftPx: Math.round((seededUnit(s + 5) - 0.5) * 180),
        spinDeg: Math.round((seededUnit(s + 6) > 0.5 ? 1 : -1) * (240 + seededUnit(s + 7) * 300)),
        color: COLORS[idx % COLORS.length]!,
        widthPx: isDot ? 8 : 10,
        heightPx: isDot ? 8 : 6,
        radius: isDot ? '999px' : '2px',
      }
    })
  }, [count, roundId])

  if (pieces.length === 0) {
    return null
  }

  return (
    <div
      key={`${roundId}:${points}`}
      className="reveal-confetti"
      aria-hidden="true"
    >
      {pieces.map((piece) => (
        <span
          key={piece.id}
          className="reveal-confetti__piece"
          style={
            {
              left: `${piece.leftPct}%`,
              width: `${piece.widthPx}px`,
              height: `${piece.heightPx}px`,
              borderRadius: piece.radius,
              backgroundColor: piece.color,
              animationDelay: `${piece.delayMs}ms`,
              animationDuration: `${piece.durationMs}ms`,
              '--drift-x': `${piece.driftPx}px`,
              '--spin-deg': `${piece.spinDeg}deg`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  )
}
