import { useSyncExternalStore } from 'react'

export interface StatusLike {
  statusEmoji?: string
  statusText?: string
  statusExpiresAt?: string | null
}

export interface ActiveStatus {
  active: boolean
  emoji: string
  text: string
  label: string
  expiresAt: string | null
}

const EMPTY_STATUS: ActiveStatus = {
  active: false,
  emoji: '',
  text: '',
  label: '',
  expiresAt: null,
}

export function isStatusActive(expiresAt: string | null | undefined, now = Date.now()): boolean {
  if (!expiresAt) return true
  const time = new Date(expiresAt).getTime()
  return Number.isFinite(time) && time > now
}

export function activeStatus(user: StatusLike, now = Date.now()): ActiveStatus {
  const emoji = user.statusEmoji ?? ''
  const text = user.statusText ?? ''
  if (!emoji && !text) return EMPTY_STATUS
  if (user.statusExpiresAt && !isStatusActive(user.statusExpiresAt, now)) return EMPTY_STATUS
  return {
    active: true,
    emoji,
    text,
    label: [emoji, text].filter(Boolean).join(' '),
    expiresAt: user.statusExpiresAt ?? null,
  }
}

export function formatStatusExpiry(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('es-ES', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

let currentNow = Date.now()
let timer: ReturnType<typeof setInterval> | null = null
const listeners = new Set<() => void>()

function emitNow(): void {
  currentNow = Date.now()
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  const first = listeners.size === 0
  listeners.add(listener)
  if (first) {
    currentNow = Date.now()
    queueMicrotask(emitNow)
  }
  if (timer === null) timer = setInterval(emitNow, 30_000)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
}

const getSnapshot = () => currentNow

/** Reloj compartido para ocultar estados caducados sin crear un temporizador por componente. */
export function useStatusNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
