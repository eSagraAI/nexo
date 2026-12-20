export interface DesktopUpdateInfo {
  currentVersion: string
  version: string
  notes: string | null
  date: string | null
  size: number | null
  releaseUrl: string
}

export interface DesktopUpdateProgress {
  phase: 'downloading' | 'installing'
  downloaded: number
  total: number | null
}

export type UpdatePhase =
  'checking' | 'available' | 'downloading' | 'installing' | 'up-to-date' | 'error'

export interface UpdateUiState {
  phase: UpdatePhase
  manual: boolean
  info: DesktopUpdateInfo | null
  downloaded: number
  total: number | null
  error: string | null
}

export type UpdateAction =
  | { type: 'check'; manual: boolean }
  | { type: 'available'; info: DesktopUpdateInfo }
  | { type: 'up-to-date' }
  | { type: 'install' }
  | {
      type: 'progress'
      phase: 'downloading' | 'installing'
      downloaded: number
      total: number | null
    }
  | { type: 'error'; message: string }

export interface UpdateStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

export const DISMISSED_UPDATE_KEY = 'nexo.update.dismissed'
export const RELEASES_BASE_URL = 'https://github.com/eSagraAI/nexo/releases'

export function initialUpdateState(
  manual: boolean,
  info: DesktopUpdateInfo | null = null,
): UpdateUiState {
  if (info) {
    return {
      phase: 'available',
      manual,
      info,
      downloaded: 0,
      total: info.size,
      error: null,
    }
  }
  return { phase: 'checking', manual, info: null, downloaded: 0, total: null, error: null }
}

export function updateReducer(state: UpdateUiState, action: UpdateAction): UpdateUiState {
  switch (action.type) {
    case 'check':
      return {
        phase: 'checking',
        manual: action.manual,
        info: null,
        downloaded: 0,
        total: null,
        error: null,
      }
    case 'available':
      return {
        phase: 'available',
        manual: state.manual,
        info: action.info,
        downloaded: 0,
        total: action.info.size,
        error: null,
      }
    case 'up-to-date':
      return {
        phase: 'up-to-date',
        manual: state.manual,
        info: null,
        downloaded: 0,
        total: null,
        error: null,
      }
    case 'install':
      return {
        ...state,
        phase: 'downloading',
        downloaded: 0,
        total: state.info?.size ?? state.total,
        error: null,
      }
    case 'progress':
      return {
        ...state,
        phase: action.phase === 'installing' ? 'installing' : 'downloading',
        downloaded: action.downloaded,
        total: action.total ?? state.total,
        error: null,
      }
    case 'error':
      return { ...state, phase: 'error', error: action.message }
  }
}

export function updateProgressPercent(downloaded: number, total: number | null): number | null {
  if (!total || total <= 0 || !Number.isFinite(total)) return null
  const percent = Math.round((downloaded / total) * 100)
  return Math.min(100, Math.max(0, percent))
}

export function formatUpdateSize(bytes?: number | null): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return null
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function formatReleaseDate(date?: string | null): string | null {
  if (!date) return null
  const parsed = new Date(date)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })
}

/** Convierte las notas Markdown de la release en líneas legibles sin HTML. */
export function formatReleaseNotes(notes?: string | null): string[] {
  if (!notes) return []
  return notes
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, '')
        .replace(/^[-*+]\s+/, '• ')
        .replace(/^\d+\.\s+/, (match) => match)
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/__(.+?)__/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)'),
    )
    .filter(Boolean)
    .filter((line, index, list) => list.indexOf(line) === index)
    .slice(0, 12)
}

export function releasePageUrl(version?: string | null): string {
  const clean = version?.trim().replace(/^v/i, '')
  return clean ? `${RELEASES_BASE_URL}/tag/v${clean}` : `${RELEASES_BASE_URL}/latest`
}

export function readDismissedUpdateVersion(
  storage: UpdateStorage | null = typeof localStorage === 'undefined' ? null : localStorage,
): string | null {
  if (!storage) return null
  try {
    return storage.getItem(DISMISSED_UPDATE_KEY)?.trim() || null
  } catch {
    return null
  }
}

export function dismissUpdateVersion(
  version: string,
  storage: UpdateStorage | null = typeof localStorage === 'undefined' ? null : localStorage,
): void {
  if (!storage) return
  try {
    storage.setItem(DISMISSED_UPDATE_KEY, version.trim().replace(/^v/i, ''))
  } catch {
    // Sin almacenamiento local: el aviso se repetirá en la próxima comprobación.
  }
}

export function shouldPromptUpdate(
  info: Pick<DesktopUpdateInfo, 'version'>,
  dismissedVersion: string | null,
  manual: boolean,
): boolean {
  if (manual) return true
  return dismissedVersion !== info.version.trim().replace(/^v/i, '')
}

export function readUpdateError(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error.trim()
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  return fallback
}
