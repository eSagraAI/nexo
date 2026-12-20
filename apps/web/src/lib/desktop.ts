import type { DesktopUpdateInfo, DesktopUpdateProgress } from './updates'

export interface DesktopBridgeHandlers {
  onOpenPalette: () => void
  onOpenActivity: () => void
  onOpenSaved: () => void
  onOpenSearch: () => void
  onOpenShortcuts: () => void
  onToggleTheme: () => void
  onToggleDensity: () => void
  onCheckUpdates: () => void
}

const BRIDGE_EVENTS: Array<[event: string, key: keyof DesktopBridgeHandlers]> = [
  ['nexo://open-palette', 'onOpenPalette'],
  ['nexo://open-activity', 'onOpenActivity'],
  ['nexo://open-saved', 'onOpenSaved'],
  ['nexo://open-search', 'onOpenSearch'],
  ['nexo://open-shortcuts', 'onOpenShortcuts'],
  ['nexo://toggle-theme', 'onToggleTheme'],
  ['nexo://toggle-density', 'onToggleDensity'],
  ['nexo://check-updates', 'onCheckUpdates'],
]

/** Indica si la web se está ejecutando dentro de la app de escritorio Tauri. */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/**
 * Conecta los eventos del menú nativo con acciones de la interfaz.
 * En el navegador no hace nada.
 */
export async function initDesktopBridge(handlers: DesktopBridgeHandlers): Promise<() => void> {
  if (!isTauri()) return () => undefined
  try {
    const { listen } = await import('@tauri-apps/api/event')
    const unlisteners = await Promise.all(
      BRIDGE_EVENTS.map(([event, key]) =>
        listen(event, () => {
          handlers[key]()
        }),
      ),
    )
    return () => {
      for (const unlisten of unlisteners) unlisten()
    }
  } catch {
    return () => undefined
  }
}

export function notificationsSupported(): boolean {
  return isTauri() || (typeof window !== 'undefined' && 'Notification' in window)
}

/** Pide permiso para mostrar avisos del sistema (nativos en Tauri, del navegador si no). */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (isTauri()) {
    try {
      const plugin = await import('@tauri-apps/plugin-notification')
      if (await plugin.isPermissionGranted()) return true
      return (await plugin.requestPermission()) === 'granted'
    } catch {
      return false
    }
  }
  if (typeof Notification === 'undefined') return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  try {
    return (await Notification.requestPermission()) === 'granted'
  } catch {
    return false
  }
}

interface PendingDesktopAction {
  onClick?: () => void
  onMarkRead?: () => void
}

const pendingDesktopClicks = new Map<string, PendingDesktopAction>()
let desktopActionBridge: Promise<void> | null = null
export const DESKTOP_NOTIFICATION_ACTION_TYPE = 'nexo-notification'
export const DESKTOP_MARK_READ_ACTION = 'mark-read'

function ensureDesktopActionBridge(): Promise<void> {
  if (!isTauri()) return Promise.resolve()
  if (!desktopActionBridge) {
    desktopActionBridge = (async () => {
      const plugin = await import('@tauri-apps/plugin-notification')
      try {
        await plugin.registerActionTypes([
          {
            id: DESKTOP_NOTIFICATION_ACTION_TYPE,
            actions: [{ id: DESKTOP_MARK_READ_ACTION, title: 'Marcar como leída' }],
          },
        ])
      } catch {
        // La plataforma puede no admitir botones en avisos; el clic sigue funcionando.
      }
      await plugin.onAction((event) => {
        const key = event.notification?.extra?.nexoNotificationId
        if (typeof key !== 'string') return
        const handler = pendingDesktopClicks.get(key)
        if (!handler) return
        if (event.actionId === DESKTOP_MARK_READ_ACTION) {
          pendingDesktopClicks.delete(key)
          handler.onMarkRead?.()
          return
        }
        pendingDesktopClicks.delete(key)
        handler.onClick?.()
      })
    })().catch(() => {
      desktopActionBridge = null
    })
  }
  return desktopActionBridge
}

