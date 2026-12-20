import type { User } from '@nexo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import CallRoom from './CallRoom'

const me: User = {
  id: 'user-ana',
  name: 'Ana',
  email: 'ana@example.com',
  title: '',
  bio: '',
  statusEmoji: '',
  statusText: '',
  statusExpiresAt: null,
  avatarColor: '#2f8f7a',
  avatarUrl: null,
  isAgent: false,
  dndUntil: null,
  appearance: {
    theme: 'system',
    accent: 'coral',
    density: 'comfortable',
    chatFontSize: 'medium',
  },
  createdAt: '2026-12-17T10:00:00.000Z',
}

function renderCallRoom(location: { protocol: string; hostname: string }): string {
  const html = renderToStaticMarkup(
    createElement(CallRoom, {
      channelId: 'channel-general',
      channelName: 'general',
      channelKind: 'public',
      me,
      sendRealtime: () => undefined,
      minimized: false,
      onMinimize: () => undefined,
      onRestore: () => undefined,
      onClose: () => undefined,
      location,
    }),
  )
  return html.replace(/\s+/g, ' ')
}

describe('CallRoom: aviso de conexión no segura', () => {
  it('muestra el aviso en la sala cuando la página es HTTP fuera de localhost', () => {
    const html = renderCallRoom({ protocol: 'http:', hostname: 'nexo.example.com' })
    expect(html).toContain('call-insecure-warning')
    expect(html).toContain('role="alert"')
    expect(html).toContain(
      'La conexión no es segura (HTTP fuera de localhost): la cámara y el micrófono pueden no estar disponibles.',
    )
    expect(html).toContain(
      'Abre Nexo por HTTPS con Tailscale Serve, Cloudflare Tunnel o un proxy con TLS.',
    )
  })

  it('no muestra el aviso con HTTPS ni con HTTP en localhost o loopback', () => {
    for (const origin of [
      { protocol: 'https:', hostname: 'nexo.example.com' },
      { protocol: 'https:', hostname: 'nexo.tudominio.com' },
      { protocol: 'http:', hostname: 'localhost' },
      { protocol: 'http:', hostname: '127.0.0.1' },
      { protocol: 'http:', hostname: '[::1]' },
    ]) {
      const html = renderCallRoom(origin)
      expect(html, `${origin.protocol}//${origin.hostname}`).not.toContain('call-insecure-warning')
      expect(html, `${origin.protocol}//${origin.hostname}`).not.toContain(
        'La conexión no es segura',
      )
    }
  })
})
