import { DEFAULT_APPEARANCE } from '@nexo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import AppearanceModal from '../components/AppearanceModal'
import {
  APPEARANCE_STORAGE_KEY,
  type AppearanceStorage,
  applyAppearance,
  isAccentPreference,
  isChatFontSize,
  isDensityPreference,
  isThemePreference,
  normalizeAppearance,
  readCachedAppearance,
  resolveTheme,
  toggleDensityPreference,
  toggleThemePreference,
  writeCachedAppearance,
} from './appearance'

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  const storage: AppearanceStorage & { data: Map<string, string> } = {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
  return storage
}

describe('apariencia: validación y normalización', () => {
  it('reconoce solo los valores del catálogo', () => {
    expect(isThemePreference('system')).toBe(true)
    expect(isThemePreference('nexo')).toBe(true)
    expect(isThemePreference('neon')).toBe(false)
    expect(isAccentPreference('forest')).toBe(true)
    expect(isAccentPreference('blue')).toBe(false)
    expect(isDensityPreference('compact')).toBe(true)
    expect(isDensityPreference('tiny')).toBe(false)
    expect(isChatFontSize('large')).toBe(true)
    expect(isChatFontSize('giant')).toBe(false)
  })

  it('normaliza objetos incompletos o inválidos con el respaldo indicado', () => {
    expect(normalizeAppearance(null)).toEqual(DEFAULT_APPEARANCE)
    expect(normalizeAppearance({ theme: 'dark', accent: 'nope', density: 'compact' })).toEqual({
      theme: 'dark',
      accent: 'coral',
      density: 'compact',
      chatFontSize: 'medium',
    })
    expect(normalizeAppearance({ theme: 'x' }, { ...DEFAULT_APPEARANCE, theme: 'light' })).toEqual({
      ...DEFAULT_APPEARANCE,
      theme: 'light',
    })
  })

  it('resuelve el tema del sistema y respeta los temas explícitos', () => {
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('system', true)).toBe('dark')
    for (const theme of ['light', 'dark', 'contrast', 'nexo'] as const) {
      expect(resolveTheme(theme, false)).toBe(theme)
      expect(resolveTheme(theme, true)).toBe(theme)
    }
  })
})

describe('apariencia: persistencia local', () => {
  it('sin caché usa los valores por defecto', () => {
    expect(readCachedAppearance(memoryStorage())).toEqual(DEFAULT_APPEARANCE)
  })

  it('lee claves antiguas de tema y densidad como respaldo', () => {
    const storage = memoryStorage({ 'nexo.theme': 'dark', 'nexo.density': 'compact' })
    expect(readCachedAppearance(storage)).toEqual({
      theme: 'dark',
      accent: 'coral',
      density: 'compact',
      chatFontSize: 'medium',
    })
  })

  it('guarda la apariencia completa, la recupera y limpia las claves antiguas', () => {
    const storage = memoryStorage({ 'nexo.theme': 'light', 'nexo.density': 'compact' })
    const appearance = {
      theme: 'nexo' as const,
      accent: 'violet' as const,
      density: 'compact' as const,
      chatFontSize: 'large' as const,
    }
    writeCachedAppearance(appearance, storage)
    expect(JSON.parse(storage.data.get(APPEARANCE_STORAGE_KEY) ?? '{}')).toEqual(appearance)
    expect(storage.data.has('nexo.theme')).toBe(false)
    expect(storage.data.has('nexo.density')).toBe(false)
    expect(readCachedAppearance(storage)).toEqual(appearance)
  })

  it('tolera JSON roto y almacenamiento sin permisos', () => {
    const broken = memoryStorage({ [APPEARANCE_STORAGE_KEY]: '{no-json' })
    expect(readCachedAppearance(broken)).toEqual(DEFAULT_APPEARANCE)
    const blocked: AppearanceStorage = {
      getItem: () => {
        throw new Error('bloqueado')
      },
      setItem: () => {
        throw new Error('bloqueado')
      },
    }
    expect(readCachedAppearance(blocked)).toEqual(DEFAULT_APPEARANCE)
    expect(() =>
      writeCachedAppearance({ ...DEFAULT_APPEARANCE, theme: 'contrast' }, blocked),
    ).not.toThrow()
  })
})

