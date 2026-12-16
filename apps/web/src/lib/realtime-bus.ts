import type { ServerRealtimeEvent } from '@nexo/shared'

type Listener = (event: ServerRealtimeEvent) => void

const listeners = new Set<Listener>()

export function emitRealtimeEvent(event: ServerRealtimeEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event)
    } catch {
      // Un oyente roto no debe afectar al resto de la aplicación.
    }
  }
}

export function subscribeRealtime(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
