import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import AppearanceModal from '../components/AppearanceModal'
import UpdateModal from '../components/UpdateModal'
import {
  type DesktopUpdateInfo,
  DISMISSED_UPDATE_KEY,
  dismissUpdateVersion,
  formatReleaseDate,
  formatReleaseNotes,
  formatUpdateSize,
  initialUpdateState,
  readDismissedUpdateVersion,
  readUpdateError,
  releasePageUrl,
  shouldPromptUpdate,
  type UpdateStorage,
  updateProgressPercent,
  updateReducer,
} from './updates'

const INFO: DesktopUpdateInfo = {
  currentVersion: '0.2.1',
  version: '0.3.0',
  notes:
    '## Novedades\n\n- **Actualizaciones automáticas** con firma.\n- Guarda tus datos en `NexoData`.',
  date: '2026-12-20T12:00:00Z',
  size: 29 * 1024 * 1024,
  releaseUrl: 'https://github.com/eSagraAI/nexo/releases/tag/v0.3.0',
}

function memoryStorage(): UpdateStorage & { values: Map<string, string> } {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
  }
}

describe('utilidades de actualizaciones', () => {
  it('formatea tamaños en MB y KB y ignora valores inválidos', () => {
    expect(formatUpdateSize(null)).toBeNull()
    expect(formatUpdateSize(0)).toBeNull()
    expect(formatUpdateSize(Number.NaN)).toBeNull()
    expect(formatUpdateSize(29 * 1024 * 1024)).toBe('29,0 MB')
    expect(formatUpdateSize(1536 * 1024)).toBe('1,5 MB')
    expect(formatUpdateSize(2048)).toBe('2 KB')
  })

  it('limpia las notas Markdown de la release sin generar HTML', () => {
    const lines = formatReleaseNotes(
      '\r\n# Novedades\r\n\r\n- **Firma** verificada\r\n- Enlace [guía](https://nexo.example/guias)\r\n<script>alert(1)</script>\r\n',
    )
    expect(lines).toEqual([
      'Novedades',
      '• Firma verificada',
      '• Enlace guía (https://nexo.example/guias)',
      '<script>alert(1)</script>',
    ])
    expect(formatReleaseNotes(null)).toEqual([])
    expect(formatReleaseNotes('')).toEqual([])
  })

  it('limita las notas a 12 líneas y descarta líneas vacías', () => {
    const notes = Array.from({ length: 20 }, (_, index) => `- Línea ${index + 1}`).join('\n\n')
    const lines = formatReleaseNotes(notes)
    expect(lines).toHaveLength(12)
    expect(lines[0]).toBe('• Línea 1')
    expect(lines[11]).toBe('• Línea 12')
  })

  it('construye la URL de la release con o sin versión', () => {
    expect(releasePageUrl('0.3.0')).toBe('https://github.com/eSagraAI/nexo/releases/tag/v0.3.0')
    expect(releasePageUrl('v0.3.0')).toBe('https://github.com/eSagraAI/nexo/releases/tag/v0.3.0')
    expect(releasePageUrl()).toBe('https://github.com/eSagraAI/nexo/releases/latest')
  })

  it('formatea la fecha de publicación y tolera fechas ausentes o inválidas', () => {
    const label = formatReleaseDate('2026-12-20T12:00:00Z')
    expect(label).toContain('2026')
    expect(label).toContain('diciembre')
    expect(formatReleaseDate(null)).toBeNull()
    expect(formatReleaseDate('no-es-fecha')).toBeNull()
  })

  it('calcula el porcentaje de progreso con límites y sin total', () => {
    expect(updateProgressPercent(0, null)).toBeNull()
    expect(updateProgressPercent(5, 0)).toBeNull()
    expect(updateProgressPercent(0, 100)).toBe(0)
    expect(updateProgressPercent(50, 100)).toBe(50)
    expect(updateProgressPercent(120, 100)).toBe(100)
    expect(updateProgressPercent(25, 200)).toBe(13)
  })

  it('recuerda la versión pospuesta y solo omite el aviso automático de esa versión', () => {
    const storage = memoryStorage()
    expect(readDismissedUpdateVersion(storage)).toBeNull()
    dismissUpdateVersion('v0.3.0', storage)
    expect(storage.values.get(DISMISSED_UPDATE_KEY)).toBe('0.3.0')
    expect(readDismissedUpdateVersion(storage)).toBe('0.3.0')
    expect(shouldPromptUpdate(INFO, '0.3.0', false)).toBe(false)
    expect(shouldPromptUpdate(INFO, '0.3.0', true)).toBe(true)
    expect(shouldPromptUpdate(INFO, '0.2.9', false)).toBe(true)
    expect(shouldPromptUpdate(INFO, null, false)).toBe(true)
  })

  it('tolera un almacenamiento local roto', () => {
    const broken: UpdateStorage = {
      getItem: () => {
        throw new Error('sin acceso')
      },
      setItem: () => {
        throw new Error('sin acceso')
      },
    }
    expect(readDismissedUpdateVersion(broken)).toBeNull()
    expect(() => dismissUpdateVersion('0.3.0', broken)).not.toThrow()
  })

  it('convierte errores del puente en mensajes legibles', () => {
    expect(readUpdateError('Fallo de red', 'genérico')).toBe('Fallo de red')
    expect(readUpdateError(new Error('Firma no válida'), 'genérico')).toBe('Firma no válida')
    expect(readUpdateError(null, 'genérico')).toBe('genérico')
    expect(readUpdateError('', 'genérico')).toBe('genérico')
  })
})

