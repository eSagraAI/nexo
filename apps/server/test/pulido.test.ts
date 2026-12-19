import { describe, expect, it } from 'vitest'
import { formatAuditSize } from '../src/routes/backup.js'

describe('pulido: auditoría de copias', () => {
  it('formatea tamaños legibles en bytes, KB y MB', () => {
    expect(formatAuditSize(512)).toBe('512 B')
    expect(formatAuditSize(733_536)).toBe('716 KB')
    expect(formatAuditSize(1024 * 1024 * 2.5)).toBe('2.5 MB')
  })
})