/** Muestra un aviso del sistema. Si no hay permiso o falla, no interrumpe la app. */
export async function showDesktopNotification(input: {
  title: string
  body: string
  tag?: string
  actionTypeId?: string
  onClick?: () => void
  onMarkRead?: () => void
}): Promise<void> {
  if (isTauri()) {
    try {
      const plugin = await import('@tauri-apps/plugin-notification')
      if (!(await plugin.isPermissionGranted())) return
      await ensureDesktopActionBridge()
      const key = `${input.tag ?? 'nexo'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      if (input.onClick || input.onMarkRead) {
        pendingDesktopClicks.set(key, {
          onClick: input.onClick,
          onMarkRead: input.onMarkRead,
        })
        window.setTimeout(() => pendingDesktopClicks.delete(key), 10 * 60_000)
      }
      plugin.sendNotification({
        title: input.title,
        body: input.body,
        extra: { nexoNotificationId: key },
        ...(input.actionTypeId ? { actionTypeId: input.actionTypeId } : {}),
        autoCancel: true,
      })
      return
    } catch {
      // Seguimos con la API del navegador como alternativa.
    }
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try {
    const notification = new Notification(input.title, { body: input.body, tag: input.tag })
    notification.onclick = () => {
      window.focus()
      input.onClick?.()
      notification.close()
    }
  } catch {
    // Algunos navegadores solo permiten notificaciones desde un service worker.
  }
}

const BADGE_SIZE = 32
const BADGE_GLYPHS: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
}

/** Genera el icono de superposición (32×32 RGBA) con el contador para la barra de tareas. */
export function overlayBadgePixels(count: number): Uint8Array {
  const pixels = new Uint8Array(BADGE_SIZE * BADGE_SIZE * 4)
  const clean = Math.max(0, Math.trunc(count))
  if (clean === 0) return pixels
  const center = BADGE_SIZE / 2 - 0.5
  const radius = BADGE_SIZE / 2 - 0.5
  for (let y = 0; y < BADGE_SIZE; y += 1) {
    for (let x = 0; x < BADGE_SIZE; x += 1) {
      const dx = x - center
      const dy = y - center
      if (dx * dx + dy * dy > radius * radius) continue
      const offset = (y * BADGE_SIZE + x) * 4
      pixels[offset] = 217
      pixels[offset + 1] = 48
      pixels[offset + 2] = 37
      pixels[offset + 3] = 255
    }
  }
  const text = clean > 99 ? '9+' : String(clean)
  const scale = 2
  const glyphWidth = 5
  const glyphHeight = 7
  const gap = 1
  const width = (text.length * (glyphWidth + gap) - gap) * scale
  const originX = Math.round((BADGE_SIZE - width) / 2)
  const originY = Math.round((BADGE_SIZE - glyphHeight * scale) / 2)
  for (let index = 0; index < text.length; index += 1) {
    const glyph = BADGE_GLYPHS[text[index] ?? '']
    if (!glyph) continue
    const glyphX = originX + index * (glyphWidth + gap) * scale
    for (let row = 0; row < glyphHeight; row += 1) {
      const line = glyph[row] ?? ''
      for (let column = 0; column < glyphWidth; column += 1) {
        if (line[column] !== '1') continue
        for (let sy = 0; sy < scale; sy += 1) {
          for (let sx = 0; sx < scale; sx += 1) {
            const x = glyphX + column * scale + sx
            const y = originY + row * scale + sy
            if (x < 0 || y < 0 || x >= BADGE_SIZE || y >= BADGE_SIZE) continue
            const offset = (y * BADGE_SIZE + x) * 4
            pixels[offset] = 255
            pixels[offset + 1] = 255
            pixels[offset + 2] = 255
            pixels[offset + 3] = 255
          }
        }
      }
    }
  }
  return pixels
}

/** Actualiza el badge del icono de la app (PWA/navegador y escritorio Tauri). */
export async function updateAppBadge(count: number): Promise<void> {
  const clean = Math.max(0, Math.trunc(count))
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & {
      setAppBadge?: (value?: number) => Promise<void>
      clearAppBadge?: () => Promise<void>
    }
    try {
      if (clean > 0 && typeof nav.setAppBadge === 'function') {
        await nav.setAppBadge(clean)
      } else if (typeof nav.clearAppBadge === 'function') {
        await nav.clearAppBadge()
      }
    } catch {
      // La API de badge del navegador no está disponible en este contexto.
    }
  }
  if (!isTauri()) return
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    const appWindow = getCurrentWindow()
    const onWindows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent ?? '')
    if (onWindows) {
      if (clean > 0) {
        const { Image } = await import('@tauri-apps/api/image')
        const icon = await Image.new(overlayBadgePixels(clean), BADGE_SIZE, BADGE_SIZE)
        await appWindow.setOverlayIcon(icon)
      } else {
        await appWindow.setOverlayIcon(undefined)
      }
    } else {
      await appWindow.setBadgeCount(clean > 0 ? Math.min(clean, 9999) : undefined)
    }
  } catch {
    // El sistema puede no admitir badge en el icono; el título conserva el contador.
  }
}

export interface DesktopInfo {
  version: string
  serverUrl: string
  dataDir: string
  managedServer: boolean
}

export interface DesktopLinkHandlers {
  onError?: (message: string) => void
  onSaved?: (name: string) => void
}

type DesktopInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>

async function desktopInvoke(): Promise<DesktopInvoke | null> {
  if (!isTauri()) return null
  try {
    return (await import('@tauri-apps/api/core')).invoke
  } catch {
    return null
  }
}

/** Devuelve la información del proceso de escritorio (versión, servidor y carpeta de datos). */
export async function getDesktopInfo(): Promise<DesktopInfo | null> {
  const invoke = await desktopInvoke()
  if (!invoke) return null
  try {
    return (await invoke('desktop_info')) as DesktopInfo
  } catch {
    return null
  }
}

/** Comprueba en GitHub Releases si hay una versión nueva (solo app de escritorio). */
export async function checkDesktopUpdate(): Promise<DesktopUpdateInfo | null> {
  const invoke = await desktopInvoke()
  if (!invoke) return null
  return (await invoke('desktop_update_check')) as DesktopUpdateInfo | null
}

/** Descarga, verifica la firma e instala la actualización pendiente. */
export async function installDesktopUpdate(): Promise<void> {
  const invoke = await desktopInvoke()
  if (!invoke)
    throw new Error(
      'Las actualizaciones automáticas solo están disponibles en la app de escritorio.',
    )
  await invoke('desktop_update_install')
}

/** Escucha el progreso de descarga e instalación de la actualización. */
export async function onDesktopUpdateProgress(
  handler: (progress: DesktopUpdateProgress) => void,
): Promise<() => void> {
  if (!isTauri()) return () => undefined
  try {
    const { listen } = await import('@tauri-apps/api/event')
    const unlisten = await listen<DesktopUpdateProgress>('nexo://update-progress', (event) => {
      handler(event.payload)
    })
    return () => unlisten()
  } catch {
    return () => undefined
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x4000
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step))
  }
  return btoa(binary)
}

function filenameFromDisposition(value: string | null) {
  const match = value?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)
  const raw = match?.[1]
  if (!raw) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

async function downloadInDesktop(
  invoke: DesktopInvoke,
  href: string,
  suggested?: string,
): Promise<string | null> {
  const response = await fetch(href, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`No se pudo descargar (${response.status}).`)
  const name =
    filenameFromDisposition(response.headers.get('content-disposition')) ??
    suggested ??
    'nexo-descarga'
  const path = (await invoke('pick_save_path', { defaultName: name })) as string | null
  if (!path) {
    await response.body?.cancel()
    return null
  }
  const write = (chunk: string, append: boolean) =>
    invoke('write_download_chunk', { path, chunk, append })
  const reader = response.body?.getReader()
  let appended = false
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.length) continue
      await write(bytesToBase64(value), appended)
      appended = true
    }
  } else {
    await write(bytesToBase64(new Uint8Array(await response.arrayBuffer())), false)
    appended = true
  }
  if (!appended) await write('', false)
  return name
}

/**
 * En la app de escritorio, abre los enlaces externos en el navegador y guarda
 * las descargas (ZIP de exportación, adjuntos) con el diálogo nativo.
 */
export async function installDesktopLinks(handlers: DesktopLinkHandlers = {}): Promise<() => void> {
  const invoke = await desktopInvoke()
  if (!invoke) return () => undefined
  const openExternal = (url: string) =>
    void invoke('open_external', { url }).catch(() =>
      handlers.onError?.('No se pudo abrir el enlace.'),
    )
  const onClick = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }
    const anchor =
      event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
    if (!anchor) return
    const raw = anchor.getAttribute('href') ?? ''
    if (!raw || raw.startsWith('#')) return
    if (raw.startsWith('mailto:')) {
      event.preventDefault()
      openExternal(raw)
      return
    }
    let url: URL
    try {
      url = new URL(raw, location.href)
    } catch {
      return
    }
    if (url.origin !== location.origin) {
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return
      event.preventDefault()
      openExternal(url.href)
      return
    }
    if (
      anchor.hasAttribute('download') ||
      (anchor.target === '_blank' && url.pathname.startsWith('/api/'))
    ) {
      event.preventDefault()
      void downloadInDesktop(invoke, url.href, anchor.getAttribute('download') || undefined)
        .then((name) => name && handlers.onSaved?.(name))
        .catch((caught) =>
          handlers.onError?.(caught instanceof Error ? caught.message : 'No se pudo guardar.'),
        )
      return
    }
    if (anchor.target === '_blank') {
      event.preventDefault()
      location.assign(url.href)
    }
  }
  document.addEventListener('click', onClick, true)
  return () => document.removeEventListener('click', onClick, true)
}
