import { FILE_MAX_BYTES } from '@nexo/shared'
import {
  checkCancelled,
  emptyPlaceholder,
  formatSlackText,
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
  SOURCE_IMPORT_MAX_TOTAL_FILE_BYTES,
  SOURCE_IMPORT_MAX_UNCOMPRESSED_BYTES,
  SOURCE_IMPORT_MAX_ZIP_ENTRIES,
  SourceFormatError,
  type SourceImportUploadFile,
  sanitizeDisplayName,
  sanitizeFileName,
  sanitizeText,
  slackReactionEmoji,
  truncateMessage,
  uniqueStrings,
  yieldToEventLoop,
} from './source-import-format.js'
import { openZipFile, type ZipArchive, ZipFormatError } from './zip.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const KNOWN_INDEX_FILES = [
  'channels.json',
  'groups.json',
  'dms.json',
  'mpims.json',
  'users.json',
  'team.json',
]

const SKIPPED_SUBTYPES = new Set([
  'channel_join',
  'channel_leave',
  'channel_archive',
  'channel_unarchive',
  'channel_topic',
  'channel_purpose',
  'channel_name',
  'channel_convert',
  'channel_creation',
  'group_join',
  'group_leave',
  'group_archive',
  'group_unarchive',
  'group_topic',
  'group_purpose',
  'group_name',
  'group_convert',
  'group_creation',
  'bot_add',
  'bot_remove',
  'tombstone',
  'message_deleted',
  'message_replied',
  'reminder_add',
  'ekm_access_denied',
  'file_comment_deleted',
  'pinned_item',
  'unpinned_item',
])

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null
}

function sourceError(message: string): never {
  throw new SourceFormatError(message)
}

async function readJsonEntry(
  archive: ZipArchive,
  root: string,
  fileName: string,
  optional = false,
): Promise<unknown | null> {
  const archivePath = `${root}${fileName}`
  if (!archive.has(archivePath)) {
    if (optional) return null
    sourceError(`No parece una exportación estándar de Slack: falta «${fileName}».`)
  }
  let buffer: Buffer
  try {
    buffer = await archive.extract(archivePath)
  } catch (error) {
    if (error instanceof ZipFormatError) sourceError(error.message)
    throw error
  }
  if (buffer.length > SOURCE_IMPORT_MAX_JSON_BYTES) {
    sourceError(`El archivo «${fileName}» es demasiado grande.`)
  }
  try {
    return JSON.parse(buffer.toString('utf8')) as unknown
  } catch {
    sourceError(`El archivo «${fileName}» no es JSON válido.`)
  }
}

function findSlackRoot(archive: ZipArchive): string {
  const candidates = new Map<string, number>()
  for (const entry of archive.entries) {
    for (const name of KNOWN_INDEX_FILES) {
      if (entry.name === name) {
        candidates.set('', (candidates.get('') ?? 0) + 1)
      } else if (entry.name.endsWith(`/${name}`)) {
        const prefix = entry.name.slice(0, -name.length)
        if (prefix.split('/').filter(Boolean).length <= 2) {
          candidates.set(prefix, (candidates.get(prefix) ?? 0) + 1)
        }
      }
    }
  }
  let best: { prefix: string; count: number } | null = null
  for (const [prefix, count] of candidates) {
    if (
      !best ||
      count > best.count ||
      (count === best.count && prefix.length < best.prefix.length)
    ) {
      best = { prefix, count }
    }
  }
  if (!best) {
    sourceError(
      'No parece una exportación estándar de Slack: faltan channels.json, users.json o los demás archivos de la exportación.',
    )
  }
  const hasConversations = ['channels.json', 'groups.json', 'dms.json', 'mpims.json'].some((name) =>
    archive.has(`${best.prefix}${name}`),
  )
  if (!hasConversations) {
    sourceError(
      'No parece una exportación estándar de Slack: faltan los archivos de canales (channels.json, groups.json o dms.json).',
    )
  }
  return best.prefix
}

