/** Mueve un favorito una posición arriba o abajo sin mutar la lista original. */
export function moveFavorite(order: string[], channelId: string, delta: -1 | 1): string[] {
  const index = order.indexOf(channelId)
  if (index === -1) return order
  const nextIndex = index + delta
  if (nextIndex < 0 || nextIndex >= order.length) return order
  const next = [...order]
  const [item] = next.splice(index, 1)
  if (!item) return order
  next.splice(nextIndex, 0, item)
  return next
}

/** Ordena los canales favoritos según el orden guardado y deja al final los no listados. */
export function orderFavoriteChannels<T extends { id: string }>(
  order: string[],
  channels: T[],
): T[] {
  const byId = new Map(channels.map((channel) => [channel.id, channel]))
  const seen = new Set<string>()
  const ordered: T[] = []
  for (const id of order) {
    const channel = byId.get(id)
    if (channel && !seen.has(id)) {
      seen.add(id)
      ordered.push(channel)
    }
  }
  for (const channel of channels) {
    if (!seen.has(channel.id)) ordered.push(channel)
  }
  return ordered
}
