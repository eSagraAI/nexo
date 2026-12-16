import { cn } from '../lib/format'

export function LogoMark({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <svg
      className={cn('logo-mark', className)}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="12" fill="currentColor" />
      <path
        d="M11.5 26V14.2c0-1.1 1.35-1.7 2.14-.94L26.36 25.2c.8.77 2.14.2 2.14-.93V13"
        stroke="var(--logo-ink, #f7f2e8)"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="28.5" cy="27.2" r="2.6" fill="var(--logo-accent, #e9b44c)" />
    </svg>
  )
}

export function Brand({
  compact = false,
  size = 34,
  className,
}: {
  compact?: boolean
  size?: number
  className?: string
}) {
  return (
    <span className={cn('brand', className)}>
      <LogoMark size={size} />
      {!compact && (
        <span className="brand-word">
          nexo<span className="brand-dot">.</span>
        </span>
      )}
    </span>
  )
}
