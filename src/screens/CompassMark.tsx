export interface CompassMarkProps {
  readonly size?: number
  readonly className?: string
}

export function CompassMark({ size = 32, className }: CompassMarkProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="16" cy="16" r="12.5" stroke="currentColor" strokeWidth="2" />
      <path
        d="M16 1.5L18.8 13.2L30.5 16L18.8 18.8L16 30.5L13.2 18.8L1.5 16L13.2 13.2L16 1.5Z"
        fill="currentColor"
      />
      <circle cx="16" cy="16" r="2.2" fill="var(--color-navy-950)" />
    </svg>
  )
}
