export interface DesktopBridgeHandlers {
  onOpenPalette: () => void
  onOpenActivity: () => void
  onOpenSaved: () => void
  onOpenSearch: () => void
  onOpenShortcuts: () => void
  onToggleTheme: () => void
  onToggleDensity: () => void
}

const BRIDGE_EVENTS: Array<[event: string, key: keyof DesktopBridgeHandlers]> = [
  ['nexo://open-palette', 'onOpenPalette'],
  ['nexo://open-activity', 'onOpenActivity'],
  ['nexo://open-saved', 'onOpenSaved'],
  ['nexo://open-search', 'onOpenSearch'],
  ['nexo://open-shortcuts', 'onOpenShortcuts'],
  ['nexo://toggle-theme', 'onToggleTheme'],
  ['nexo://toggle-density', 'onToggleDensity'],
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
