import { describe, expect, it } from 'vitest'
import { moveFavorite, orderFavoriteChannels } from './favorites'

describe('favoritos ordenables', () => {
  const order = ['a', 'b', 'c']

  it('mueve un favorito arriba y abajo sin mutar la lista original', () => {
    const movedDown = moveFavorite(order, 'a', 1)
    expect(movedDown).toEqual(['b', 'a', 'c'])
    expect(order).toEqual(['a', 'b', 'c'])
    expect(moveFavorite(order, 'c', -1)).toEqual(['a', 'c', 'b'])
  })

  it('no cambia el orden en los extremos ni con ids desconocidos', () => {
    expect(moveFavorite(order, 'a', -1)).toBe(order)
    expect(moveFavorite(order, 'c', 1)).toBe(order)
    expect(moveFavorite(order, 'x', 1)).toBe(order)
    expect(moveFavorite([], 'a', 1)).toEqual([])
  })

  it('ordena los canales favoritos y deja al final los no listados', () => {
    const channels = [
      { id: 'c', name: 'c' },
      { id: 'x', name: 'x' },
      { id: 'a', name: 'a' },
      { id: 'b', name: 'b' },
    ]
    expect(orderFavoriteChannels(['b', 'a', 'missing', 'b'], channels).map((c) => c.id)).toEqual([
      'b',
      'a',
      'c',
      'x',
    ])
    expect(orderFavoriteChannels([], channels).map((c) => c.id)).toEqual(['c', 'x', 'a', 'b'])
  })
})
