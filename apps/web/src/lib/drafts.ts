import type { DraftSummary } from '@nexo/shared'

/** Espera antes de enviar el borrador al servidor mientras se sigue escribiendo. */
export const DRAFT_DEBOUNCE_MS = 600
export const DRAFT_STORAGE_PREFIX = 'nexo.draft.'

export interface DraftStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function draftStorageKey(draftKey: string): string {
  return `${DRAFT_STORAGE_PREFIX}${draftKey}`
}

export function readLocalDraft(storage: DraftStorage | null | undefined, draftKey: string): string {
  try {
    return storage?.getItem(draftStorageKey(draftKey)) ?? ''
  } catch {
    return ''
  }
}

export function writeLocalDraft(
  storage: DraftStorage | null | undefined,
  draftKey: string,
  content: string,
): void {
  if (!storage) return
  try {
    if (content.trim()) storage.setItem(draftStorageKey(draftKey), content)
    else storage.removeItem(draftStorageKey(draftKey))
  } catch {
    // El almacenamiento local puede estar deshabilitado.
  }
}

export function clearLocalDraft(storage: DraftStorage | null | undefined, draftKey: string): void {
  writeLocalDraft(storage, draftKey, '')
}

/** Extracto de una línea para la lista de conversaciones. */
export function draftPreview(content: string, maxLength = 90): string {
  const clean = content.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLength) return clean
  return `${clean.slice(0, Math.max(1, maxLength - 1))}…`
}

/**
 * Decide qué texto mostrar al abrir el compositor: lo escrito en este
 * dispositivo manda; si no hay nada local, se restaura lo guardado en servidor.
 */
export function resolveInitialDraft(local: string, server: string | null | undefined): string {
  if (local.trim()) return local
  return server && server.trim() ? server : ''
}

export function upsertDraftSummary(list: DraftSummary[], draft: DraftSummary): DraftSummary[] {
  return [
    draft,
    ...list.filter(
      (item) => !(item.channelId === draft.channelId && item.threadId === draft.threadId),
    ),
  ]
}

export function removeDraftSummary(
  list: DraftSummary[],
  channelId: string,
  threadId: string | null,
): DraftSummary[] {
  return list.filter((item) => !(item.channelId === channelId && item.threadId === threadId))
}

export function draftChannelIds(drafts: DraftSummary[] | undefined): Set<string> {
  return new Set((drafts ?? []).map((draft) => draft.channelId))
}

/** Borrador principal de una conversación (o, si solo hay uno de hilo, ese). */
export function conversationDraft(
  drafts: DraftSummary[] | undefined,
  channelId: string,
): DraftSummary | null {
  const own = (drafts ?? [])
    .filter((draft) => draft.channelId === channelId)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  return own.find((draft) => draft.threadId === null) ?? own[0] ?? null
}

export function hasThreadDraft(
  drafts: DraftSummary[] | undefined,
  channelId: string,
  threadId: string,
): boolean {
  return (drafts ?? []).some(
    (draft) => draft.channelId === channelId && draft.threadId === threadId,
  )
}
