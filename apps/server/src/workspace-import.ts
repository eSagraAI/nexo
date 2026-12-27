import { randomUUID } from 'node:crypto'
import { promises as fs, constants as fsConstants } from 'node:fs'
import path from 'node:path'
import {
  AVATAR_MAX_BYTES,
  CUSTOM_EMOJI_MAX_BYTES,
  FILE_MAX_BYTES,
  WORKSPACE_ICON_MAX_BYTES,
} from '@nexo/shared'
import { z } from 'zod'
import { generateAgentToken, hashAgentToken } from './agents/tokens.js'
import { logWorkspaceAudit } from './audit.js'
import type { AppConfig } from './config.js'
import { type Db, get, run, tx } from './db.js'
import { HttpError } from './errors.js'
import { seedRolesForWorkspaceMembers } from './permissions.js'
import { hashPassword, pickAvatarColor } from './security.js'
import {
  EXPORT_FILE_NAME,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  IMPORT_MAX_ENTRIES,
  IMPORT_MAX_JSON_BYTES,
  IMPORT_MAX_UNCOMPRESSED_BYTES,
  IMPORT_MAX_UPLOAD_BYTES,
} from './workspace-export.js'
import { generateInviteCode } from './workspace-service.js'
import { openZipFile, type ZipArchive, ZipFormatError } from './zip.js'

const INVALID_CODE = 'INVALID_EXPORT'
const MAX_LIST_TEXT = 5_000_000

const timestampSchema = z
  .string()
  .min(1)
  .max(60)
  .refine((value) => !Number.isNaN(Date.parse(value)), 'fecha no válida')

const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, 'identificador no válido')

const nullableIdSchema = idSchema.nullable()
const nullableTimestampSchema = timestampSchema.nullable()
const shortTextSchema = z.string().max(500)
const mediumTextSchema = z.string().max(100_000)
const longTextSchema = z.string().max(MAX_LIST_TEXT)
const nullableShortTextSchema = shortTextSchema.nullable()
const emailSchema = z
  .string()
  .min(3)
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'correo no válido')
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'color no válido')
const fileKeySchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9._-]+$/, 'clave de archivo no válida')
  .refine((value) => value !== '.' && value !== '..', 'clave de archivo no válida')
const storageKeySchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9_-]+$/, 'clave de adjunto no válida')
const roleSchema = z.enum(['owner', 'admin', 'member'])
const integerSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

const imageMetaSchema = z
  .object({
    key: fileKeySchema,
    mime: z.string().min(1).max(120),
    updatedAt: timestampSchema,
  })
  .strict()
  .nullable()