describe('estados de la actualización', () => {
  it('empieza comprobando o disponible según haya información', () => {
    expect(initialUpdateState(true).phase).toBe('checking')
    expect(initialUpdateState(false, INFO)).toMatchObject({
      phase: 'available',
      info: INFO,
      total: INFO.size,
      downloaded: 0,
    })
  })

  it('recorre comprobación, disponible, descarga, instalación y error', () => {
    let state = initialUpdateState(true)
    state = updateReducer(state, { type: 'check', manual: true })
    expect(state.phase).toBe('checking')
    state = updateReducer(state, { type: 'available', info: INFO })
    expect(state).toMatchObject({ phase: 'available', info: INFO, total: INFO.size })
    state = updateReducer(state, { type: 'install' })
    expect(state).toMatchObject({ phase: 'downloading', downloaded: 0, total: INFO.size })
    state = updateReducer(state, {
      type: 'progress',
      phase: 'downloading',
      downloaded: 1024,
      total: null,
    })
    expect(state).toMatchObject({ phase: 'downloading', downloaded: 1024, total: INFO.size })
    state = updateReducer(state, {
      type: 'progress',
      phase: 'installing',
      downloaded: 1024,
      total: INFO.size,
    })
    expect(state.phase).toBe('installing')
    state = updateReducer(state, { type: 'error', message: 'Sin conexión' })
    expect(state).toMatchObject({ phase: 'error', error: 'Sin conexión', info: INFO })
    state = updateReducer(state, { type: 'check', manual: true })
    expect(state).toMatchObject({ phase: 'checking', error: null, info: null })
  })

  it('pasa a estar al día sin versión pendiente', () => {
    const available = initialUpdateState(true, INFO)
    const upToDate = updateReducer(available, { type: 'up-to-date' })
    expect(upToDate).toMatchObject({
      phase: 'up-to-date',
      info: null,
      downloaded: 0,
      total: null,
      error: null,
      manual: true,
    })
  })
})

describe('diálogo de actualizaciones', () => {
  const html = renderToStaticMarkup(
    createElement(UpdateModal, {
      manual: false,
      initialInfo: INFO,
      currentVersion: '0.2.1',
      onClose: () => undefined,
      onDismiss: () => undefined,
    }),
  ).replace(/\s+/g, ' ')

  it('muestra versión nueva, notas, tamaño y botones sin usar el diálogo del sistema', () => {
    expect(html).toContain('Nueva versión disponible: Nexo 0.3.0')
    expect(html).toContain('Tienes Nexo 0.2.1')
    expect(html).toContain('29,0 MB')
    expect(html).toContain('Actualizaciones automáticas con firma.')
    expect(html).toContain('Guarda tus datos en NexoData.')
    expect(html).toContain('Actualizar ahora')
    expect(html).toContain('Más tarde')
    expect(html).toContain('Ver la release')
    expect(html).toContain('NexoData no se tocan')
  })

  it('indica que busca actualizaciones cuando se abre en manual', () => {
    const checking = renderToStaticMarkup(
      createElement(UpdateModal, {
        manual: true,
        currentVersion: '0.2.1',
        onClose: () => undefined,
        onDismiss: () => undefined,
      }),
    ).replace(/\s+/g, ' ')
    expect(checking).toContain('Buscando actualizaciones')
    expect(checking).toContain('Nexo 0.2.1')
  })

  it('muestra la versión actual en los ajustes y el comando de actualizaciones', () => {
    const appearance = renderToStaticMarkup(
      createElement(AppearanceModal, {
        appearance: {
          theme: 'system' as const,
          accent: 'coral' as const,
          density: 'comfortable' as const,
          chatFontSize: 'medium' as const,
        },
        resolvedTheme: 'light' as const,
        version: '0.2.1',
        desktop: true,
        onCheckUpdates: () => undefined,
        onChange: () => undefined,
        onClose: () => undefined,
      }),
    ).replace(/\s+/g, ' ')
    expect(appearance).toContain('Nexo 0.2.1')
    expect(appearance).toContain('Buscar actualizaciones')
  })
})
