import {
  type AccentPreference,
  type AppearancePreferences,
  type ChatFontSize,
  DEFAULT_APPEARANCE,
  type DensityPreference,
  type ResolvedTheme,
  type ThemePreference,
} from '@nexo/shared'

export const APPEARANCE_STORAGE_KEY = 'nexo.appearance'

export const THEME_OPTIONS: Array<{
  value: ThemePreference
  label: string
  description: string
}> = [
  {
    value: 'system',
    label: 'Seguir al sistema',
    description: 'Alterna entre Papel y Noche según el ajuste del sistema.',
  },
  {
    value: 'light',
    label: 'Papel',
    description: 'Claro cálido, con tinta verde y acentos de siempre.',
  },
  {
    value: 'dark',
    label: 'Noche',
    description: 'Oscuro verde profundo, con superficies y contraste propios.',
  },
  {
    value: 'contrast',
    label: 'Alto contraste',
    description: 'Negro y blanco con bordes, foco y texto muy visibles.',
  },
  {
    value: 'nexo',
    label: 'Nexo',
    description: 'Cobalto profundo con papel cálido y acentos propios.',
  },
]

export const ACCENT_OPTIONS: Array<{
  value: AccentPreference
  label: string
  color: string
}> = [
  { value: 'coral', label: 'Coral', color: '#c2502c' },
  { value: 'forest', label: 'Verde bosque', color: '#1f6b52' },
  { value: 'gold', label: 'Oro', color: '#8a5a0a' },
  { value: 'violet', label: 'Violeta', color: '#5b4bb5' },
]

export const DENSITY_OPTIONS: Array<{
  value: DensityPreference
  label: string
  description: string
}> = [
  { value: 'comfortable', label: 'Cómoda', description: 'Más aire entre mensajes y filas.' },
  { value: 'compact', label: 'Compacta', description: 'Más mensajes visibles de una vez.' },
]

export const CHAT_FONT_OPTIONS: Array<{
  value: ChatFontSize
  label: string
  sample: string
}> = [
  { value: 'small', label: 'Pequeña', sample: 'Aa' },
  { value: 'medium', label: 'Media', sample: 'Aa' },
  { value: 'large', label: 'Grande', sample: 'Aa' },
]

export const RESOLVED_THEME_LABELS: Record<ResolvedTheme, string> = {
  light: 'Papel',
  dark: 'Noche',
  contrast: 'Alto contraste',
  nexo: 'Nexo',
}

const THEME_VALUES: ThemePreference[] = ['system', 'light', 'dark', 'contrast', 'nexo']
const ACCENT_VALUES: AccentPreference[] = ['coral', 'forest', 'gold', 'violet']
const DENSITY_VALUES: DensityPreference[] = ['comfortable', 'compact']
const FONT_VALUES: ChatFontSize[] = ['small', 'medium', 'large']

const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#0e2723',
  dark: '#0b1817',
  contrast: '#000000',
  nexo: '#0c1428',
}

export interface AppearanceRoot {
  dataset: Record<string, string | undefined>
}

export interface AppearanceDocument {
  querySelector(selector: string): { setAttribute(name: string, value: string): void } | null
}

export interface AppearanceStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && THEME_VALUES.includes(value as ThemePreference)
}

export function isAccentPreference(value: unknown): value is AccentPreference {
  return typeof value === 'string' && ACCENT_VALUES.includes(value as AccentPreference)
}

export function isDensityPreference(value: unknown): value is DensityPreference {
  return typeof value === 'string' && DENSITY_VALUES.includes(value as DensityPreference)
}

export function isChatFontSize(value: unknown): value is ChatFontSize {
  return typeof value === 'string' && FONT_VALUES.includes(value as ChatFontSize)
}

export function normalizeAppearance(
  value: unknown,
  fallback: AppearancePreferences = DEFAULT_APPEARANCE,
): AppearancePreferences {
  const source = isRecord(value) ? value : {}
  return {
    theme: isThemePreference(source.theme) ? source.theme : fallback.theme,
    accent: isAccentPreference(source.accent) ? source.accent : fallback.accent,
    density: isDensityPreference(source.density) ? source.density : fallback.density,
    chatFontSize: isChatFontSize(source.chatFontSize) ? source.chatFontSize : fallback.chatFontSize,
  }
}

function defaultStorage(): AppearanceStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readCachedAppearance(
  storage: AppearanceStorage | null = defaultStorage(),
): AppearancePreferences {
  if (!storage) return { ...DEFAULT_APPEARANCE }
  let legacyTheme: ThemePreference = 'system'
  let legacyDensity: DensityPreference = 'comfortable'
  try {
    const savedTheme = storage.getItem('nexo.theme')
    if (savedTheme === 'light' || savedTheme === 'dark') legacyTheme = savedTheme
    if (storage.getItem('nexo.density') === 'compact') legacyDensity = 'compact'
  } catch {
    // Sin acceso al almacenamiento local.
  }
  const fallback: AppearancePreferences = {
    ...DEFAULT_APPEARANCE,
    theme: legacyTheme,
    density: legacyDensity,
  }
  try {
    const raw = storage.getItem(APPEARANCE_STORAGE_KEY)
    if (!raw) return fallback
    return normalizeAppearance(JSON.parse(raw), fallback)
  } catch {
    return fallback
  }
}

export function writeCachedAppearance(
  appearance: AppearancePreferences,
  storage: AppearanceStorage | null = defaultStorage(),
): void {
  if (!storage) return
  try {
    storage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance))
    storage.removeItem?.('nexo.theme')
    storage.removeItem?.('nexo.density')
  } catch {
    // Sin acceso al almacenamiento local.
  }
}

export function resolveTheme(theme: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (theme === 'system') return prefersDark ? 'dark' : 'light'
  return theme
}

export function isDarkTheme(theme: ResolvedTheme): boolean {
  return theme !== 'light'
}

export function toggleThemePreference(
  appearance: AppearancePreferences,
  prefersDark: boolean,
): AppearancePreferences {
  const resolved = resolveTheme(appearance.theme, prefersDark)
  return { ...appearance, theme: resolved === 'light' ? 'dark' : 'light' }
}

export function toggleDensityPreference(appearance: AppearancePreferences): AppearancePreferences {
  return {
    ...appearance,
    density: appearance.density === 'compact' ? 'comfortable' : 'compact',
  }
}

export function applyAppearance(
  root: AppearanceRoot,
  appearance: AppearancePreferences,
  prefersDark: boolean,
  doc: AppearanceDocument | null = null,
): ResolvedTheme {
  const resolved = resolveTheme(appearance.theme, prefersDark)
  root.dataset.theme = resolved
  root.dataset.accent = appearance.accent
  root.dataset.density = appearance.density
  root.dataset.chatFont = appearance.chatFontSize
  doc?.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[resolved])
  return resolved
}