const exportSchema = z
  .object({
    format: z.literal(EXPORT_FORMAT),
    version: z.literal(EXPORT_VERSION),
    exportedAt: timestampSchema,
    workspace: z
      .object({
        id: idSchema,
        name: z.string().min(2).max(60),
        slug: z
          .string()
          .min(1)
          .max(64)
          .regex(/^[a-z0-9][a-z0-9-]*$/),
        description: z.string().max(160),
        color: colorSchema,
        allowMemberChannelCreation: z.boolean(),
        createdBy: idSchema,
        createdAt: timestampSchema,
        updatedAt: timestampSchema,
        icon: imageMetaSchema,
      })
      .strict(),
    users: z.array(
      z
        .object({
          id: idSchema,
          email: emailSchema,
          name: z.string().min(1).max(60),
          title: z.string().max(80),
          bio: z.string().max(1000),
          statusEmoji: z.string().max(64),
          statusText: z.string().max(500),
          statusExpiresAt: nullableTimestampSchema,
          avatarColor: colorSchema,
          isAgent: z.boolean(),
          createdAt: timestampSchema,
          avatar: imageMetaSchema,
        })
        .strict(),
    ),
    members: z.array(
      z
        .object({
          userId: idSchema,
          role: roleSchema,
          joinedAt: timestampSchema,
          suspendedAt: nullableTimestampSchema,
          suspendedBy: nullableIdSchema,
        })
        .strict(),
    ),
    agents: z.array(
      z
        .object({
          userId: idSchema,
          description: z.string().max(5000),
          adapterName: nullableShortTextSchema,
          adapterVersion: nullableShortTextSchema,
          createdBy: nullableIdSchema,
          createdAt: timestampSchema,
          updatedAt: timestampSchema,
          testMode: z.boolean(),
          maxTurnsPerHour: integerSchema,
          maxTurnsPerDay: integerSchema,
          maxTokensPerDay: integerSchema,
          maxCostPerDayUsd: z.number().min(0).max(1_000_000),
          turnTimeoutSeconds: z.number().min(1).max(3600),
        })
        .strict(),
    ),
    agentApprovalRules: z.array(
      z
        .object({
          id: idSchema,
          agentId: idSchema,
          channelId: z.string().max(128),
          toolKind: z.string().min(1).max(100),
          policy: z.enum(['always', 'never', 'outside_test']),
          updatedAt: timestampSchema,
        })
        .strict(),
    ),
    channels: z.array(
      z
        .object({
          id: idSchema,
          name: z.string().max(100),
          description: z.string().max(2000),
          kind: z.enum(['public', 'private', 'dm']),
          dmKey: nullableShortTextSchema,
          dmGroup: z.boolean().optional(),
          dmName: nullableShortTextSchema.optional(),
          dmColor: nullableShortTextSchema.optional(),
          createdBy: idSchema,
          lastSeq: integerSchema,
          createdAt: timestampSchema,
          channelType: z.enum(['chat', 'forum']),
          postPermission: z.enum(['everyone', 'admins']),
          archivedAt: nullableTimestampSchema,
          archivedBy: nullableIdSchema,
        })
        .strict(),
    ),
    channelMembers: z.array(
      z
        .object({
          channelId: idSchema,
          userId: idSchema,
          role: roleSchema,
          lastReadSeq: integerSchema,
          joinedAt: timestampSchema,
        })
        .strict(),
    ),
    channelFavorites: z.array(
      z
        .object({
          userId: idSchema,
          channelId: idSchema,
          position: integerSchema,
          createdAt: timestampSchema,
        })
        .strict(),
    ),
    messages: z.array(
      z
        .object({
          id: idSchema,
          channelId: idSchema,
          userId: idSchema,
          parentId: nullableIdSchema,
          content: longTextSchema,
          clientMsgId: nullableShortTextSchema,
          seq: integerSchema,
          createdAt: timestampSchema,
          editedAt: nullableTimestampSchema,
          deletedAt: nullableTimestampSchema,
          embedType: nullableShortTextSchema,
          embedId: nullableShortTextSchema,
        })
        .strict(),
    ),
    reactions: z.array(
      z
        .object({
          messageId: idSchema,
          userId: idSchema,
          emoji: z.string().min(1).max(100),
          createdAt: timestampSchema,
        })
        .strict(),
    ),
    files: z.array(
      z
        .object({
          id: idSchema,
          channelId: nullableIdSchema,
          messageId: nullableIdSchema,
          uploaderId: idSchema,
          name: z.string().min(1).max(300),
          mime: z.string().min(1).max(160),
          size: integerSchema,
          storageKey: storageKeySchema,
          createdAt: timestampSchema,
        })
        .strict(),
    ),
    pinnedMessages: z.array(
      z
        .object({
          messageId: idSchema,
          channelId: idSchema,
          pinnedBy: idSchema,
          createdAt: timestampSchema,
        })
        .strict(),
    ),
    savedMessages: z.array(
      z
        .object({
          userId: idSchema,
          messageId: idSchema,
          createdAt: timestampSchema,
          tag: z.string().max(200),
          note: z.string().max(10_000),
          updatedAt: timestampSchema,
        })
        .strict(),
    ),
    customEmojis: z.array(
      z
        .object({
          id: idSchema,
          name: z.string().min(1).max(64),
          normalized: z.string().min(1).max(64),
          mime: z.string().min(1).max(120),
          size: integerSchema,
          fileKey: fileKeySchema,
          createdBy: nullableIdSchema,
          createdAt: timestampSchema,
        })
        .strict(),
    ),
    forumTopics: z.array(
      z
        .object({
          id: idSchema,
          channelId: idSchema,
          messageId: idSchema,
          title: z.string().min(1).max(300),
          state: z.enum(['open', 'resolved', 'closed']),
          tags: z.string().max(10_000),
          acceptedReplyId: nullableIdSchema,
          pinnedReplyId: nullableIdSchema,
          createdBy: idSchema,
          createdAt: timestampSchema,
          lastActivityAt: timestampSchema,
        })
        .strict(),
    ),
    forumReplyMeta: z.array(
      z
        .object({
          messageId: idSchema,
          topicId: idSchema,
          quoteMessageId: nullableIdSchema,
          createdAt: timestampSchema,
        })
        .strict(),
    ),
    forumSubscriptions: z.array(
      z
        .object({
          topicId: idSchema,
          userId: idSchema,
          mode: z.enum(['subscribed', 'muted']),
          updatedAt: timestampSchema,
        })
        .strict(),
    ),
    notes: z.array(
      z
        .object({
          id: idSchema,
          channelId: idSchema,
          scopeType: z.enum(['channel', 'topic']),
          scopeId: idSchema,
          title: z.string().max(300),
          content: longTextSchema,
          version: z.number().int().min(1),
          createdBy: idSchema,
          updatedBy: nullableIdSchema,
          createdAt: timestampSchema,
          updatedAt: timestampSchema,
        })
        .strict(),
    ),
    noteVersions: z.array(
      z
        .object({
          id: idSchema,
          noteId: idSchema,
          version: z.number().int().min(1),
          title: z.string().max(300),
          content: longTextSchema,
          authorId: idSchema,
          createdAt: timestampSchema,
        })
        .strict(),
    ),
    lists: z.array(
      z
        .object({
          id: idSchema,
          channelId: idSchema,
          title: z.string().min(1).max(300),
          description: z.string().max(2000),
          template: z.string().max(64),
          createdBy: idSchema,
          createdAt: timestampSchema,
          updatedAt: timestampSchema,
        })
        .strict(),
    ),
    listColumns: z.array(
      z
        .object({
          id: idSchema,
          listId: idSchema,
          name: z.string().min(1).max(200),
          kind: z.enum(['text', 'person', 'date', 'status', 'tag']),
          options: z.string().max(20_000),
          position: integerSchema,
          createdAt: timestampSchema,
        })
        .strict(),
    ),
    listRows: z.array(
      z
        .object({
          id: idSchema,
          listId: idSchema,
          position: integerSchema,
          dueDate: z.string().max(40).nullable(),
          createdBy: nullableIdSchema,
          createdAt: timestampSchema,
          updatedAt: timestampSchema,
        })
        .strict(),
    ),
    listCells: z.array(
      z
        .object({
          rowId: idSchema,
          columnId: idSchema,
          value: mediumTextSchema,
          updatedAt: timestampSchema,
        })
        .strict(),
    ),
    listRowComments: z.array(
      z
        .object({
          id: idSchema,
          rowId: idSchema,
          authorId: idSchema,
          content: mediumTextSchema,
          createdAt: timestampSchema,
        })
        .strict(),
    ),
  })
  .strict()

type WorkspaceExportData = z.infer<typeof exportSchema>

interface ExpectedBinary {
  archivePath: string
  relativePath: string
  kind: 'attachment' | 'avatar' | 'emoji' | 'icon'
  expectedSize: number | null
  maxBytes: number
}

function invalid(message: string): never {
  throw new HttpError(400, `La copia no es válida: ${message}`, INVALID_CODE)
}

export function isImportAvailable(db: Db): boolean {
  const users = get<{ total: number }>(db, 'SELECT COUNT(*) AS total FROM users')?.total ?? 0
  const workspaces =
    get<{ total: number }>(db, 'SELECT COUNT(*) AS total FROM workspaces')?.total ?? 0
  return Number(users) === 0 && Number(workspaces) === 0
}

function allowedUploadRelativePath(relativePath: string): boolean {
  const segments = relativePath.split('/')
  if (segments.length === 1) return /^[A-Za-z0-9_-]{1,120}$/.test(relativePath)
  if (segments.length !== 2) return false
  const [folder, file] = segments
  if (!folder || !file) return false
  if (!['avatars', 'emojis', 'workspace-icons'].includes(folder)) return false
  return /^[A-Za-z0-9._-]{1,160}$/.test(file) && file !== '.' && file !== '..'
}

