import { describe, expect, it } from 'vitest'
import { activeStatus, formatStatusExpiry, isStatusActive } from './status'

const NOW = new Date('2026-12-17T12:00:00.000Z').getTime()

describe('estado de usuario', () => {
  it('no está activo sin texto ni emoji', () => {
    expect(activeStatus({}, NOW).active).toBe(false)
    expect(activeStatus({ statusEmoji: '', statusText: '' }, NOW).active).toBe(false)
    expect(activeStatus({ statusEmoji: '🌴', statusText: 'De vacaciones' }, NOW)).toMatchObject({
      active: true,
      emoji: '🌴',
      text: 'De vacaciones',
      label: '🌴 De vacaciones',
    })
  })

  it('solo muestra emoji o solo texto', () => {
    expect(activeStatus({ statusEmoji: '☕' }, NOW).label).toBe('☕')
    expect(activeStatus({ statusText: 'Concentrado' }, NOW).label).toBe('Concentrado')
  })

  it('caduca en el futuro y se oculta al pasar la fecha', () => {
    const future = new Date(NOW + 60_000).toISOString()
    const past = new Date(NOW - 60_000).toISOString()
    expect(isStatusActive(future, NOW)).toBe(true)
    expect(isStatusActive(past, NOW)).toBe(false)
    expect(isStatusActive(null, NOW)).toBe(true)
    expect(activeStatus({ statusEmoji: '📅', statusExpiresAt: future }, NOW).active).toBe(true)
    expect(activeStatus({ statusEmoji: '📅', statusExpiresAt: past }, NOW).active).toBe(false)
  })

  it('trata una fecha inválida como caducada', () => {
    expect(isStatusActive('no-es-fecha', NOW)).toBe(false)
    expect(activeStatus({ statusText: 'Hola', statusExpiresAt: 'no-es-fecha' }, NOW).active).toBe(
      false,
    )
    expect(formatStatusExpiry('no-es-fecha')).toBe('')
  })
})
