import { promises as fs } from 'node:fs'
import path from 'node:path'
import { FILE_MAX_BYTES } from '@nexo/shared'
import {
  checkCancelled,
  emptyPlaceholder,
  formatDiscordText,
  ImportWarnings,
  inferMime,
  isoFromDate,
  type ParsedSource,
  type ParsedSourceChannel,
  type ParsedSourceFile,
  type ParsedSourceMessage,
  type ParsedSourceReaction,
  type ParsedSourceUser,
  type ParseHooks,
  plural,
  SOURCE_IMPORT_MAX_FILES,
  SOURCE_IMPORT_MAX_JSON_BYTES,
  SOURCE_IMPORT_MAX_JSON_FILES,
  SOURCE_IMPORT_MAX_TOTAL_FILE_BYTES,
  SOURCE_IMPORT_MAX_UNCOMPRESSED_BYTES,
  SOURCE_IMPORT_MAX_ZIP_ENTRIES,
  SourceFormatError,
  type SourceImportUploadFile,
  sanitizeDisplayName,
  sanitizeFileName,
  sanitizeText,
  truncateMessage,
  uniqueStrings,
  yieldToEventLoop,
} from './source-import-format.js'
import { normalizeChannelName } from './workspace-service.js'
import { openZipFile, type ZipArchive, ZipFormatError } from './zip.js'

type JsonRecord = Record<string, unknown>

const MESSAGE_TYPES: Record<number, string> = {
  0: 'Default',
  19: 'Reply',
  20: 'ChatInputCommand',
  21: 'ThreadStarterMessage',
  23: 'ContextMenuCommand',
}

const CONTENT_TYPES = new Set([
  'Default',
  'Reply',
  'ThreadStarterMessage',
  'ChatInputCommand',
  'ContextMenuCommand',
  'ApplicationCommand',
])

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null
}

function sourceError(message: string): never {
  throw new SourceFormatError(message)
}

interface RawMessageRecord {
  record: JsonRecord
  order: number
  jsonDir: string
}

interface DiscordChannelBuild {
  channelKey: string
  channelId: string
  name: string
  kind: 'public' | 'private'
  description: string
  typeName: string
  guildName: string | null
  rawMessages: RawMessageRecord[]
}

interface NormalizedDiscordMessage {
  sourceKey: string
  messageId: string
  channelKey: string
  channelId: string
  jsonDir: string
  typeName: string
  tsMs: number
  createdAt: string
  authorKey: string
  authorName: string
  editedAt: string | null
  contentRaw: string
  rawAttachments: JsonRecord[]
  rawReactions: Array<{ emoji: string; userKeys: string[]; count: number }>
  referenceMessageId: string | null
  referenceChannelId: string | null
  order: number
}

function normalizeDiscordType(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) return raw.trim()
  if (typeof raw === 'number' && Number.isFinite(raw)) return MESSAGE_TYPES[raw] ?? `Type${raw}`
  return 'Default'
}

function discordChannelDescription(topic: unknown, category: unknown): string {
  const cleanTopic = sanitizeText(topic, 160)
  if (cleanTopic) return cleanTopic
  const cleanCategory = sanitizeText(category, 80)
  return cleanCategory ? sanitizeText(`Categoría: ${cleanCategory}`, 160) : ''
}

function discordGuildName(value: unknown): string | null {
  const guild = asRecord(value)
  const name = sanitizeDisplayName(guild?.name, '')
  return name || null
}

function resolveZipRelative(archive: ZipArchive, baseDir: string, rawUrl: string): string | null {
  const clean = rawUrl.trim()
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('//')) return null
  let relative = clean.split('#')[0]?.split('?')[0] ?? clean
  relative = relative.replace(/\\/g, '/')
  const candidates = [relative]
  try {
    const decoded = decodeURIComponent(relative)
    if (decoded !== relative) candidates.push(decoded)
  } catch {
    // Si no se puede decodificar, se prueba tal cual.
  }
  for (const candidate of candidates) {
    const combined = baseDir
      ? `${baseDir}/${candidate.replace(/^\/+/, '')}`
      : candidate.replace(/^\/+/, '')
    const parts: string[] = []
    let valid = true
    for (const segment of combined.split('/')) {
      if (!segment || segment === '.') continue
      if (segment === '..') {
        if (parts.length === 0) {
          valid = false
          break
        }
        parts.pop()
        continue
      }
      parts.push(segment)
    }
    if (!valid) continue
    const resolved = parts.join('/')
    if (resolved && archive.has(resolved)) return resolved
  }
  return null
}