function parseExportJson(raw: Buffer): WorkspaceExportData {
  if (raw.length > IMPORT_MAX_JSON_BYTES) {
    invalid('el archivo export.json es demasiado grande.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.toString('utf8')) as unknown
  } catch {
    invalid('el archivo export.json no es JSON válido.')
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    (parsed as Record<string, unknown>).format !== EXPORT_FORMAT ||
    (parsed as Record<string, unknown>).version !== EXPORT_VERSION
  ) {
    invalid('el formato o la versión de la copia no son compatibles con esta instalación.')
  }
  const result = exportSchema.safeParse(parsed)
  if (!result.success) {
    const issue = result.error.issues[0]
    const field = issue?.path?.length ? issue.path.join('.') : 'raíz'
    invalid(`el campo «${field}» no tiene el formato esperado.`)
  }
  return result.data
}

function validateRelations(data: WorkspaceExportData): ExpectedBinary[] {
  const userIds = new Set<string>()
  const emails = new Set<string>()
  for (const user of data.users) {
    if (userIds.has(user.id)) invalid('hay usuarios duplicados.')
    userIds.add(user.id)
    const email = user.email.toLowerCase()
    if (emails.has(email)) invalid('hay correos de usuario duplicados.')
    emails.add(email)
  }
  if (data.users.length === 0) invalid('no contiene usuarios.')
  if (!userIds.has(data.workspace.createdBy)) invalid('el creador del espacio no existe.')

  const channelIds = new Set<string>()
  const channelKinds = new Map<string, string>()
  for (const channel of data.channels) {
    if (channelIds.has(channel.id)) invalid('hay canales duplicados.')
    if (!userIds.has(channel.createdBy)) invalid('un canal apunta a un autor inexistente.')
    if (channel.archivedBy && !userIds.has(channel.archivedBy)) {
      invalid('un canal apunta a una persona que lo archivó y no existe.')
    }
    channelIds.add(channel.id)
    channelKinds.set(channel.id, channel.channelType)
  }

  const memberIds = new Set<string>()
  let ownerCount = 0
  for (const member of data.members) {
    if (memberIds.has(member.userId)) invalid('hay miembros duplicados.')
    if (!userIds.has(member.userId)) invalid('un miembro apunta a un usuario inexistente.')
    if (member.suspendedBy && !userIds.has(member.suspendedBy)) {
      invalid('un miembro apunta a una persona que lo suspendió y no existe.')
    }
    memberIds.add(member.userId)
    if (member.role === 'owner') ownerCount += 1
  }
  if (ownerCount === 0) invalid('el espacio no tiene ningún propietario.')

  const agentIds = new Set<string>()
  for (const agent of data.agents) {
    if (agentIds.has(agent.userId)) invalid('hay agentes duplicados.')
    const user = data.users.find((candidate) => candidate.id === agent.userId)
    if (!user?.isAgent) invalid('un agente no tiene su perfil de usuario de agente.')
    if (agent.createdBy && !userIds.has(agent.createdBy)) {
      invalid('un agente apunta a un creador inexistente.')
    }
    agentIds.add(agent.userId)
  }
  const approvalIds = new Set<string>()
  for (const rule of data.agentApprovalRules) {
    if (approvalIds.has(rule.id)) invalid('hay reglas de aprobación duplicadas.')
    if (!agentIds.has(rule.agentId))
      invalid('una regla de aprobación apunta a un agente inexistente.')
    if (rule.channelId && !channelIds.has(rule.channelId)) {
      invalid('una regla de aprobación apunta a un canal inexistente.')
    }
    approvalIds.add(rule.id)
  }

  const channelMemberKeys = new Set<string>()
  for (const membership of data.channelMembers) {
    if (!channelIds.has(membership.channelId))
      invalid('una membresía apunta a un canal inexistente.')
    if (!userIds.has(membership.userId)) invalid('una membresía apunta a un usuario inexistente.')
    const key = `${membership.channelId}:${membership.userId}`
    if (channelMemberKeys.has(key)) invalid('hay membresías de canal duplicadas.')
    channelMemberKeys.add(key)
  }
  const favoriteKeys = new Set<string>()
  for (const favorite of data.channelFavorites) {
    if (!channelIds.has(favorite.channelId)) invalid('un favorito apunta a un canal inexistente.')
    if (!userIds.has(favorite.userId)) invalid('un favorito apunta a un usuario inexistente.')
    const key = `${favorite.userId}:${favorite.channelId}`
    if (favoriteKeys.has(key)) invalid('hay favoritos duplicados.')
    favoriteKeys.add(key)
  }

  const messageMap = new Map<string, WorkspaceExportData['messages'][number]>()
  const clientKeys = new Set<string>()
  for (const message of data.messages) {
    if (messageMap.has(message.id)) invalid('hay mensajes duplicados.')
    if (!channelIds.has(message.channelId)) invalid('un mensaje apunta a un canal inexistente.')
    if (!userIds.has(message.userId)) invalid('un mensaje apunta a un autor inexistente.')
    if (message.clientMsgId) {
      const key = `${message.channelId}:${message.userId}:${message.clientMsgId}`
      if (clientKeys.has(key)) invalid('hay identificadores de mensaje duplicados.')
      clientKeys.add(key)
    }
    messageMap.set(message.id, message)
  }
  for (const message of data.messages) {
    if (!message.parentId) continue
    const parent = messageMap.get(message.parentId)
    if (!parent) invalid('un hilo apunta a un mensaje padre inexistente.')
    if (parent.channelId !== message.channelId)
      invalid('un hilo mezcla mensajes de canales distintos.')
    if (parent.id === message.id) invalid('un mensaje es padre de sí mismo.')
    const seen = new Set<string>([message.id])
    let cursor: string | null = message.parentId
    while (cursor) {
      if (seen.has(cursor)) invalid('los hilos contienen un ciclo.')
      seen.add(cursor)
      cursor = messageMap.get(cursor)?.parentId ?? null
    }
  }

  const reactionKeys = new Set<string>()
  for (const reaction of data.reactions) {
    if (!messageMap.has(reaction.messageId))
      invalid('una reacción apunta a un mensaje inexistente.')
    if (!userIds.has(reaction.userId)) invalid('una reacción apunta a un usuario inexistente.')
    const key = `${reaction.messageId}:${reaction.userId}:${reaction.emoji}`
    if (reactionKeys.has(key)) invalid('hay reacciones duplicadas.')
    reactionKeys.add(key)
  }

  const binaries = new Map<string, ExpectedBinary>()
  const addBinary = (binary: ExpectedBinary): void => {
    if (binaries.has(binary.archivePath)) {
      invalid(`hay dos archivos que usan la misma ruta «${binary.archivePath}».`)
    }
    if (binary.expectedSize !== null && binary.expectedSize > binary.maxBytes) {
      invalid('un archivo supera el tamaño máximo permitido.')
    }
    binaries.set(binary.archivePath, binary)
  }

  for (const user of data.users) {
    if (!user.avatar) continue
    addBinary({
      archivePath: `uploads/avatars/${user.avatar.key}`,
      relativePath: `avatars/${user.avatar.key}`,
      kind: 'avatar',
      expectedSize: null,
      maxBytes: AVATAR_MAX_BYTES,
    })
  }
  if (data.workspace.icon) {
    addBinary({
      archivePath: `uploads/workspace-icons/${data.workspace.icon.key}`,
      relativePath: `workspace-icons/${data.workspace.icon.key}`,
      kind: 'icon',
      expectedSize: null,
      maxBytes: WORKSPACE_ICON_MAX_BYTES,
    })
  }

  const fileIds = new Set<string>()
  const storageKeys = new Set<string>()
  for (const file of data.files) {
    if (fileIds.has(file.id)) invalid('hay adjuntos duplicados.')
    if (storageKeys.has(file.storageKey)) invalid('hay adjuntos con la misma clave de archivo.')
    fileIds.add(file.id)
    storageKeys.add(file.storageKey)
    if (!userIds.has(file.uploaderId)) invalid('un adjunto apunta a un autor inexistente.')
    if (file.channelId && !channelIds.has(file.channelId)) {
      invalid('un adjunto apunta a un canal inexistente.')
    }
    if (file.messageId) {
      const message = messageMap.get(file.messageId)
      if (!message) invalid('un adjunto apunta a un mensaje inexistente.')
      if (file.channelId && message.channelId !== file.channelId) {
        invalid('un adjunto no coincide con el canal de su mensaje.')
      }
    }
    if (file.size > FILE_MAX_BYTES) invalid('un adjunto supera el tamaño máximo permitido.')
    addBinary({
      archivePath: `uploads/${file.storageKey}`,
      relativePath: file.storageKey,
      kind: 'attachment',
      expectedSize: file.size,
      maxBytes: FILE_MAX_BYTES,
    })
  }

  const pinnedIds = new Set<string>()
  for (const pin of data.pinnedMessages) {
    if (pinnedIds.has(pin.messageId)) invalid('hay mensajes fijados duplicados.')
    const message = messageMap.get(pin.messageId)
    if (!message) invalid('un mensaje fijado no existe.')
    if (!channelIds.has(pin.channelId) || message.channelId !== pin.channelId) {
      invalid('un mensaje fijado apunta a un canal incoherente.')
    }
    if (!userIds.has(pin.pinnedBy)) invalid('un mensaje fijado apunta a un usuario inexistente.')
    pinnedIds.add(pin.messageId)
  }
  const savedKeys = new Set<string>()
  for (const saved of data.savedMessages) {
    if (!userIds.has(saved.userId)) invalid('un mensaje guardado apunta a un usuario inexistente.')
    if (!messageMap.has(saved.messageId)) invalid('un mensaje guardado no existe.')
    const key = `${saved.userId}:${saved.messageId}`
    if (savedKeys.has(key)) invalid('hay mensajes guardados duplicados.')
    savedKeys.add(key)
  }

  const emojiIds = new Set<string>()
  const emojiKeys = new Set<string>()
  for (const emoji of data.customEmojis) {
    if (emojiIds.has(emoji.id)) invalid('hay emojis duplicados.')
    if (emojiKeys.has(emoji.fileKey)) invalid('hay emojis con la misma clave de archivo.')
    emojiIds.add(emoji.id)
    emojiKeys.add(emoji.fileKey)
    if (emoji.createdBy && !userIds.has(emoji.createdBy)) {
      invalid('un emoji apunta a un usuario inexistente.')
    }
    if (emoji.size > CUSTOM_EMOJI_MAX_BYTES) invalid('un emoji supera el tamaño máximo permitido.')
    addBinary({
      archivePath: `uploads/emojis/${emoji.fileKey}`,
      relativePath: `emojis/${emoji.fileKey}`,
      kind: 'emoji',
      expectedSize: emoji.size,
      maxBytes: CUSTOM_EMOJI_MAX_BYTES,
    })
  }

  const topicIds = new Set<string>()
  const topicMessages = new Set<string>()
  for (const topic of data.forumTopics) {
    if (topicIds.has(topic.id)) invalid('hay temas de foro duplicados.')
    if (topicMessages.has(topic.messageId)) invalid('hay temas de foro con el mismo mensaje.')
    if (!channelIds.has(topic.channelId)) invalid('un tema apunta a un canal inexistente.')
    if (channelKinds.get(topic.channelId) !== 'forum') {
      invalid('un tema de foro apunta a un canal que no es un foro.')
    }
    if (!messageMap.has(topic.messageId)) invalid('un tema apunta a un mensaje inexistente.')
    if (!userIds.has(topic.createdBy)) invalid('un tema apunta a un autor inexistente.')
    for (const replyId of [topic.acceptedReplyId, topic.pinnedReplyId]) {
      if (replyId && !messageMap.has(replyId))
        invalid('un tema apunta a una respuesta inexistente.')
    }
    topicIds.add(topic.id)
    topicMessages.add(topic.messageId)
  }
  const replyMetaMessages = new Set<string>()
  for (const reply of data.forumReplyMeta) {
    if (replyMetaMessages.has(reply.messageId)) invalid('hay respuestas de foro duplicadas.')
    if (!messageMap.has(reply.messageId)) invalid('una respuesta de foro no existe.')
    if (!topicIds.has(reply.topicId)) invalid('una respuesta apunta a un tema inexistente.')
    if (reply.quoteMessageId && !messageMap.has(reply.quoteMessageId)) {
      invalid('una respuesta cita un mensaje inexistente.')
    }
    replyMetaMessages.add(reply.messageId)
  }
  const subscriptionKeys = new Set<string>()
  for (const subscription of data.forumSubscriptions) {
    if (!topicIds.has(subscription.topicId))
      invalid('una suscripción apunta a un tema inexistente.')
    if (!userIds.has(subscription.userId)) {
      invalid('una suscripción apunta a un usuario inexistente.')
    }
    const key = `${subscription.topicId}:${subscription.userId}`
    if (subscriptionKeys.has(key)) invalid('hay suscripciones duplicadas.')
    subscriptionKeys.add(key)
  }

  const noteIds = new Set<string>()
  const noteScopes = new Set<string>()
  for (const note of data.notes) {
    if (noteIds.has(note.id)) invalid('hay notas duplicadas.')
    if (!channelIds.has(note.channelId)) invalid('una nota apunta a un canal inexistente.')
    if (note.scopeType === 'channel' && !channelIds.has(note.scopeId)) {
      invalid('una nota apunta a un canal de alcance inexistente.')
    }
    if (note.scopeType === 'topic' && !topicIds.has(note.scopeId)) {
      invalid('una nota apunta a un tema de alcance inexistente.')
    }
    if (!userIds.has(note.createdBy)) invalid('una nota apunta a un autor inexistente.')
    if (note.updatedBy && !userIds.has(note.updatedBy)) {
      invalid('una nota apunta a un editor inexistente.')
    }
    const scopeKey = `${note.scopeType}:${note.scopeId}`
    if (noteScopes.has(scopeKey)) invalid('hay dos notas con el mismo alcance.')
    noteIds.add(note.id)
    noteScopes.add(scopeKey)
  }
  const noteVersionKeys = new Set<string>()
  const noteVersionIds = new Set<string>()
  for (const version of data.noteVersions) {
    if (noteVersionIds.has(version.id)) invalid('hay versiones de nota duplicadas.')
    if (!noteIds.has(version.noteId)) invalid('una versión apunta a una nota inexistente.')
    if (!userIds.has(version.authorId)) invalid('una versión apunta a un autor inexistente.')
    const key = `${version.noteId}:${version.version}`
    if (noteVersionKeys.has(key)) invalid('hay dos versiones con el mismo número en una nota.')
    noteVersionIds.add(version.id)
    noteVersionKeys.add(key)
  }

  const listIds = new Set<string>()
  for (const list of data.lists) {
    if (listIds.has(list.id)) invalid('hay listas duplicadas.')
    if (!channelIds.has(list.channelId)) invalid('una lista apunta a un canal inexistente.')
    if (!userIds.has(list.createdBy)) invalid('una lista apunta a un autor inexistente.')
    listIds.add(list.id)
  }
  const columnMap = new Map<string, WorkspaceExportData['listColumns'][number]>()
  for (const column of data.listColumns) {
    if (columnMap.has(column.id)) invalid('hay columnas de lista duplicadas.')
    if (!listIds.has(column.listId)) invalid('una columna apunta a una lista inexistente.')
    columnMap.set(column.id, column)
  }
  const rowMap = new Map<string, WorkspaceExportData['listRows'][number]>()
  for (const row of data.listRows) {
    if (rowMap.has(row.id)) invalid('hay filas de lista duplicadas.')
    if (!listIds.has(row.listId)) invalid('una fila apunta a una lista inexistente.')
    if (row.createdBy && !userIds.has(row.createdBy)) {
      invalid('una fila apunta a un creador inexistente.')
    }
    rowMap.set(row.id, row)
  }
  const cellKeys = new Set<string>()
  for (const cell of data.listCells) {
    const row = rowMap.get(cell.rowId)
    if (!row) invalid('una celda apunta a una fila inexistente.')
    const column = columnMap.get(cell.columnId)
    if (!column) invalid('una celda apunta a una columna inexistente.')
    if (row.listId !== column.listId) invalid('una celda mezcla columnas de otra lista.')
    const key = `${cell.rowId}:${cell.columnId}`
    if (cellKeys.has(key)) invalid('hay celdas de lista duplicadas.')
    cellKeys.add(key)
  }
  const commentIds = new Set<string>()
  for (const comment of data.listRowComments) {
    if (commentIds.has(comment.id)) invalid('hay comentarios de lista duplicados.')
    if (!rowMap.has(comment.rowId)) invalid('un comentario apunta a una fila inexistente.')
    if (!userIds.has(comment.authorId)) invalid('un comentario apunta a un autor inexistente.')
    commentIds.add(comment.id)
  }

  return [...binaries.values()]
}

async function validateArchiveEntries(
  archive: ZipArchive,
  binaries: ExpectedBinary[],
): Promise<void> {
  for (const entry of archive.entries) {
    if (entry.name === EXPORT_FILE_NAME) continue
    if (!entry.name.startsWith('uploads/')) {
      invalid(`contiene un archivo inesperado («${entry.name}»).`)
    }
    const relative = entry.name.slice('uploads/'.length)
    if (!allowedUploadRelativePath(relative)) {
      invalid(`contiene una ruta de archivo no permitida («${entry.name}»).`)
    }
  }
  if (archive.entries.length !== binaries.length + 1) {
    invalid('contiene archivos que no están declarados en export.json o le faltan archivos.')
  }
  for (const binary of binaries) {
    if (!archive.has(binary.archivePath)) {
      invalid(`falta el archivo «${binary.archivePath}» dentro del ZIP.`)
    }
    const entry = archive.entry(binary.archivePath)
    if (entry.uncompressedSize > binary.maxBytes) {
      invalid(`el archivo «${binary.archivePath}» supera el tamaño máximo permitido.`)
    }
    if (binary.expectedSize !== null && entry.uncompressedSize !== binary.expectedSize) {
      invalid(`el tamaño de «${binary.archivePath}» no coincide con el declarado.`)
    }
  }
}

async function extractToStage(
  archive: ZipArchive,
  binaries: ExpectedBinary[],
  stageDir: string,
): Promise<Record<string, string>> {
  const staged = new Map<string, string>()
  for (const binary of binaries) {
    let buffer: Buffer
    try {
      buffer = await archive.extract(binary.archivePath)
    } catch (error) {
      if (error instanceof ZipFormatError) invalid(error.message)
      throw error
    }
    if (buffer.length > binary.maxBytes) {
      invalid(`el archivo «${binary.archivePath}» supera el tamaño máximo permitido.`)
    }
    if (binary.expectedSize !== null && buffer.length !== binary.expectedSize) {
      invalid(`el tamaño de «${binary.archivePath}» no coincide con el declarado.`)
    }
    if (binary.kind === 'avatar' && buffer.length === 0) invalid('un avatar está vacío.')
    if (binary.kind === 'emoji' && buffer.length === 0) invalid('un emoji está vacío.')
    if (binary.kind === 'icon' && buffer.length === 0) invalid('el icono del espacio está vacío.')
    const target = path.join(stageDir, ...binary.relativePath.split('/'))
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, buffer, { flag: 'wx' })
    staged.set(binary.relativePath, target)
  }
  return Object.fromEntries(staged)
}

