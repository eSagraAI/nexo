import { describe, expect, it } from 'vitest'
import { overlayBadgePixels } from './desktop'

describe('badge del icono de la app', () => {
  it('genera un icono RGBA de 32×32 con el contador y lo vacía en cero', () => {
    const empty = overlayBadgePixels(0)
    expect(empty).toHaveLength(32 * 32 * 4)
    expect(empty.every((value) => value === 0)).toBe(true)
    const one = overlayBadgePixels(1)
    const twelve = overlayBadgePixels(12)
    expect(one.some((value) => value === 255)).toBe(true)
    expect(twelve.some((value) => value === 255)).toBe(true)
    expect(Buffer.from(one).equals(Buffer.from(twelve))).toBe(false)
    const many = overlayBadgePixels(250)
    expect(many).toHaveLength(32 * 32 * 4)
  })
})