describe('apariencia: aplicación al documento y toggles', () => {
  it('aplica tema resuelto, acento, densidad, letra y color de barra del navegador', () => {
    const root = { dataset: {} as Record<string, string | undefined> }
    const meta = {
      attrs: {} as Record<string, string>,
      setAttribute(name: string, value: string) {
        this.attrs[name] = value
      },
    }
    const doc = {
      querySelector: (selector: string) => (selector === 'meta[name="theme-color"]' ? meta : null),
    }
    const applied = applyAppearance(
      root,
      { theme: 'system', accent: 'forest', density: 'compact', chatFontSize: 'large' },
      true,
      doc,
    )
    expect(applied).toBe('dark')
    expect(root.dataset).toEqual({
      theme: 'dark',
      accent: 'forest',
      density: 'compact',
      chatFont: 'large',
    })
    expect(meta.attrs.content).toBe('#0b1817')

    applyAppearance(
      root,
      { theme: 'contrast', accent: 'gold', density: 'comfortable', chatFontSize: 'small' },
      false,
      doc,
    )
    expect(root.dataset.theme).toBe('contrast')
    expect(meta.attrs.content).toBe('#000000')
  })

  it('alterna tema claro/oscuro y densidad sin perder el resto de preferencias', () => {
    const base = {
      ...DEFAULT_APPEARANCE,
      accent: 'violet' as const,
      chatFontSize: 'small' as const,
    }
    expect(toggleThemePreference({ ...base, theme: 'light' }, false).theme).toBe('dark')
    expect(toggleThemePreference({ ...base, theme: 'nexo' }, false).theme).toBe('light')
    expect(toggleThemePreference({ ...base, theme: 'system' }, true).theme).toBe('light')
    expect(toggleDensityPreference({ ...base, density: 'comfortable' })).toEqual({
      ...base,
      density: 'compact',
    })
    expect(toggleDensityPreference({ ...base, density: 'compact' }).density).toBe('comfortable')
  })
})

describe('selector de apariencia', () => {
  const html = renderToStaticMarkup(
    createElement(AppearanceModal, {
      appearance: {
        theme: 'nexo',
        accent: 'gold',
        density: 'compact',
        chatFontSize: 'large',
      },
      resolvedTheme: 'nexo',
      onChange: () => undefined,
      onClose: () => undefined,
    }),
  ).replace(/\s+/g, ' ')

  it('muestra temas, acentos, densidad y tamaño de letra con la selección actual', () => {
    expect(html).toContain('Vista previa en vivo')
    for (const theme of ['system', 'light', 'dark', 'contrast', 'nexo']) {
      expect(html).toContain(`name="appearance-theme"`)
      expect(html).toContain(`value="${theme}"`)
    }
    for (const accent of ['coral', 'forest', 'gold', 'violet']) {
      expect(html).toContain(`name="appearance-accent"`)
    }
    for (const density of ['comfortable', 'compact']) {
      expect(html).toContain(`name="appearance-density"`)
    }
    for (const font of ['small', 'medium', 'large']) {
      expect(html).toContain(`name="appearance-font"`)
    }
    expect(html).toMatch(/name="appearance-theme"[^>]*checked=""[^>]*value="nexo"/)
    expect(html).toMatch(/name="appearance-accent"[^>]*checked=""[^>]*value="gold"/)
    expect(html).toMatch(/name="appearance-density"[^>]*checked=""[^>]*value="compact"/)
    expect(html).toMatch(/name="appearance-font"[^>]*checked=""[^>]*value="large"/)
    expect(html).toContain('Nexo')
    expect(html).toContain('Seguir al sistema')
  })

  it('indica el tema resuelto cuando se sigue al sistema', () => {
    const systemHtml = renderToStaticMarkup(
      createElement(AppearanceModal, {
        appearance: { ...DEFAULT_APPEARANCE, theme: 'system' },
        resolvedTheme: 'dark',
        onChange: () => undefined,
        onClose: () => undefined,
      }),
    ).replace(/\s+/g, ' ')
    expect(systemHtml).toMatch(/name="appearance-theme"[^>]*checked=""[^>]*value="system"/)
    expect(systemHtml).toContain('Ahora mismo se usa')
    expect(systemHtml).toContain('Noche')
  })
})