interface ChannelSeed {
  id: string
  kind: 'public' | 'private' | 'dm'
  dmGroup?: boolean
  rawName: string
  label: string
  description: string
  createdAt: string | null
  creatorId: string | null
  memberIds: string[]
  folders: string[]
  files: string[]
}

interface RawSlackMessage {
  record: JsonRecord
  tsRaw: string
  tsMs: number
  order: number
}

interface ConvertedSlackMessage extends ParsedSourceMessage {
  tsRaw: string
  threadTs: string | null
}

function normalizeSlackMessage(
  entry: unknown,
): { record: JsonRecord; editedTs: string | null } | null {
  const raw = asRecord(entry)
  if (!raw) return null
  if (raw.type !== 'message' && raw.type !== undefined) return null
  const subtype = typeof raw.subtype === 'string' ? raw.subtype : ''
  if (subtype === 'message_changed') {
    const inner = asRecord(raw.message)
    if (!inner) return null
    const ts = typeof inner.ts === 'string' ? inner.ts : typeof raw.ts === 'string' ? raw.ts : ''
    return { record: { ...inner, ts }, editedTs: typeof raw.ts === 'string' ? raw.ts : null }
  }
  if (subtype && SKIPPED_SUBTYPES.has(subtype)) return null
  return { record: raw, editedTs: null }
}