const importState = { inFlight: false }

export interface ImportWorkspaceInput {
  zipPath: string
  ownerName: string
  ownerEmail: string
  ownerPassword: string
}

export interface ImportWorkspaceResult {
  userId: string
  workspaceId: string
  workspaceName: string
  users: number
  channels: number
  messages: number
  files: number
}

export async function importWorkspace(
  deps: { db: Db; config: AppConfig; now: () => Date },
  input: ImportWorkspaceInput,
): Promise<ImportWorkspaceResult> {
  const { db, config, now } = deps
  if (!isImportAvailable(db)) {
    throw new HttpError(
      409,
      'Solo se puede importar en una instalación vacía, sin usuarios ni espacios.',
      'NOT_EMPTY',
    )
  }
  if (importState.inFlight) {
    throw new HttpError(409, 'Ya hay una importación en curso.', 'IMPORT_IN_PROGRESS')
  }
  importState.inFlight = true
  let stageDir: string | null = null
  const createdUploads: string[] = []
  try {
    const stat = await fs.stat(input.zipPath)
    if (stat.size > IMPORT_MAX_UPLOAD_BYTES) {
      throw new HttpError(413, 'El archivo ZIP supera el tamaño máximo permitido.', INVALID_CODE)
    }
    let archive: ZipArchive
    try {
      archive = await openZipFile(input.zipPath, {
        maxEntries: IMPORT_MAX_ENTRIES,
        maxEntryUncompressed: Math.max(IMPORT_MAX_JSON_BYTES, FILE_MAX_BYTES),
        maxTotalUncompressed: IMPORT_MAX_UNCOMPRESSED_BYTES,
      })
    } catch (error) {
      if (error instanceof ZipFormatError) invalid(error.message)
      throw error
    }
    try {
      if (!archive.has(EXPORT_FILE_NAME)) invalid('falta el archivo export.json.')
      let jsonBuffer: Buffer
      try {
        jsonBuffer = await archive.extract(EXPORT_FILE_NAME)
      } catch (error) {
        if (error instanceof ZipFormatError) invalid(error.message)
        throw error
      }
      const data = parseExportJson(jsonBuffer)
      const binaries = validateRelations(data)
      await validateArchiveEntries(archive, binaries)

      await fs.mkdir(config.dataDir, { recursive: true })
      stageDir = await fs.mkdtemp(path.join(config.dataDir, '.import-'))
      const stagedFiles = await extractToStage(archive, binaries, stageDir)

      const lowerEmail = input.ownerEmail.trim().toLowerCase()
      const matchedUser = data.users.find(
        (user) => !user.isAgent && user.email.toLowerCase() === lowerEmail,
      )
      if (!matchedUser && data.users.some((user) => user.email.toLowerCase() === lowerEmail)) {
        throw new HttpError(
          400,
          'Ese correo pertenece a un agente importado. Usa otro correo para tu cuenta de propietario.',
          INVALID_CODE,
        )
      }

      // Validamos de nuevo antes de escribir archivos, y movemos los binarios con exclusividad.
      await fs.mkdir(config.uploadsDir, { recursive: true })
      for (const binary of binaries) {
        const source = stagedFiles[binary.relativePath]
        if (!source) invalid(`falta el archivo «${binary.archivePath}» en la preparación.`)
        const destination = path.join(config.uploadsDir, ...binary.relativePath.split('/'))
        await fs.mkdir(path.dirname(destination), { recursive: true })
        try {
          await fs.copyFile(source, destination, fsConstants.COPYFILE_EXCL)
        } catch (error) {
          const code = (error as { code?: string }).code
          if (code === 'EEXIST') {
            throw new HttpError(
              409,
              'La carpeta de archivos ya contiene archivos con el mismo nombre. Vacía data/uploads antes de importar.',
              'UPLOADS_NOT_EMPTY',
            )
          }
          throw error
        }
        createdUploads.push(destination)
      }

      const nowIso = now().toISOString()
      const ownerUserId = matchedUser?.id ?? randomUUID()
      const importerName = matchedUser?.name ?? input.ownerName.trim()
      const ownerHash = hashPassword(input.ownerPassword)

      try {
        tx(db, () => {
          if (!isImportAvailable(db)) {
            throw new HttpError(
              409,
              'Solo se puede importar en una instalación vacía, sin usuarios ni espacios.',
              'NOT_EMPTY',
            )
          }
          for (const user of data.users) {
            const isOwner = user.id === ownerUserId
            const passwordHash = user.isAgent ? '' : isOwner ? ownerHash : '!imported-no-password'
            run(
              db,
              `INSERT INTO users
                 (id, email, name, title, bio, status_emoji, status_text, status_expires_at,
                  avatar_color, avatar_key, avatar_mime, avatar_updated_at, password_hash, is_agent, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              user.id,
              user.email.toLowerCase(),
              user.name,
              user.title,
              user.bio,
              user.statusEmoji,
              user.statusText,
              user.statusExpiresAt,
              user.avatarColor.toLowerCase(),
              user.avatar?.key ?? null,
              user.avatar?.mime ?? null,
              user.avatar?.updatedAt ?? null,
              passwordHash,
              user.isAgent ? 1 : 0,
              user.createdAt,
            )
          }
          if (!matchedUser) {
            run(
              db,
              `INSERT INTO users
                 (id, email, name, title, bio, status_emoji, status_text, avatar_color, password_hash, is_agent, created_at)
               VALUES (?, ?, ?, '', '', '', '', ?, ?, 0, ?)`,
              ownerUserId,
              lowerEmail,
              input.ownerName.trim(),
              pickAvatarColor(lowerEmail),
              ownerHash,
              nowIso,
            )
          }

          const inviteCode = generateInviteCode()
          run(
            db,
            `INSERT INTO workspaces
               (id, name, slug, description, invite_code, created_by, created_at, color,
                allow_member_channel_creation, icon_key, icon_mime, icon_updated_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            data.workspace.id,
            data.workspace.name,
            data.workspace.slug,
            data.workspace.description,
            inviteCode,
            data.workspace.createdBy,
            data.workspace.createdAt,
            data.workspace.color.toLowerCase(),
            data.workspace.allowMemberChannelCreation ? 1 : 0,
            data.workspace.icon?.key ?? null,
            data.workspace.icon?.mime ?? null,
            data.workspace.icon?.updatedAt ?? null,
            data.workspace.updatedAt,
          )
          run(
            db,
            `INSERT INTO workspace_invites
               (id, workspace_id, code, label, created_by, expires_at, max_uses, uses, revoked_at, revoked_by, created_at, last_used_at)
             VALUES (?, ?, ?, 'Enlace general', ?, NULL, NULL, 0, NULL, NULL, ?, NULL)`,
            randomUUID(),
            data.workspace.id,
            inviteCode,
            data.workspace.createdBy,
            nowIso,
          )

          for (const agent of data.agents) {
            const token = generateAgentToken()
            run(
              db,
              `INSERT INTO agents
                 (user_id, workspace_id, description, token_hash, adapter_name, adapter_version, created_by,
                  created_at, updated_at, test_mode, max_turns_per_hour, max_turns_per_day,
                  max_tokens_per_day, max_cost_per_day_usd, turn_timeout_seconds)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              agent.userId,
              data.workspace.id,
              agent.description,
              hashAgentToken(token),
              agent.adapterName,
              agent.adapterVersion,
              agent.createdBy,
              agent.createdAt,
              agent.updatedAt,
              agent.testMode ? 1 : 0,
              agent.maxTurnsPerHour,
              agent.maxTurnsPerDay,
              agent.maxTokensPerDay,
              agent.maxCostPerDayUsd,
              agent.turnTimeoutSeconds,
            )
          }
          for (const rule of data.agentApprovalRules) {
            run(
              db,
              `INSERT INTO agent_approval_rules
                 (id, agent_id, workspace_id, channel_id, tool_kind, policy, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              rule.id,
              rule.agentId,
              data.workspace.id,
              rule.channelId,
              rule.toolKind,
              rule.policy,
              rule.updatedAt,
            )
          }

          const importedMemberIds = new Set<string>()
          for (const member of data.members) {
            const role = member.userId === ownerUserId ? 'owner' : member.role
            run(
              db,
              `INSERT INTO workspace_members
                 (workspace_id, user_id, role, joined_at, suspended_at, suspended_by)
               VALUES (?, ?, ?, ?, ?, ?)`,
              data.workspace.id,
              member.userId,
              role,
              member.joinedAt,
              member.suspendedAt,
              member.suspendedBy,
            )
            importedMemberIds.add(member.userId)
          }
          if (!importedMemberIds.has(ownerUserId)) {
            run(
              db,
              `INSERT INTO workspace_members
                 (workspace_id, user_id, role, joined_at, suspended_at, suspended_by)
               VALUES (?, ?, 'owner', ?, NULL, NULL)`,
              data.workspace.id,
              ownerUserId,
              nowIso,
            )
          }

          for (const channel of data.channels) {
            run(
              db,
              `INSERT INTO channels
                 (id, workspace_id, name, description, kind, dm_key, dm_group, dm_name, dm_color,
                  created_by, last_seq, created_at, channel_type, post_permission, archived_at, archived_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              channel.id,
              data.workspace.id,
              channel.name,
              channel.description,
              channel.kind,
              channel.dmKey,
              channel.dmGroup ? 1 : 0,
              channel.dmName ?? '',
              channel.dmColor ?? '',
              channel.createdBy,
              channel.lastSeq,
              channel.createdAt,
              channel.channelType,
              channel.postPermission,
              channel.archivedAt,
              channel.archivedBy,
            )
          }
          for (const membership of data.channelMembers) {
            run(
              db,
              `INSERT INTO channel_members (channel_id, user_id, role, last_read_seq, joined_at)
               VALUES (?, ?, ?, ?, ?)`,
              membership.channelId,
              membership.userId,
              membership.role,
              membership.lastReadSeq,
              membership.joinedAt,
            )
          }
          seedRolesForWorkspaceMembers(db, data.workspace.id, nowIso)
          run(
            db,
            `INSERT OR IGNORE INTO channel_access_users (channel_id, user_id)
             SELECT cm.channel_id, cm.user_id FROM channel_members cm
             JOIN channels c ON c.id = cm.channel_id
             WHERE c.workspace_id = ? AND c.kind = 'private'`,
            data.workspace.id,
          )
          for (const favorite of data.channelFavorites) {
            run(
              db,
              `INSERT INTO channel_favorites (user_id, channel_id, workspace_id, position, created_at)
               VALUES (?, ?, ?, ?, ?)`,
              favorite.userId,
              favorite.channelId,
              data.workspace.id,
              favorite.position,
              favorite.createdAt,
            )
          }

          const remainingMessages = new Map(data.messages.map((message) => [message.id, message]))
          const insertedMessages = new Set<string>()
          while (remainingMessages.size > 0) {
            let progress = false
            for (const [messageId, message] of [...remainingMessages.entries()]) {
              if (message.parentId && !insertedMessages.has(message.parentId)) continue
              run(
                db,
                `INSERT INTO messages
                   (id, channel_id, workspace_id, user_id, parent_id, content, client_msg_id, seq,
                    created_at, edited_at, deleted_at, embed_type, embed_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                message.id,
                message.channelId,
                data.workspace.id,
                message.userId,
                message.parentId,
                message.content,
                message.clientMsgId,
                message.seq,
                message.createdAt,
                message.editedAt,
                message.deletedAt,
                message.embedType,
                message.embedId,
              )
              insertedMessages.add(messageId)
              remainingMessages.delete(messageId)
              progress = true
            }
            if (!progress) invalid('los hilos contienen un ciclo imposible de reconstruir.')
          }

          for (const file of data.files) {
            run(
              db,
              `INSERT INTO files
                 (id, workspace_id, channel_id, message_id, uploader_id, name, mime, size, storage_key, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              file.id,
              data.workspace.id,
              file.channelId,
              file.messageId,
              file.uploaderId,
              file.name,
              file.mime,
              file.size,
              file.storageKey,
              file.createdAt,
            )
          }
          for (const reaction of data.reactions) {
            run(
              db,
              `INSERT INTO reactions (message_id, user_id, emoji, created_at)
               VALUES (?, ?, ?, ?)`,
              reaction.messageId,
              reaction.userId,
              reaction.emoji,
              reaction.createdAt,
            )
          }
          for (const pin of data.pinnedMessages) {
            run(
              db,
              `INSERT INTO pinned_messages (message_id, channel_id, pinned_by, created_at)
               VALUES (?, ?, ?, ?)`,
              pin.messageId,
              pin.channelId,
              pin.pinnedBy,
              pin.createdAt,
            )
          }
          for (const saved of data.savedMessages) {
            run(
              db,
              `INSERT INTO saved_messages (user_id, message_id, workspace_id, created_at, tag, note, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              saved.userId,
              saved.messageId,
              data.workspace.id,
              saved.createdAt,
              saved.tag,
              saved.note,
              saved.updatedAt,
            )
          }
          for (const emoji of data.customEmojis) {
            run(
              db,
              `INSERT INTO custom_emojis
                 (id, workspace_id, name, normalized, mime, size, file_key, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              emoji.id,
              data.workspace.id,
              emoji.name,
              emoji.normalized,
              emoji.mime,
              emoji.size,
              emoji.fileKey,
              emoji.createdBy,
              emoji.createdAt,
            )
          }
          for (const topic of data.forumTopics) {
            run(
              db,
              `INSERT INTO forum_topics
                 (id, channel_id, workspace_id, message_id, title, state, tags, accepted_reply_id,
                  pinned_reply_id, created_by, created_at, last_activity_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              topic.id,
              topic.channelId,
              data.workspace.id,
              topic.messageId,
              topic.title,
              topic.state,
              topic.tags,
              topic.acceptedReplyId,
              topic.pinnedReplyId,
              topic.createdBy,
              topic.createdAt,
              topic.lastActivityAt,
            )
          }
          for (const reply of data.forumReplyMeta) {
            run(
              db,
              `INSERT INTO forum_reply_meta (message_id, topic_id, quote_message_id, created_at)
               VALUES (?, ?, ?, ?)`,
              reply.messageId,
              reply.topicId,
              reply.quoteMessageId,
              reply.createdAt,
            )
          }
          for (const subscription of data.forumSubscriptions) {
            run(
              db,
              `INSERT INTO forum_subscriptions (topic_id, user_id, mode, updated_at)
               VALUES (?, ?, ?, ?)`,
              subscription.topicId,
              subscription.userId,
              subscription.mode,
              subscription.updatedAt,
            )
          }
          for (const note of data.notes) {
            run(
              db,
              `INSERT INTO notes
                 (id, workspace_id, channel_id, scope_type, scope_id, title, content, version,
                  created_by, updated_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              note.id,
              data.workspace.id,
              note.channelId,
              note.scopeType,
              note.scopeId,
              note.title,
              note.content,
              note.version,
              note.createdBy,
              note.updatedBy,
              note.createdAt,
              note.updatedAt,
            )
          }
          for (const version of data.noteVersions) {
            run(
              db,
              `INSERT INTO note_versions (id, note_id, version, title, content, author_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              version.id,
              version.noteId,
              version.version,
              version.title,
              version.content,
              version.authorId,
              version.createdAt,
            )
          }
          for (const list of data.lists) {
            run(
              db,
              `INSERT INTO lists
                 (id, workspace_id, channel_id, title, description, template, created_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              list.id,
              data.workspace.id,
              list.channelId,
              list.title,
              list.description,
              list.template,
              list.createdBy,
              list.createdAt,
              list.updatedAt,
            )
          }
          for (const column of data.listColumns) {
            run(
              db,
              `INSERT INTO list_columns (id, list_id, name, kind, options, position, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              column.id,
              column.listId,
              column.name,
              column.kind,
              column.options,
              column.position,
              column.createdAt,
            )
          }
          for (const row of data.listRows) {
            run(
              db,
              `INSERT INTO list_rows (id, list_id, position, due_date, created_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              row.id,
              row.listId,
              row.position,
              row.dueDate,
              row.createdBy,
              row.createdAt,
              row.updatedAt,
            )
          }
          for (const cell of data.listCells) {
            run(
              db,
              `INSERT INTO list_cells (row_id, column_id, value, updated_at)
               VALUES (?, ?, ?, ?)`,
              cell.rowId,
              cell.columnId,
              cell.value,
              cell.updatedAt,
            )
          }
          for (const comment of data.listRowComments) {
            run(
              db,
              `INSERT INTO list_row_comments (id, row_id, author_id, content, created_at)
               VALUES (?, ?, ?, ?, ?)`,
              comment.id,
              comment.rowId,
              comment.authorId,
              comment.content,
              comment.createdAt,
            )
          }

          // Reconstruimos el índice de búsqueda de este espacio para incluir listas y personas.
          run(db, 'DELETE FROM search_fts WHERE workspace_id = ?', data.workspace.id)
          for (const view of [
            'search_message_documents',
            'search_topic_documents',
            'search_note_documents',
            'search_list_documents',
            'search_person_documents',
          ]) {
            run(
              db,
              `INSERT INTO search_fts SELECT * FROM ${view} WHERE workspace_id = ?`,
              data.workspace.id,
            )
          }

          logWorkspaceAudit(
            db,
            {
              workspaceId: data.workspace.id,
              actorId: ownerUserId,
              actorName: importerName,
              type: 'workspace.imported',
              summary: `Importó el espacio «${data.workspace.name}» desde una copia ZIP.`,
              data: {
                users: data.users.length + (matchedUser ? 0 : 1),
                channels: data.channels.length,
                messages: data.messages.length,
                files: data.files.length,
              },
            },
            nowIso,
          )
        })
      } catch (error) {
        for (const target of createdUploads) {
          await fs.rm(target, { force: true }).catch(() => undefined)
        }
        if (error instanceof HttpError) throw error
        throw new HttpError(
          400,
          'La copia no es válida: no se pudo reconstruir el espacio por un conflicto de datos.',
          INVALID_CODE,
        )
      }

      return {
        userId: ownerUserId,
        workspaceId: data.workspace.id,
        workspaceName: data.workspace.name,
        users: data.users.length + (matchedUser ? 0 : 1),
        channels: data.channels.length,
        messages: data.messages.length,
        files: data.files.length,
      }
    } finally {
      await archive.close().catch(() => undefined)
    }
  } finally {
    importState.inFlight = false
    if (stageDir) await fs.rm(stageDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
