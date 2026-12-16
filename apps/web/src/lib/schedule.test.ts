import { describe, expect, it } from 'vitest'
import {
  defaultScheduleDate,
  formatScheduleDate,
  fromDateTimeLocalValue,
  relativeScheduleLabel,
  reminderQuickOptions,
  reminderStatusLabel,
  scheduledStatusLabel,
  toDateTimeLocalValue,
} from './schedule'

describe('programados y recordatorios: utilidades de cliente', () => {
  it('convierte entre datetime-local e ISO conservando la hora local', () => {
    const date = new Date(2026, 11, 16, 9, 30, 0)
    const local = toDateTimeLocalValue(date)
    expect(local).toBe('2026-12-16T09:30')
    const iso = fromDateTimeLocalValue(local)
    expect(iso).not.toBeNull()
    const back = new Date(iso ?? '')
    expect(back.getFullYear()).toBe(2026)
    expect(back.getMonth()).toBe(11)
    expect(back.getDate()).toBe(16)
    expect(back.getHours()).toBe(9)
    expect(back.getMinutes()).toBe(30)
    expect(fromDateTimeLocalValue('')).toBeNull()
    expect(fromDateTimeLocalValue('no-es-fecha')).toBeNull()
  })

  it('propone una hora futura redondeada a cinco minutos', () => {
    const now = new Date(2026, 11, 16, 10, 2, 30)
    const next = new Date(defaultScheduleDate(now))
    expect(next.getTime()).toBeGreaterThan(now.getTime())
    expect(next.getMinutes() % 5).toBe(0)
    expect(next.getSeconds()).toBe(0)
  })

  it('describe fechas relativas y absolutas', () => {
    const now = new Date('2026-12-16T10:00:00.000Z')
    expect(relativeScheduleLabel('2026-12-16T10:20:00.000Z', now)).toBe('en 20 min')
    expect(relativeScheduleLabel('2026-12-16T12:00:00.000Z', now)).toBe('en 2 h')
    expect(relativeScheduleLabel('2026-12-15T10:00:00.000Z', now)).toBe('hace 1 d')
    expect(formatScheduleDate('2026-12-16T10:20:00.000Z')).toContain('dic')
  })

  it('ofrece opciones rápidas futuras para recordatorios', () => {
    const now = new Date(2026, 11, 16, 10, 0, 0)
    const options = reminderQuickOptions(now)
    expect(options.map((option) => option.label)).toEqual([
      'En 20 minutos',
      'En 1 hora',
      'Mañana a las 9:00',
    ])
    for (const option of options) {
      expect(new Date(option.iso).getTime()).toBeGreaterThan(now.getTime())
    }
    const tomorrow = new Date(options[2]?.iso ?? '')
    expect(tomorrow.getDate()).toBe(17)
    expect(tomorrow.getHours()).toBe(9)
  })

  it('etiqueta los estados de programados y recordatorios', () => {
    expect(scheduledStatusLabel('pending')).toBe('Programado')
    expect(scheduledStatusLabel('sent')).toBe('Enviado')
    expect(scheduledStatusLabel('cancelled')).toBe('Cancelado')
    expect(scheduledStatusLabel('failed')).toBe('Fallido')
    expect(reminderStatusLabel('pending')).toBe('Pendiente')
    expect(reminderStatusLabel('sent')).toBe('Recordado')
    expect(reminderStatusLabel('cancelled')).toBe('Cancelado')
  })
})