function slackWorkspaceNameFromFile(fileName: string): string {
  const base = fileName
    .replace(/\.zip$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b(export|exportacion|exportación|slack|workspace|backup)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (base.length >= 2) return base.slice(0, 60)
  return 'Espacio importado de Slack'
}

interface SlackAuthorIdentity {
  user: string
  botId: string
  botName: string
  isBot: boolean
}

function slackAuthorIdentity(raw: JsonRecord): SlackAuthorIdentity | null {
  const user = typeof raw.user === 'string' ? raw.user.trim() : ''
  const botId = typeof raw.bot_id === 'string' ? raw.bot_id.trim() : ''
  const profile = asRecord(raw.bot_profile)
  const botName = sanitizeDisplayName(
    profile?.name ?? raw.username ?? raw.bot_username,
    'Bot de Slack',
  )
  const isBot = raw.subtype === 'bot_message' || Boolean(botId) || Boolean(profile)
  if (user) return { user, botId, botName, isBot }
  if (isBot) return { user: '', botId, botName, isBot: true }
  return null
}

export async function parseSlackSource(
  files: SourceImportUploadFile[],
  hooks?: ParseHooks,
): Promise<ParsedSource> {
  const upload = files[0]
  if (!upload || files.length !== 1) {
    sourceError('Para importar desde Slack, sube un único archivo ZIP de exportación.')
  }
  if (!/\.zip$/i.test(upload.originalName)) {
    sourceError('Para importar desde Slack, el archivo debe ser un ZIP de exportación.')
  }

  let archive: ZipArchive
  try {
    archive = await openZipFile(upload.diskPath, {
      maxEntries: SOURCE_IMPORT_MAX_ZIP_ENTRIES,
      maxEntryUncompressed: Math.max(SOURCE_IMPORT_MAX_JSON_BYTES, FILE_MAX_BYTES),
      maxTotalUncompressed: SOURCE_IMPORT_MAX_UNCOMPRESSED_BYTES,
    })
  } catch (error) {
    if (error instanceof ZipFormatError) sourceError(error.message)
    throw error
  }

  try {
    const root = findSlackRoot(archive)
    const warnings = new ImportWarnings()
    const nowIso = hooks?.nowIso ?? new Date().toISOString()

    const usersByKey = new Map<string, ParsedSourceUser>()
    const userOrder: string[] = []
    const slackIdToKey = new Map<string, string>()
    let unknownUsers = 0
    let missingAuthors = 0

    const addUser = (user: ParsedSourceUser): void => {
      const existing = usersByKey.get(user.key)
      if (existing) {
        if (!existing.email && user.email) existing.email = user.email
        if (!existing.title && user.title) existing.title = user.title
        if (user.name && user.name !== 'Usuario de Slack') existing.name = user.name
        return
      }
      usersByKey.set(user.key, user)
      userOrder.push(user.key)
    }

    const ensureSlackUser = (id: string, fallbackName?: string): string => {
      const existingKey = slackIdToKey.get(id)
      if (existingKey) return existingKey
      const key = `slack:${id}`
      addUser({
        key,
        name: sanitizeDisplayName(fallbackName, `Usuario de Slack ${id.slice(-4)}`),
        email: null,
        title: '',
        isBot: false,
      })
      slackIdToKey.set(id, key)
      unknownUsers += 1
      return key
    }

    const ensureBotUser = (botId: string, name: string): string => {
      const key = `slack-bot:${botId || name}`
      addUser({
        key,
        name: sanitizeDisplayName(name, 'Bot de Slack'),
        email: null,
        title: 'Bot importado (Slack)',
        isBot: true,
      })
      return key
    }

    const resolveAuthorKey = (identity: SlackAuthorIdentity | null): string | null => {
      if (!identity) return null
      if (identity.user && slackIdToKey.has(identity.user)) {
        return slackIdToKey.get(identity.user) as string
      }
      if (identity.user && !identity.isBot) return ensureSlackUser(identity.user)
      return ensureBotUser(identity.botId || identity.botName, identity.botName)
    }

    const usersRaw = await readJsonEntry(archive, root, 'users.json', true)
    if (usersRaw !== null) {
      const list = asArray(usersRaw)
      if (!list) sourceError('El archivo «users.json» no tiene el formato esperado.')
      for (const item of list) {
        const user = asRecord(item)
        if (!user || typeof user.id !== 'string' || !user.id.trim()) continue
        const id = user.id.trim()
        const key = `slack:${id}`
        const profile = asRecord(user.profile) ?? {}
        const displayName =
          sanitizeText(profile.real_name, 80) ||
          sanitizeText(user.real_name, 80) ||
          sanitizeText(profile.display_name, 80) ||
          sanitizeText(user.name, 80) ||
          `Usuario de Slack ${id.slice(-4)}`
        const rawEmail = sanitizeText(profile.email, 254).toLowerCase()
        const email = rawEmail && EMAIL_PATTERN.test(rawEmail) ? rawEmail : null
        const isBot = user.is_bot === true
        const title = sanitizeText(profile.title, 80) || (isBot ? 'Bot importado (Slack)' : '')
        addUser({
          key,
          name: sanitizeDisplayName(displayName, `Usuario de Slack ${id.slice(-4)}`),
          email,
          title,
          isBot,
        })
        slackIdToKey.set(id, key)
      }
    }

    const teamRaw = await readJsonEntry(archive, root, 'team.json', true)
    const team = asRecord(teamRaw)
    const teamName = sanitizeDisplayName(
      team?.name ?? team?.team_name ?? team?.workspace_name,
      slackWorkspaceNameFromFile(upload.originalName),
    )
    const workspaceName = sanitizeDisplayName(
      teamName,
      slackWorkspaceNameFromFile(upload.originalName),
    )

    const channelNames = new Map<string, string>()
    const seeds: ChannelSeed[] = []
    const seedIds = new Set<string>()
    let invalidIndexEntries = 0

    const parseSeed = (
      indexValue: unknown,
      kind: 'public' | 'private' | 'dm',
      dmGroup = false,
    ): void => {
      const item = asRecord(indexValue)
      const id = item && typeof item.id === 'string' ? item.id.trim() : ''
      if (!item || !id) {
        invalidIndexEntries += 1
        return
      }
      if (seedIds.has(id)) return
      seedIds.add(id)
      if (kind === 'dm') {
        const rawName = sanitizeText(item.name, 200)
        const members = asArray(item.members)
        const memberIds = members
          ? members.filter(
              (member): member is string => typeof member === 'string' && Boolean(member.trim()),
            )
          : []
        const label = rawName || 'mensaje-directo'
        channelNames.set(id, label)
        seeds.push({
          id,
          kind,
          dmGroup,
          rawName,
          label,
          description: '',
          createdAt: isoFromDate(item.created),
          creatorId: null,
          memberIds,
          folders: rawName && rawName !== id ? [rawName, id] : [id],
          files: [],
        })
        return
      }
      const nameRaw = sanitizeText(item.name, 200) || `canal-${id}`
      const purpose = asRecord(item.purpose)
      const topic = asRecord(item.topic)
      const description = sanitizeText(
        sanitizeText(purpose?.value, 160) ||
          sanitizeText(topic?.value, 160) ||
          sanitizeText(item.description, 160),
        160,
      )
      const creatorId = typeof item.creator === 'string' ? item.creator.trim() : null
      const label = nameRaw
      channelNames.set(id, label)
      seeds.push({
        id,
        kind,
        rawName: nameRaw,
        label,
        description,
        createdAt: isoFromDate(item.created),
        creatorId,
        memberIds: [],
        folders: [nameRaw, id],
        files: [],
      })
    }

    for (const [indexName, kind, dmGroup] of [
      ['channels.json', 'public', false],
      ['groups.json', 'private', false],
      ['dms.json', 'dm', false],
      ['mpims.json', 'dm', true],
    ] as const) {
      const raw = await readJsonEntry(archive, root, indexName, true)
      if (raw === null) continue
      const list = asArray(raw)
      if (!list) sourceError(`El archivo «${indexName}» no tiene el formato esperado.`)
      for (const item of list) parseSeed(item, kind, dmGroup)
    }

    for (const seed of seeds) {
      for (const folder of seed.folders) {
        if (!folder) continue
        const prefix = `${root}${folder}/`
        const candidates = archive.entries
          .filter((entry) => {
            if (!entry.name.startsWith(prefix)) return false
            const rest = entry.name.slice(prefix.length)
            return Boolean(rest) && !rest.includes('/') && rest.toLowerCase().endsWith('.json')
          })
          .map((entry) => entry.name)
          .sort()
        if (candidates.length > 0) {
          seed.files = candidates
          break
        }
      }
    }

    const totalReadFiles = seeds.reduce((sum, seed) => sum + seed.files.length, 0)
    const rawByChannel = new Map<string, RawSlackMessage[]>()
    let readFiles = 0
    let systemMessages = 0
    let invalidDates = 0
    let globalOrder = 0

    const registerReactionUsers = (raw: JsonRecord): void => {
      const reactions = asArray(raw.reactions)
      if (!reactions) return
      for (const item of reactions) {
        const reaction = asRecord(item)
        const users = asArray(reaction?.users)
        if (!users) continue
        for (const userId of users) {
          if (typeof userId !== 'string' || !userId.trim()) continue
          ensureSlackUser(userId.trim())
        }
      }
    }

    hooks?.onPhase?.('reading', 'Leyendo canales y mensajes de Slack…')
    hooks?.onProgress?.('reading', 0, totalReadFiles)
    for (const seed of seeds) {
      const rawMessages: RawSlackMessage[] = []
      for (const filePath of seed.files) {
        checkCancelled(hooks)
        const relativeName = filePath.slice(root.length)
        const raw = await readJsonEntry(archive, root, relativeName)
        const list = asArray(raw)
        if (!list) sourceError(`El archivo «${relativeName}» no tiene el formato esperado.`)
        let entryIndex = 0
        for (const entry of list) {
          entryIndex += 1
          if (entryIndex % 100 === 0) await yieldToEventLoop(hooks)
          const normalized = normalizeSlackMessage(entry)
          if (!normalized) {
            systemMessages += 1
            continue
          }
          const { record } = normalized
          const rawTs = typeof record.ts === 'string' ? record.ts.trim() : ''
          const numericTs = Number(rawTs)
          if (!rawTs || !Number.isFinite(numericTs) || numericTs <= 0) {
            invalidDates += 1
            continue
          }
          const ms = Math.round(numericTs * 1000)
          const date = new Date(ms)
          if (
            Number.isNaN(date.getTime()) ||
            date.getUTCFullYear() < 1970 ||
            date.getUTCFullYear() > 3000
          ) {
            invalidDates += 1
            continue
          }
          const author = slackAuthorIdentity(record)
          if (!author) {
            missingAuthors += 1
          } else {
            resolveAuthorKey(author)
          }
          registerReactionUsers(record)
          globalOrder += 1
          rawMessages.push({
            record: { ...record, __editedTs: normalized.editedTs ?? undefined },
            tsRaw: rawTs,
            tsMs: ms,
            order: globalOrder,
          })
        }
        readFiles += 1
        hooks?.onProgress?.('reading', readFiles, totalReadFiles)
        if (readFiles % 4 === 0) await yieldToEventLoop(hooks)
      }
      rawByChannel.set(seed.id, rawMessages)
    }

    for (const seed of seeds) {
      if (seed.kind === 'dm') {
        for (const memberId of seed.memberIds) ensureSlackUser(memberId)
      }
    }

    let includedFiles = 0
    let includedBytes = 0

    const findSlackBinary = (
      record: JsonRecord,
      id: string,
      name: string,
    ): { path: string; size: number } | { reason: 'missing' | 'size' | 'limit' } => {
      const explicitCandidates: string[] = []
      for (const field of ['local_path', 'path', 'storage_path', 'file_path']) {
        const value = record[field]
        if (typeof value === 'string' && value.trim()) {
          const clean = value.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
          if (clean) explicitCandidates.push(clean)
        }
      }
      const direct: string[] = []
      if (id && name) direct.push(`files/${id}/${name}`)
      if (id) direct.push(`files/${id}`)
      if (id && name) direct.push(`files/${id}-${name}`)
      if (name) direct.push(`files/${name}`)
      const tried = new Set<string>()
      for (const candidate of [...explicitCandidates, ...direct]) {
        for (const full of [candidate, `${root}${candidate}`]) {
          if (tried.has(full)) continue
          tried.add(full)
          if (archive.has(full)) {
            const entry = archive.entry(full)
            if (entry.uncompressedSize > FILE_MAX_BYTES) return { reason: 'size' }
            if (
              includedFiles >= SOURCE_IMPORT_MAX_FILES ||
              includedBytes + entry.uncompressedSize > SOURCE_IMPORT_MAX_TOTAL_FILE_BYTES
            ) {
              return { reason: 'limit' }
            }
            includedFiles += 1
            includedBytes += entry.uncompressedSize
            return { path: full, size: entry.uncompressedSize }
          }
        }
      }
      const filesPrefix = `${root}files/`
      const matching = archive.entries.find((entry) => {
        if (!entry.name.startsWith(filesPrefix)) return false
        const rest = entry.name.slice(filesPrefix.length)
        const base = rest.split('/').pop() ?? ''
        return base === id || base === name || base === `${id}-${name}` || rest === `${id}/${name}`
      })
      if (matching) {
        if (matching.uncompressedSize > FILE_MAX_BYTES) return { reason: 'size' }
        if (
          includedFiles >= SOURCE_IMPORT_MAX_FILES ||
          includedBytes + matching.uncompressedSize > SOURCE_IMPORT_MAX_TOTAL_FILE_BYTES
        ) {
          return { reason: 'limit' }
        }
        includedFiles += 1
        includedBytes += matching.uncompressedSize
        return { path: matching.name, size: matching.uncompressedSize }
      }
      return { reason: 'missing' }
    }

    const convertingChannels: ParsedSourceChannel[] = []
    let totalReactions = 0
    let missingParents = 0
    let truncatedMessages = 0
    let emptyMessages = 0
    let reactionFallbacks = 0
    let filesMissingCount = 0
    let filesTooLargeCount = 0
    let filesLimitCount = 0

    const formatContext = {
      userName: (userId: string): string | null => {
        const key = slackIdToKey.get(userId) ?? `slack:${userId}`
        return usersByKey.get(key)?.name ?? null
      },
      channelName: (channelId: string): string | null => channelNames.get(channelId) ?? null,
    }

    hooks?.onPhase?.('converting', 'Convirtiendo canales y mensajes de Slack…')
    hooks?.onProgress?.('converting', 0, seeds.length)
    let channelIndex = 0
    for (const seed of seeds) {
      checkCancelled(hooks)
      const rawMessages = rawByChannel.get(seed.id) ?? []
      const byTs = new Map<string, RawSlackMessage>()
      for (const raw of rawMessages) {
        byTs.set(raw.tsRaw, raw)
      }
      const ordered = [...byTs.values()].sort((a, b) => a.tsMs - b.tsMs || a.order - b.order)
      const converted: ConvertedSlackMessage[] = []
      let messageCounter = 0

      for (const rawItem of ordered) {
        messageCounter += 1
        if (messageCounter % 100 === 0) await yieldToEventLoop(hooks)
        const raw = rawItem.record
        const rawSubtype = typeof raw.subtype === 'string' ? raw.subtype : ''
        const authorIdentity = slackAuthorIdentity(raw)
        const resolvedAuthor = resolveAuthorKey(authorIdentity)
        const authorKey = resolvedAuthor ?? ensureBotUser('sistema', 'Sistema de Slack')

        const files: ParsedSourceFile[] = []
        const rawFiles = asArray(raw.files)
        if (rawFiles) {
          let fileIndex = 0
          for (const fileValue of rawFiles) {
            const fileRecord = asRecord(fileValue)
            if (!fileRecord) continue
            const fileId = typeof fileRecord.id === 'string' ? fileRecord.id.trim() : ''
            const fallbackName = fileId ? `archivo-${fileId}` : `archivo-${fileIndex + 1}`
            const name = sanitizeFileName(fileRecord.name ?? fileRecord.title, fallbackName)
            const declaredSize =
              typeof fileRecord.size === 'number' && Number.isFinite(fileRecord.size)
                ? Math.max(0, Math.round(fileRecord.size))
                : null
            const located = findSlackBinary(fileRecord, fileId, name)
            let included = false
            let skipReason: string | null = null
            let archivePath: string | null = null
            let size = declaredSize ?? 0
            if ('path' in located) {
              included = true
              archivePath = located.path
              size = located.size
            } else {
              skipReason = located.reason
              if (located.reason === 'missing') filesMissingCount += 1
              else if (located.reason === 'size') filesTooLargeCount += 1
              else filesLimitCount += 1
            }
            files.push({
              sourceKey: `slack:${seed.id}:${rawItem.tsRaw}:${fileId || fileIndex + 1}`,
              name,
              mime: inferMime(name, fileRecord.mimetype),
              size,
              archivePath,
              included,
              skipReason,
            })
            fileIndex += 1
          }
        }

        let rawText = typeof raw.text === 'string' ? raw.text : ''
        const attachments = asArray(raw.attachments)
        if (attachments && attachments.length > 0) {
          const parts: string[] = []
          if (rawText.trim()) parts.push(rawText)
          for (const attachmentValue of attachments) {
            const attachment = asRecord(attachmentValue)
            if (!attachment) continue
            const title = typeof attachment.title === 'string' ? attachment.title.trim() : ''
            const text =
              typeof attachment.text === 'string'
                ? attachment.text.trim()
                : typeof attachment.fallback === 'string'
                  ? attachment.fallback.trim()
                  : ''
            const joined = [title, text].filter(Boolean).join('\n')
            if (joined) parts.push(joined)
          }
          rawText = parts.join('\n\n')
        }

        let content = rawText.trim() ? formatSlackText(rawText, formatContext) : ''
        if (!content.trim()) {
          content = emptyPlaceholder(files)
        }
        if (!content.trim()) {
          emptyMessages += 1
          continue
        }
        const truncated = truncateMessage(content)
        if (truncated.truncated) truncatedMessages += 1
        content = truncated.content

        const reactions: ParsedSourceReaction[] = []
        const rawReactions = asArray(raw.reactions)
        if (rawReactions) {
          for (const reactionValue of rawReactions) {
            const reaction = asRecord(reactionValue)
            if (!reaction || typeof reaction.name !== 'string') continue
            const emoji = slackReactionEmoji(reaction.name)
            if (!emoji) continue
            const users = asArray(reaction.users)
            const userKeys: string[] = []
            if (users) {
              for (const userId of users) {
                if (typeof userId !== 'string' || !userId.trim()) continue
                userKeys.push(slackIdToKey.get(userId.trim()) ?? ensureSlackUser(userId.trim()))
              }
            }
            let uniqueUserKeys = uniqueStrings(userKeys)
            if (uniqueUserKeys.length === 0) {
              const count =
                typeof reaction.count === 'number' && reaction.count > 0 ? reaction.count : 0
              if (count > 0) {
                uniqueUserKeys = [authorKey]
                reactionFallbacks += 1
              }
            }
            if (uniqueUserKeys.length === 0) continue
            reactions.push({ emoji, userKeys: uniqueUserKeys })
          }
        }

        const createdAt = new Date(rawItem.tsMs).toISOString()
        let editedAt: string | null = null
        const edited = asRecord(raw.edited)
        const editedRaw =
          raw.__editedTs ??
          (typeof edited?.ts === 'string' ? edited.ts : null) ??
          (rawSubtype === 'message_changed' && typeof raw.ts === 'string' ? raw.ts : null)
        if (editedRaw && rawSubtype !== 'message_changed') {
          editedAt = isoFromDate(editedRaw)
        } else if (typeof raw.__editedTs === 'string') {
          editedAt = isoFromDate(raw.__editedTs)
        }

        const threadTs =
          typeof raw.thread_ts === 'string' && raw.thread_ts.trim() ? raw.thread_ts.trim() : null

        converted.push({
          sourceKey: `slack:${seed.id}:${rawItem.tsRaw}`,
          tsRaw: rawItem.tsRaw,
          threadTs: threadTs && threadTs !== rawItem.tsRaw ? threadTs : null,
          authorKey,
          content,
          createdAt,
          editedAt,
          parentKey: null,
          reactions,
          files,
        })
      }

      const byTsKey = new Map(converted.map((message) => [message.tsRaw, message]))
      for (const message of converted) {
        if (!message.threadTs) continue
        const parent = byTsKey.get(message.threadTs)
        if (parent && parent.sourceKey !== message.sourceKey) {
          message.parentKey = parent.sourceKey
        } else {
          missingParents += 1
        }
      }

      const memberKeys: string[] = []
      if (seed.creatorId && slackIdToKey.has(seed.creatorId)) {
        memberKeys.push(slackIdToKey.get(seed.creatorId) as string)
      }
      for (const memberId of seed.memberIds) memberKeys.push(ensureSlackUser(memberId))
      for (const message of converted) {
        memberKeys.push(message.authorKey)
        for (const reaction of message.reactions) memberKeys.push(...reaction.userKeys)
      }
      const channelCreatorKey = seed.creatorId ? (slackIdToKey.get(seed.creatorId) ?? null) : null
      const earliest = converted[0]?.createdAt ?? null
      const channelName = seed.kind === 'dm' ? '' : seed.rawName

      const parsedMessages: ParsedSourceMessage[] = converted.map((message) => ({
        sourceKey: message.sourceKey,
        authorKey: message.authorKey,
        content: message.content,
        createdAt: message.createdAt,
        editedAt: message.editedAt,
        parentKey: message.parentKey,
        reactions: message.reactions,
        files: message.files,
      }))
      totalReactions += parsedMessages.reduce(
        (sum, message) =>
          sum + message.reactions.reduce((inner, reaction) => inner + reaction.userKeys.length, 0),
        0,
      )

      const uniqueMemberKeys = uniqueStrings(memberKeys)
      convertingChannels.push({
        sourceKey: `slack:${seed.id}`,
        name: channelName,
        kind: seed.kind,
        dmGroup: seed.kind === 'dm' && (seed.dmGroup === true || uniqueMemberKeys.length > 2),
        description: seed.description,
        createdAt: seed.createdAt ?? earliest ?? nowIso,
        creatorKey: channelCreatorKey,
        memberKeys: uniqueMemberKeys,
        messages: parsedMessages,
      })
      channelIndex += 1
      hooks?.onProgress?.('converting', channelIndex, seeds.length)
      await yieldToEventLoop(hooks)
    }

    if (invalidIndexEntries > 0) {
      warnings.add(
        'invalid_entries',
        invalidIndexEntries,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'entrada de canal o usuario sin identificador válido', 'entradas de canales o usuarios sin identificador válido')}.`,
      )
    }
    if (systemMessages > 0) {
      warnings.add(
        'system_messages',
        systemMessages,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'mensaje de sistema o sin contenido (entradas, salidas, cambios de tema o borrados)', 'mensajes de sistema o sin contenido (entradas, salidas, cambios de tema o borrados)')}.`,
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
          `Se ${count === 1 ? 'atribuyó' : 'atribuyeron'} ${plural(count, 'mensaje sin autor', 'mensajes sin autor')} a una cuenta de sistema «Sistema de Slack».`,
      )
    }
    if (unknownUsers > 0) {
      warnings.add(
        'unknown_users',
        unknownUsers,
        (count) =>
          `Se ${count === 1 ? 'creó' : 'crearon'} ${plural(count, 'perfil para una persona o bot que no estaba en users.json', 'perfiles para personas o bots que no estaban en users.json')}.`,
      )
    }
    if (missingParents > 0) {
      warnings.add(
        'missing_parents',
        missingParents,
        (count) =>
          `Se ${count === 1 ? 'importó' : 'importaron'} ${plural(count, 'respuesta como mensaje normal porque su mensaje original no estaba en la exportación', 'respuestas como mensajes normales porque su mensaje original no estaba en la exportación')}.`,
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
    if (reactionFallbacks > 0) {
      warnings.add(
        'reaction_fallbacks',
        reactionFallbacks,
        (count) =>
          `Se ${count === 1 ? 'atribuyó' : 'atribuyeron'} ${plural(count, 'reacción sin lista de usuarios a la persona autora del mensaje', 'reacciones sin lista de usuarios a la persona autora del mensaje')}.`,
      )
    }
    if (filesMissingCount > 0) {
      warnings.add(
        'files_missing',
        filesMissingCount,
        (count) =>
          `No se ${count === 1 ? 'incluyó' : 'incluyeron'} ${plural(count, 'archivo porque sus binarios no estaban dentro del ZIP (la exportación estándar de Slack solo guarda enlaces)', 'archivos porque sus binarios no estaban dentro del ZIP (la exportación estándar de Slack solo guarda enlaces)')}.`,
      )
    }
    if (filesTooLargeCount > 0) {
      warnings.add(
        'files_too_large',
        filesTooLargeCount,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'archivo por superar el límite de 10 MB por archivo', 'archivos por superar el límite de 10 MB por archivo')}.`,
      )
    }
    if (filesLimitCount > 0) {
      warnings.add(
        'files_limit',
        filesLimitCount,
        (count) =>
          `Se ${count === 1 ? 'omitió' : 'omitieron'} ${plural(count, 'archivo al alcanzar el límite de 3000 archivos o 300 MB por importación', 'archivos al alcanzar el límite de 3000 archivos o 300 MB por importación')}.`,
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
      provider: 'slack',
      sourceName: workspaceName,
      workspaceName,
      users,
      channels: convertingChannels,
      threads: convertingChannels.reduce(
        (sum, channel) =>
          sum +
          new Set(channel.messages.filter((message) => message.parentKey).map((m) => m.parentKey))
            .size,
        0,
      ),
      reactions: totalReactions,
      skippedMessages: systemMessages + invalidDates + emptyMessages,
      warnings,
    }
  } finally {
    await archive.close().catch(() => undefined)
  }
}
