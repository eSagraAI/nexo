import type { ClientRealtimeEvent, ServerRealtimeEvent } from '@nexo/shared'
import { useCallback, useEffect, useRef, useState } from 'react'

export type ConnectionStatus = 'offline' | 'connecting' | 'online'

interface UseRealtimeOptions {
  enabled: boolean
  onEvent: (event: ServerRealtimeEvent) => void
}

export function useRealtime({ enabled, onEvent }: UseRealtimeOptions) {
  const [status, setStatus] = useState<ConnectionStatus>('offline')
  const socketRef = useRef<WebSocket | null>(null)
  const onEventRef = useRef(onEvent)
  onEventRef.current = onEvent

  useEffect(() => {
    if (!enabled) {
      setStatus('offline')
      return
    }

    let stopped = false
    let attempt = 0
    let hadConnected = false
    let reconnectTimer: number | undefined

    const connect = () => {
      if (stopped) return
      setStatus('connecting')
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws'
      const socket = new WebSocket(`${protocol}://${window.location.host}/ws`)
      socketRef.current = socket

      socket.onopen = () => {
        if (stopped) {
          socket.close()
          return
        }
        attempt = 0
        setStatus('online')
        if (hadConnected) onEventRef.current({ type: 'workspace.refresh' })
        hadConnected = true
      }

      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as ServerRealtimeEvent
          onEventRef.current(parsed)
        } catch {
          // Ignoramos mensajes que no sean JSON válido.
        }
      }

      socket.onclose = (event) => {
        if (stopped) return
        socketRef.current = null
        if (event.code === 4401 || event.code === 4403) {
          setStatus('offline')
          return
        }
        setStatus('connecting')
        const delay = Math.min(800 * 2 ** attempt, 8000) + Math.round(Math.random() * 250)
        attempt += 1
        reconnectTimer = window.setTimeout(connect, delay)
      }

      socket.onerror = () => {
        socket.close()
      }
    }

    connect()

    return () => {
      stopped = true
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      socketRef.current?.close()
      socketRef.current = null
    }
  }, [enabled])

  const send = useCallback((event: ClientRealtimeEvent) => {
    const socket = socketRef.current
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event))
  }, [])

  return { status, send }
}