export async function parseDiscordSource(
  files: SourceImportUploadFile[],
  hooks?: ParseHooks,
): Promise<ParsedSource> {
  if (files.length === 0) {
    sourceError('No se recibió ningún archivo de Discord.')
  }
  const zipFiles = files.filter((file) => /\.zip$/i.test(file.originalName))
  const jsonFiles = files.filter((file) => /\.json$/i.test(file.originalName))
  if (zipFiles.length > 1 || (zipFiles.length === 1 && files.length > 1)) {
    sourceError('Para importar desde Discord, sube un solo ZIP o varios archivos JSON, no ambos.')
  }
  if (zipFiles.length === 0 && jsonFiles.length !== files.length) {
    sourceError(
      'Los archivos de Discord deben ser .json de DiscordChatExporter o un ZIP que los contenga.',
    )
  }
  if (zipFiles.length === 0 && jsonFiles.length > SOURCE_IMPORT_MAX_JSON_FILES) {
    sourceError(`Se enviaron demasiados archivos JSON (máximo ${SOURCE_IMPORT_MAX_JSON_FILES}).`)
  }

  let archive: ZipArchive | null = null
  const jsonSources: Array<{ logicalName: string; data: Buffer }> = []

  try {
    if (zipFiles[0]) {
      try {
        archive = await openZipFile(zipFiles[0].diskPath, {
          maxEntries: SOURCE_IMPORT_MAX_ZIP_ENTRIES,
          maxEntryUncompressed: Math.max(SOURCE_IMPORT_MAX_JSON_BYTES, FILE_MAX_BYTES),
          maxTotalUncompressed: SOURCE_IMPORT_MAX_UNCOMPRESSED_BYTES,
        })
      } catch (error) {
        if (error instanceof ZipFormatError) sourceError(error.message)
        throw error
      }
      const entries = archive.entries
        .filter((entry) => {
          const segments = entry.name.split('/')
          if (segments.includes('__MACOSX')) return false
          if (segments.some((segment) => segment.startsWith('.'))) return false
          return entry.name.toLowerCase().endsWith('.json')
        })
        .map((entry) => entry.name)
        .sort()
      if (entries.length === 0) {
        sourceError('El ZIP no contiene archivos JSON de DiscordChatExporter.')
      }
      if (entries.length > SOURCE_IMPORT_MAX_JSON_FILES) {
        sourceError(
          `El ZIP contiene demasiados archivos JSON (máximo ${SOURCE_IMPORT_MAX_JSON_FILES}).`,
        )
      }
      for (const name of entries) {
        checkCancelled(hooks)
        let buffer: Buffer
        try {
          buffer = await archive.extract(name)
        } catch (error) {
          if (error instanceof ZipFormatError) sourceError(error.message)
          throw error
        }
        if (buffer.length > SOURCE_IMPORT_MAX_JSON_BYTES) {
          sourceError(`El archivo «${name}» es demasiado grande.`)
        }
        jsonSources.push({ logicalName: name, data: buffer })
        if (jsonSources.length % 2 === 0) await yieldToEventLoop(hooks)
      }
    } else {
      for (const file of jsonFiles) {
        checkCancelled(hooks)
        const stat = await fs.stat(file.diskPath)
        if (stat.size > SOURCE_IMPORT_MAX_JSON_BYTES) {
          sourceError(`El archivo «${file.originalName}» es demasiado grande.`)
        }
        jsonSources.push({
          logicalName: file.originalName,
          data: await fs.readFile(file.diskPath),
        })
        await yieldToEventLoop(hooks)
      }
    }

    const warnings = new ImportWarnings()
    const nowIso = hooks?.nowIso ?? new Date().toISOString()
    const totalJsonFiles = jsonSources.length

    hooks?.onPhase?.('reading', 'Leyendo archivos de DiscordChatExporter…')
    hooks?.onProgress?.('reading', 0, totalJsonFiles)

    const channelBuilds = new Map<string, DiscordChannelBuild>()
    const channelOrder: string[] = []
    const guildNames: string[] = []
    let malformedEntries = 0

    for (let index = 0; index < jsonSources.length; index += 1) {
      checkCancelled(hooks)
      const source = jsonSources[index]
      if (!source) continue
      const logicalName = source.logicalName
      let parsed: unknown
      try {
        parsed = JSON.parse(source.data.toString('utf8')) as unknown
      } catch {
        sourceError(`El archivo «${logicalName}» no es JSON válido.`)
      }
      const root = asRecord(parsed)
      const channel = asRecord(root?.channel)
      const messages = asArray(root?.messages)
      if (!root || !channel || !messages) {
        sourceError(
          `El archivo «${logicalName}» no es una exportación válida de DiscordChatExporter: falta channel o messages.`,
        )
      }
      const channelIdRaw = channel.id
      const channelId =
        typeof channelIdRaw === 'string' || typeof channelIdRaw === 'number'
          ? String(channelIdRaw).trim()
          : ''
      const rawName = sanitizeText(channel.name, 200) || 'canal-discord'
      const normalizedBase = normalizeChannelName(rawName)
      const name =
        normalizedBase.length >= 2
          ? normalizedBase
          : `canal${normalizedBase ? `-${normalizedBase}` : '-discord'}`
      const typeName =
        typeof channel.type === 'string'
          ? channel.type
          : typeof channel.type === 'number'
            ? `Type${channel.type}`
            : 'GuildTextChat'
      const guildName = discordGuildName(root?.guild)
      if (guildName && !guildNames.includes(guildName)) guildNames.push(guildName)
      const channelKey = channelId ? `discord:${channelId}` : `discord-file:${logicalName}`
      let build = channelBuilds.get(channelKey)
      if (!build) {
        build = {
          channelKey,
          channelId: channelId || logicalName,
          name,
          kind: /Private/i.test(typeName) ? 'private' : 'public',
          description: discordChannelDescription(channel.topic, channel.category),
          typeName,
          guildName,
          rawMessages: [],
        }
        channelBuilds.set(channelKey, build)
        channelOrder.push(channelKey)
      }
      const jsonDir = path.posix.dirname(logicalName) === '.' ? '' : path.posix.dirname(logicalName)
      let fileOrder = 0
      for (const messageValue of messages) {
        fileOrder += 1
        const record = asRecord(messageValue)
        if (!record) {
          malformedEntries += 1
          continue
        }
        build.rawMessages.push({ record, order: fileOrder, jsonDir })
      }
      hooks?.onProgress?.('reading', index + 1, totalJsonFiles)
      await yieldToEventLoop(hooks)
    }

    // La primera lectura ya guardó los mensajes por canal; reasignamos un orden global estable.
    let globalOrder = 0
    for (const build of channelBuilds.values()) {
      for (const entry of build.rawMessages) {
        globalOrder += 1
        entry.order = globalOrder
      }
    }

    const usersByKey = new Map<string, ParsedSourceUser>()
    const userOrder: string[] = []
    const mentionHints = new Map<string, string>()
    let unknownUsers = 0
    let missingAuthors = 0

    const addUser = (user: ParsedSourceUser): void => {
      const existing = usersByKey.get(user.key)
      if (existing) {
        if (
          user.name &&
          existing.name.startsWith('Usuario de Discord') &&
          !user.name.startsWith('Usuario de Discord')
        ) {
          existing.name = user.name
        }
        if (!existing.title && user.title) existing.title = user.title
        if (user.isBot) existing.isBot = true
        return
      }
      usersByKey.set(user.key, user)
      userOrder.push(user.key)
    }

    const ensureUnknownDiscordAuthor = (): string => {
      const key = 'discord-desconocido'
      if (!usersByKey.has(key)) {
        addUser({
          key,
          name: 'Autor desconocido de Discord',
          email: null,
          title: '',
          isBot: false,
        })
      }
      return key
    }

    const registerDiscordUser = (
      raw: JsonRecord | null,
      kind: 'author' | 'mention' = 'author',
    ): { key: string; name: string } | null => {
      if (!raw) return null
      const idRaw = raw.id
      const id = typeof idRaw === 'string' || typeof idRaw === 'number' ? String(idRaw).trim() : ''
      const username = sanitizeText(raw.name ?? raw.username, 80)
      const nickname = sanitizeText(raw.nickname, 80)
      const display = nickname || username || `Usuario de Discord${id ? ` ${id.slice(-4)}` : ''}`
      if (id && display) mentionHints.set(id, display)
      if (kind === 'mention') {
        return id ? { key: `discord:${id}`, name: display } : null
      }
      const key = id ? `discord:${id}` : `discord-name:${display}`
      const isBot = raw.isBot === true
      const existing = usersByKey.get(key)
      if (!existing) {
        if (!id) unknownUsers += 1
        addUser({
          key,
          name: sanitizeDisplayName(display, 'Usuario de Discord'),
          email: null,
          title: isBot ? 'Bot importado (Discord)' : '',
          isBot,
        })
      } else {
        if (nickname && existing.name === username && nickname !== username) {
          existing.name = sanitizeDisplayName(nickname, existing.name)
        }
        if (isBot && !existing.title) existing.title = 'Bot importado (Discord)'
      }
      return { key, name: usersByKey.get(key)?.name ?? display }
    }

    const normalizeReactions = (
      raw: JsonRecord,
    ): Array<{ emoji: string; userKeys: string[]; count: number }> => {
      const rawReactions = asArray(raw.reactions)
      if (!rawReactions) return []
      const result: Array<{ emoji: string; userKeys: string[]; count: number }> = []
      for (const reactionValue of rawReactions) {
        const reaction = asRecord(reactionValue)
        if (!reaction) continue
        let emoji = ''
        if (typeof reaction.emoji === 'string') {
          emoji = sanitizeText(reaction.emoji, 64)
        } else {
          const emojiRecord = asRecord(reaction.emoji)
          if (emojiRecord) {
            const emojiId = typeof emojiRecord.id === 'string' ? emojiRecord.id.trim() : ''
            const emojiName = sanitizeText(emojiRecord.name, 64)
            const emojiCode = sanitizeText(emojiRecord.code, 64)
            if (emojiName) {
              emoji = emojiId ? `:${emojiName.replace(/^:+|:+$/g, '')}:` : emojiName
            } else if (emojiCode) {
              emoji = emojiCode
            }
          }
        }
        if (!emoji) continue
        const userKeys: string[] = []
        const rawUsers = asArray(reaction.users)
        if (rawUsers) {
          for (const userValue of rawUsers) {
            const user = registerDiscordUser(asRecord(userValue), 'author')
            if (user) userKeys.push(user.key)
          }
        }
        const count =
          typeof reaction.count === 'number' && Number.isFinite(reaction.count)
            ? Math.max(0, Math.round(reaction.count))
            : 0
        result.push({ emoji: emoji.slice(0, 64), userKeys: uniqueStrings(userKeys), count })
      }
      return result
    }

    const rawByChannel = new Map<string, NormalizedDiscordMessage[]>()
    const rawLookupById = new Map<string, NormalizedDiscordMessage>()
    let systemMessages = 0
    let invalidDates = 0
    let emptyMessages = 0
    let reactionFallbacks = 0

    for (const channelKey of channelOrder) {
      const build = channelBuilds.get(channelKey)
      if (!build) continue
      const normalized: NormalizedDiscordMessage[] = []
      for (const rawEntry of build.rawMessages) {
        checkCancelled(hooks)
        const raw = rawEntry.record
        const messageId = sanitizeText(raw.id, 200) || `msg-${rawEntry.order}`
        const createdAt = isoFromDate(raw.timestamp)
        if (!createdAt) {
          invalidDates += 1
          continue
        }
        const tsMs = Date.parse(createdAt)
        const typeName = normalizeDiscordType(raw.type)
        const contentRaw = typeof raw.content === 'string' ? raw.content : ''
        const attachments = asArray(raw.attachments) ?? []
        const attachmentRecords = attachments
          .map((attachment) => asRecord(attachment))
          .filter((attachment): attachment is JsonRecord => attachment !== null)
        const authorRecord = asRecord(raw.author)
        const rawMentions = asArray(raw.mentions)
        if (rawMentions) {
          for (const mention of rawMentions) registerDiscordUser(asRecord(mention), 'mention')
        }
        let author = registerDiscordUser(authorRecord, 'author')
        if (!author) {
          missingAuthors += 1
          const key = ensureUnknownDiscordAuthor()
          author = { key, name: usersByKey.get(key)?.name ?? 'Autor desconocido de Discord' }
        }
        const reactions = normalizeReactions(raw)
        if (!CONTENT_TYPES.has(typeName)) {
          const hasContent = Boolean(contentRaw.trim()) || attachmentRecords.length > 0
          if (!hasContent) {
            systemMessages += 1
            continue
          }
        }
        if (!contentRaw.trim() && attachmentRecords.length === 0 && !asRecord(raw.reference)) {
          emptyMessages += 1
          continue
        }
        const reference = asRecord(raw.reference)
        const referenceMessageId = reference ? sanitizeText(reference.messageId, 200) || null : null
        const referenceChannelId = reference ? sanitizeText(reference.channelId, 200) || null : null
        const normalizedMessage: NormalizedDiscordMessage = {
          sourceKey: `${build.channelKey}:${messageId}`,
          messageId,
          channelKey,
          channelId: build.channelId,
          jsonDir: rawEntry.jsonDir,
          typeName,
          tsMs,
          createdAt,
          editedAt: isoFromDate(raw.editedTimestamp ?? raw.editedAt),
          authorKey: author.key,
          authorName: author.name,
          contentRaw,
          rawAttachments: attachmentRecords,
          rawReactions: reactions,
          referenceMessageId,
          referenceChannelId,
          order: rawEntry.order,
        }
        normalized.push(normalizedMessage)
        rawLookupById.set(`${build.channelId}:${messageId}`, normalizedMessage)
        rawLookupById.set(`${channelKey}:${messageId}`, normalizedMessage)
      }
      normalized.sort((a, b) => a.tsMs - b.tsMs || a.order - b.order)
      rawByChannel.set(channelKey, normalized)
    }

    const channelNamesById = new Map<string, string>()
    const channelDisplayNames = new Map<string, string>()
    for (const build of channelBuilds.values()) {
      channelNamesById.set(build.channelId, build.name)
      channelDisplayNames.set(build.channelKey, build.name)
    }

    const formatContext = {
      userName: (userId: string): string | null => {
        const key = userId.startsWith('discord:') ? userId : `discord:${userId}`
        return usersByKey.get(key)?.name ?? mentionHints.get(userId) ?? null
      },
      channelName: (channelId: string): string | null =>
        channelNamesById.get(channelId) ?? channelDisplayNames.get(`discord:${channelId}`) ?? null,
    }

    let includedFiles = 0
    let includedBytes = 0
    let filesMissing = 0
    let filesExternal = 0
    let filesTooLarge = 0
    let filesLimit = 0
    let missingReferences = 0
    let truncatedMessages = 0
    const channels: ParsedSourceChannel[] = []
    let totalReactions = 0
    let forumChannels = 0

    hooks?.onPhase?.('converting', 'Convirtiendo canales y mensajes de Discord…')
    hooks?.onProgress?.('converting', 0, channelOrder.length)
    let channelIndex = 0

    for (const channelKey of channelOrder) {
      const build = channelBuilds.get(channelKey)
      if (!build) continue
      const normalized = rawByChannel.get(channelKey) ?? []
      if (/Forum|Thread/i.test(build.typeName)) forumChannels += 1
      const messages: ParsedSourceMessage[] = []
      let messageIndex = 0

      for (const raw of normalized) {
        messageIndex += 1
        if (messageIndex % 100 === 0) await yieldToEventLoop(hooks)
        checkCancelled(hooks)

        const files: ParsedSourceFile[] = []
        let fileIndex = 0
        for (const attachment of raw.rawAttachments) {
          const rawUrl =
            typeof attachment.url === 'string'
              ? attachment.url
              : typeof attachment.proxyUrl === 'string'
                ? attachment.proxyUrl
                : ''
          const fallbackName =
            typeof attachment.id === 'string' || typeof attachment.id === 'number'
              ? `archivo-${String(attachment.id)}`
              : `archivo-${fileIndex + 1}`
          const nameFromUrl = (() => {
            try {
              const clean = rawUrl.split('?')[0]?.split('#')[0] ?? ''
              const base = clean.split('/').pop() ?? ''
              return decodeURIComponent(base)
            } catch {
              return cleanBase(rawUrl)
            }
          })()
          const name = sanitizeFileName(attachment.fileName ?? nameFromUrl, fallbackName)
          const declaredSize =
            typeof attachment.fileSizeBytes === 'number' &&
            Number.isFinite(attachment.fileSizeBytes)
              ? Math.max(0, Math.round(attachment.fileSizeBytes))
              : typeof attachment.fileSizeBytes === 'string' &&
                  Number.isFinite(Number(attachment.fileSizeBytes))
                ? Math.max(0, Math.round(Number(attachment.fileSizeBytes)))
                : null
          let included = false
          let archivePath: string | null = null
          let skipReason: string | null = null
          let size = declaredSize ?? 0
          const isExternal =
            /^(?:https?:)?\/\//i.test(rawUrl.trim()) || /^https?:/i.test(rawUrl.trim())
          if (!isExternal && archive && rawUrl.trim()) {
            const resolved = resolveZipRelative(archive, raw.jsonDir, rawUrl)
            if (resolved) {
              const entry = archive.entry(resolved)
              if (entry.uncompressedSize > FILE_MAX_BYTES) {
                skipReason = 'size'
                filesTooLarge += 1
              } else if (
                includedFiles >= SOURCE_IMPORT_MAX_FILES ||
                includedBytes + entry.uncompressedSize > SOURCE_IMPORT_MAX_TOTAL_FILE_BYTES
              ) {
                skipReason = 'limit'
                filesLimit += 1
              } else {
                included = true
                archivePath = resolved
                size = entry.uncompressedSize
                includedFiles += 1
                includedBytes += entry.uncompressedSize
              }
            } else {
              skipReason = 'missing'
              filesMissing += 1
            }
          } else if (isExternal) {
            skipReason = 'external'
            filesExternal += 1
          } else {
            skipReason = 'missing'
            filesMissing += 1
          }
          files.push({
            sourceKey: `${raw.sourceKey}:file:${fileIndex + 1}`,
            name,
            mime: inferMime(name, attachment.mimeType),
            size,
            archivePath,
            included,
            skipReason,
          })
          fileIndex += 1
        }

        const reactions: ParsedSourceReaction[] = []
        for (const reaction of raw.rawReactions) {
          let userKeys = reaction.userKeys
          if (userKeys.length === 0 && reaction.count > 0) {
            userKeys = [raw.authorKey]
            reactionFallbacks += 1
          }
          if (userKeys.length === 0) continue
          reactions.push({ emoji: reaction.emoji, userKeys })
        }

        let body = raw.contentRaw.trim() ? formatDiscordText(raw.contentRaw, formatContext) : ''
        if (!body.trim()) body = emptyPlaceholder(files)
        if (!body.trim() && !raw.referenceMessageId) {
          continue
        }

        let content = body
        if (raw.referenceMessageId && raw.referenceMessageId !== raw.messageId) {
          const refChannelId = raw.referenceChannelId ?? raw.channelId
          const target =
            rawLookupById.get(`${refChannelId}:${raw.referenceMessageId}`) ??
            rawLookupById.get(`${raw.channelId}:${raw.referenceMessageId}`)
          if (target) {
            const targetName = usersByKey.get(target.authorKey)?.name ?? target.authorName
            let quoted = target.contentRaw.trim()
              ? formatDiscordText(target.contentRaw, formatContext)
              : ''
            if (!quoted.trim()) {
              const targetFiles = target.rawAttachments
                .map((attachment) => sanitizeFileName(attachment.fileName, 'archivo'))
                .join(', ')
              quoted = targetFiles ? `[adjunto: ${targetFiles}]` : '[mensaje sin texto]'
            }
            const compact = quoted.replace(/\s+/g, ' ').trim().slice(0, 280)
            content = `> **${targetName}:** ${compact.replace(/\n/g, '\n> ')}\n\n${body}`
          } else {
            missingReferences += 1
            content = `> En respuesta a un mensaje que no está en la exportación.\n\n${body}`
          }
        }
        if (!content.trim()) continue
        const truncated = truncateMessage(content)
        if (truncated.truncated) truncatedMessages += 1
        content = truncated.content

        messages.push({
          sourceKey: raw.sourceKey,
          authorKey: raw.authorKey,
          content,
          createdAt: raw.createdAt,
          editedAt: raw.editedAt,
          parentKey: null,
          reactions,
          files,
        })
        totalReactions += reactions.reduce((sum, reaction) => sum + reaction.userKeys.length, 0)
      }

      const memberKeys: string[] = []
      if (normalized[0]) memberKeys.push(normalized[0].authorKey)
      for (const raw of normalized) {
        memberKeys.push(raw.authorKey)
        for (const reaction of raw.rawReactions) memberKeys.push(...reaction.userKeys)
      }
      const firstMessage = normalized[0]
      channels.push({
        sourceKey: channelKey,
        name: build.name,
        kind: build.kind,
        description: build.description,
        createdAt: firstMessage?.createdAt ?? nowIso,
        creatorKey: firstMessage?.authorKey ?? null,
        memberKeys: uniqueStrings(memberKeys),
        messages,
      })
      channelIndex += 1
      hooks?.onProgress?.('converting', channelIndex, channelOrder.length)
      await yieldToEventLoop(hooks)
    }

    const workspaceName = sanitizeDisplayName(
      guildNames[0] ?? 'Espacio importado de Discord',
      'Espacio importado de Discord',
    )

    if (guildNames.length > 1) {
      warnings.add(
        'multiple_guilds',
        guildNames.length,
        (count) =>
          `Había canales de ${plural(count, 'servidor', 'servidores')} de Discord; se importaron todos en un mismo espacio.`,
      )
    }
    if (malformedEntries > 0) {
      warnings.add(
        'malformed_messages',
        malformedEntries,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'mensaje con formato no reconocido', 'mensajes con formato no reconocido')}.`,
      )
    }
    if (systemMessages > 0) {
      warnings.add(
        'system_messages',
        systemMessages,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'mensaje de sistema o sin contenido (entradas, avisos o eventos del servidor)', 'mensajes de sistema o sin contenido (entradas, avisos o eventos del servidor)')}.`,
      )
    }
    if (invalidDates > 0) {
      warnings.add(
        'invalid_dates',
        invalidDates,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'mensaje con fecha no válida', 'mensajes con fecha no válida')}.`,
      )
    }
    if (emptyMessages > 0) {
      warnings.add(
        'empty_messages',
        emptyMessages,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'mensaje sin texto ni adjuntos', 'mensajes sin texto ni adjuntos')}.`,
      )
    }
    if (missingAuthors > 0) {
      warnings.add(
        'missing_authors',
        missingAuthors,
        (count) =>
          `Se ${count === 1 ? 'atribuyó' : 'atribuyeron'} ${plural(count, 'mensaje sin autor', 'mensajes sin autor')} a una cuenta «Autor desconocido de Discord».`,
      )
    }
    if (unknownUsers > 0) {
      warnings.add(
        'unknown_users',
        unknownUsers,
        (count) =>
          `Se ${count === 1 ? 'creó' : 'crearon'} ${plural(count, 'perfil para un usuario de Discord sin identificador estable', 'perfiles para usuarios de Discord sin identificador estable')}.`,
      )
    }
    if (missingReferences > 0) {
      warnings.add(
        'missing_references',
        missingReferences,
        (count) =>
          `Se ${count === 1 ? 'importó' : 'importaron'} ${plural(count, 'respuesta citada sin el texto original porque el mensaje citado no estaba en la exportación', 'respuestas citadas sin el texto original porque el mensaje citado no estaba en la exportación')}.`,
      )
    }
    if (reactionFallbacks > 0) {
      warnings.add(
        'reaction_fallbacks',
        reactionFallbacks,
        (count) =>
          `Se ${count === 1 ? 'atribuyó' : 'atribuyeron'} ${plural(count, 'reacción sin lista de usuarios a la persona autora del mensaje', 'reacciones sin lista de usuarios a la persona autora del mensaje')}.`,
      )
    }
    if (filesMissing > 0) {
      warnings.add(
        'files_missing',
        filesMissing,
        (count) =>
          `No se ${count === 1 ? 'incluyó' : 'incluyeron'} ${plural(count, 'archivo porque sus binarios no estaban dentro del ZIP', 'archivos porque sus binarios no estaban dentro del ZIP')}. Usa DiscordChatExporter con --media y sube un ZIP con los JSON y sus carpetas _Files.`,
      )
    }
    if (filesExternal > 0) {
      warnings.add(
        'files_external',
        filesExternal,
        (count) =>
          `No se ${count === 1 ? 'descargó' : 'descargaron'} ${plural(count, 'archivo enlazado a CDN de Discord', 'archivos enlazados a CDN de Discord')}; solo se importan los binarios incluidos en la subida (--media).`,
      )
    }
    if (filesTooLarge > 0) {
      warnings.add(
        'files_too_large',
        filesTooLarge,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'archivo por superar el límite de 10 MB por archivo', 'archivos por superar el límite de 10 MB por archivo')}.`,
      )
    }
    if (filesLimit > 0) {
      warnings.add(
        'files_limit',
        filesLimit,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'archivo al alcanzar el límite de 3000 archivos o 300 MB por importación', 'archivos al alcanzar el límite de 3000 archivos o 300 MB por importación')}.`,
      )
    }
    if (truncatedMessages > 0) {
      warnings.add(
        'truncated_messages',
        truncatedMessages,
        (count) =>
          `Se ${count === 1 ? 'recortó' : 'recortaron'} ${plural(count, 'mensaje que superaba los 4000 caracteres', 'mensajes que superaban los 4000 caracteres')}.`,
      )
    }
    if (forumChannels > 0) {
      warnings.add(
        'forums_as_channels',
        forumChannels,
        (count) =>
          `Se ${count === 1 ? 'importó' : 'importaron'} ${plural(count, 'canal de foro o hilo de Discord como canal de texto normal (Nexo no recrea su estructura de foro)', 'canales de foro o hilos de Discord como canales de texto normales (Nexo no recrea su estructura de foro)')}.`,
      )
    }
    const botCount = userOrder.filter((key) => usersByKey.get(key)?.isBot).length
    if (botCount > 0) {
      warnings.add(
        'bots',
        botCount,
        (count) =>
          `Se ${count === 1 ? 'importó' : 'importaron'} ${plural(count, 'cuenta de bot como miembro sin acceso (no podrá iniciar sesión)', 'cuentas de bots como miembros sin acceso (no podrán iniciar sesión)')}.`,
      )
    }
    const users = userOrder
      .map((key) => usersByKey.get(key))
      .filter((user): user is ParsedSourceUser => Boolean(user))

    return {
      provider: 'discord',
      sourceName: workspaceName,
      workspaceName,
      users,
      channels,
      threads: 0,
      reactions: totalReactions,
      skippedMessages: systemMessages + invalidDates + emptyMessages + malformedEntries,
      warnings,
    }
  } finally {
    if (archive) await archive.close().catch(() => undefined)
  }
}

function cleanBase(rawUrl: string): string {
  const clean = rawUrl.split('?')[0]?.split('#')[0] ?? ''
  return clean.split('/').pop() ?? ''
}
