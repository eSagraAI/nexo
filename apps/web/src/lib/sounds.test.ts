import type { NotificationKind } from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import { NOTIFICATION_SOUND_PATTERNS, playNotificationSound } from './sounds'

describe('sonidos de Nexo', () => {
  it('define un patrón breve y distinto para cada tipo de aviso', () => {
    const kinds: NotificationKind[] = ['mention', 'thread', 'keyword', 'channel', 'dm']
    const signatures = new Set<string>()
    for (const kind of kinds) {
      const pattern = NOTIFICATION_SOUND_PATTERNS[kind]
      expect(pattern.length).toBeGreaterThan(0)
      let cursor = 0
      for (const tone of pattern) {
        expect(tone.frequency).toBeGreaterThan(200)
        expect(tone.frequency).toBeLessThan(2000)
        expect(tone.durationMs).toBeGreaterThan(30)
        expect(tone.durationMs).toBeLessThanOrEqual(250)
        expect(tone.startMs).toBeGreaterThanOrEqual(cursor - 10)
        cursor = tone.startMs + tone.durationMs
      }
      expect(cursor).toBeLessThanOrEqual(500)
      signatures.add(pattern.map((tone) => `${tone.frequency}:${tone.startMs}`).join('|'))
    }
    expect(signatures.size).toBe(kinds.length)
  })

  it('no falla cuando se pide silencio total o no hay Web Audio', () => {
    expect(() => playNotificationSound('mention', { enabled: false })).not.toThrow()
    expect(() => playNotificationSound('channel')).not.toThrow()
  })
})
