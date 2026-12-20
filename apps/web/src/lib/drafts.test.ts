import type { DraftSummary } from '@nexo/shared'
import { describe, expect, it } from 'vitest'
import {
  clearLocalDraft,
  conversationDraft,
  type DraftStorage,
  draftChannelIds,
  draftPreview,
  draftStorageKey,
  hasThreadDraft,
  readLocalDraft,
  removeDraftSummary,
  resolveInitialDraft,
  upsertDraftSummary,
  writeLocalDraft,
} from './drafts'

function memoryStorage(): DraftStorage {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

const brokenStorage: DraftStorage = {
  getItem: () => {
    throw new Error('sin acceso')
  },
  setItem: () => {
    throw new Error('sin acceso')
  },
  removeItem: () => {
    throw new Error('sin acceso')
  },
}

function summary(overrides: Partial<DraftSummary>): DraftSummary {
  return {
    channelId: 'canal-1',
    threadId: null,
    preview: 'Hola',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  }
}

describe('borradores del cliente', () => {
  it('guarda, lee y limpia el borrador local sin romperse si falla el almacenamiento', () => {
    const storage = memoryStorage()
    expect(readLocalDraft(storage, 'channel-1')).toBe('')
    writeLocalDraft(storage, 'channel-1', 'texto a medias')
    expect(storage.getItem(draftStorageKey('channel-1'))).toBe('texto a medias')
    expect(readLocalDraft(storage, 'channel-1')).toBe('texto a medias')
    writeLocalDraft(storage, 'channel-1', '   ')
    expect(storage.getItem(draftStorageKey('channel-1'))).toBeNull()
    writeLocalDraft(storage, 'channel-1', 'otra vez')
    clearLocalDraft(storage, 'channel-1')
    expect(readLocalDraft(storage, 'channel-1')).toBe('')
    expect(() => writeLocalDraft(brokenStorage, 'channel-1', 'texto')).not.toThrow()
    expect(readLocalDraft(brokenStorage, 'channel-1')).toBe('')
    expect(readLocalDraft(null, 'channel-1')).toBe('')
  })

  it('prepara el extracto de una línea y recorta los textos largos', () => {
    expect(draftPreview('  Hola\n\n   equipo  ')).toBe('Hola equipo')
    expect(draftPreview('')).toBe('')
    expect(draftPreview('a'.repeat(90))).toBe('a'.repeat(90))
    const long = draftPreview('palabra '.repeat(40), 30)
    expect(long.length).toBeLessThanOrEqual(30)
    expect(long.endsWith('…')).toBe(true)
  })

  it('restaura lo del servidor solo si no hay nada escrito en este dispositivo', () => {
    expect(resolveInitialDraft('', 'desde el servidor')).toBe('desde el servidor')
    expect(resolveInitialDraft('   ', 'desde el servidor')).toBe('desde el servidor')
    expect(resolveInitialDraft('local', 'desde el servidor')).toBe('local')
    expect(resolveInitialDraft('', null)).toBe('')
    expect(resolveInitialDraft('', '   ')).toBe('')
  })

  it('mantiene la lista de borradores sin duplicados por conversación e hilo', () => {
    const main = summary({ channelId: 'canal-1', preview: 'Principal' })
    const thread = summary({ channelId: 'canal-1', threadId: 'msg-1', preview: 'Hilo' })
    const other = summary({ channelId: 'canal-2', preview: 'Otro' })

    let list = upsertDraftSummary([], main)
    list = upsertDraftSummary(list, thread)
    list = upsertDraftSummary(list, other)
    expect(list).toHaveLength(3)

    const updatedMain = summary({ channelId: 'canal-1', preview: 'Principal nuevo' })
    list = upsertDraftSummary(list, updatedMain)
    expect(list).toHaveLength(3)
    expect(list[0]?.preview).toBe('Principal nuevo')
    expect(list.filter((item) => item.channelId === 'canal-1')).toHaveLength(2)

    list = removeDraftSummary(list, 'canal-1', 'msg-1')
    expect(list.some((item) => item.threadId === 'msg-1')).toBe(false)
    expect(list).toHaveLength(2)
    expect([...draftChannelIds(list)]).toEqual(['canal-1', 'canal-2'])
    expect(draftChannelIds(undefined).size).toBe(0)
    expect(hasThreadDraft(list, 'canal-1', 'msg-1')).toBe(false)
    expect(hasThreadDraft(list, 'canal-1', 'otro')).toBe(false)
  })

  it('elige el borrador visible de la conversación: primero el principal y si no el del hilo', () => {
    const thread = summary({
      channelId: 'canal-1',
      threadId: 'msg-1',
      preview: 'Hilo',
      updatedAt: '2026-12-20T12:00:00.000Z',
    })
    expect(conversationDraft([thread], 'canal-1')).toEqual(thread)
    const main = summary({
      channelId: 'canal-1',
      threadId: null,
      preview: 'Principal',
      updatedAt: '2026-12-20T09:00:00.000Z',
    })
    expect(conversationDraft([thread, main], 'canal-1')).toEqual(main)
    expect(conversationDraft([main], 'canal-2')).toBeNull()
    expect(conversationDraft(undefined, 'canal-1')).toBeNull()
    expect(hasThreadDraft([thread, main], 'canal-1', 'msg-1')).toBe(true)
  })
})
