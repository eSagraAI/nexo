const timeFormatter = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' })
const dayFormatter = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long' })
const dayWithYearFormatter = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})
const weekdayFormatter = new Intl.DateTimeFormat('es-ES', { weekday: 'long' })
const fullFormatter = new Intl.DateTimeFormat('es-ES', {
  dateStyle: 'long',
  timeStyle: 'short',
})

export function isSameDay(left: string | Date, right: string | Date): boolean {
  const a = typeof left === 'string' ? new Date(left) : left
  const b = typeof right === 'string' ? new Date(right) : right
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

export function formatTime(iso: string): string {
  return timeFormatter.format(new Date(iso))
}

export function formatDayLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (isSameDay(date, now)) return 'Hoy'
  if (isSameDay(date, yesterday)) return 'Ayer'
  const withinWeek = now.getTime() - date.getTime() < 6 * 24 * 60 * 60 * 1000
  if (withinWeek) {
    const weekday = weekdayFormatter.format(date)
    return weekday.charAt(0).toUpperCase() + weekday.slice(1)
  }
  return date.getFullYear() === now.getFullYear()
    ? dayFormatter.format(date)
    : dayWithYearFormatter.format(date)
}

export function formatFullDate(iso: string): string {
  return fullFormatter.format(new Date(iso))
}

export function formatRelativeShort(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  const diffMs = now.getTime() - date.getTime()
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 1) return 'ahora'
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `hace ${hours} h`
  if (isSameDay(date, now)) return formatTime(iso)
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (isSameDay(date, yesterday)) return `ayer, ${formatTime(iso)}`
  return dayFormatter.format(date)
}

export function formatShortDate(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (isSameDay(date, now)) return formatTime(iso)
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (isSameDay(date, yesterday)) return 'Ayer'
  return dayFormatter.format(date)
}
