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

const pendingDesktopClicks = new Map<string, () => void>()
let desktopActionBridge: Promise<void> | null = null

function ensureDesktopActionBridge(): Promise<void> {
  if (!isTauri()) return Promise.resolve()
  if (!desktopActionBridge) {
    desktopActionBridge = (async () => {
      const plugin = await import('@tauri-apps/plugin-notification')
      await plugin.onAction((event) => {
        const key = event.notification?.extra?.nexoNotificationId
        if (typeof key !== 'string') return
        const handler = pendingDesktopClicks.get(key)
        if (!handler) return
        pendingDesktopClicks.delete(key)
        handler()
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
  onClick?: () => void
}): Promise<void> {
  if (isTauri()) {
    try {
      const plugin = await import('@tauri-apps/plugin-notification')
      if (!(await plugin.isPermissionGranted())) return
      await ensureDesktopActionBridge()
      const key = `${input.tag ?? 'nexo'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      if (input.onClick) {
        pendingDesktopClicks.set(key, input.onClick)
        window.setTimeout(() => pendingDesktopClicks.delete(key), 10 * 60_000)
      }
      plugin.sendNotification({
        title: input.title,
        body: input.body,
        extra: { nexoNotificationId: key },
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
