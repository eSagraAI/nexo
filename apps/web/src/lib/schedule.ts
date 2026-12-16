import type { ReminderStatus, ScheduledMessageStatus } from '@nexo/shared'

export function toDateTimeLocalValue(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${year}-${month}-${day}T${hours}:${minutes}`
}

export function fromDateTimeLocalValue(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const date = new Date(trimmed)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

export function defaultScheduleDate(now = new Date()): string {
  const next = new Date(now.getTime() + 60 * 60 * 1000)
  next.setSeconds(0, 0)
  const remainder = next.getMinutes() % 5
  if (remainder !== 0) next.setMinutes(next.getMinutes() + (5 - remainder))
  return toDateTimeLocalValue(next)
}

export function formatScheduleDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('es-ES', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function relativeScheduleLabel(iso: string, now = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const diffMs = date.getTime() - now.getTime()
  const absMinutes = Math.round(Math.abs(diffMs) / 60000)
  const future = diffMs >= 0
  if (absMinutes < 1) return future ? 'ahora mismo' : 'hace un momento'
  if (absMinutes < 60) return future ? `en ${absMinutes} min` : `hace ${absMinutes} min`
  const hours = Math.round(absMinutes / 60)
  if (hours < 24) return future ? `en ${hours} h` : `hace ${hours} h`
  const days = Math.round(hours / 24)
  return future ? `en ${days} d` : `hace ${days} d`
}

export function reminderQuickOptions(now = new Date()): Array<{ label: string; iso: string }> {
  const in20 = new Date(now.getTime() + 20 * 60 * 1000)
  const inHour = new Date(now.getTime() + 60 * 60 * 1000)
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0)
  if (tomorrow.getTime() <= now.getTime()) tomorrow.setDate(tomorrow.getDate() + 1)
  return [
    { label: 'En 20 minutos', iso: in20.toISOString() },
    { label: 'En 1 hora', iso: inHour.toISOString() },
    { label: 'Mañana a las 9:00', iso: tomorrow.toISOString() },
  ]
}

export function scheduledStatusLabel(status: ScheduledMessageStatus): string {
  switch (status) {
    case 'pending':
      return 'Programado'
    case 'sent':
      return 'Enviado'
    case 'cancelled':
      return 'Cancelado'
    default:
      return 'Fallido'
  }
}

export function reminderStatusLabel(status: ReminderStatus): string {
  switch (status) {
    case 'pending':
      return 'Pendiente'
    case 'sent':
      return 'Recordado'
    default:
      return 'Cancelado'
  }
}
