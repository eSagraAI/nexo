import path from 'node:path'
import {
  FILE_MAX_BYTES,
  MESSAGE_MAX_LENGTH,
  type SourceImportProvider,
  type SourceImportWarning,
} from '@nexo/shared'

export const SOURCE_IMPORT_MAX_UPLOAD_BYTES = 512 * 1024 * 1024
export const SOURCE_IMPORT_MAX_ZIP_ENTRIES = 100_000
export const SOURCE_IMPORT_MAX_JSON_BYTES = 128 * 1024 * 1024
export const SOURCE_IMPORT_MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024
export const SOURCE_IMPORT_MAX_FILES = 3_000
export const SOURCE_IMPORT_MAX_TOTAL_FILE_BYTES = 300 * 1024 * 1024
export const SOURCE_IMPORT_MAX_JSON_FILES = 200
export const SOURCE_IMPORT_MAX_REACTION_ROWS = 50_000

export const SOURCE_IMPORT_ATTACHMENT_LIMIT_BYTES = FILE_MAX_BYTES
export const SOURCE_IMPORT_MESSAGE_LIMIT = MESSAGE_MAX_LENGTH
export const IMPORTED_PASSWORD_HASH = '!imported-no-password'

export class SourceFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SourceFormatError'
  }
}

export class SourceImportCancelledError extends Error {
  constructor() {
    super('Importación cancelada.')
    this.name = 'SourceImportCancelledError'
  }
}

export interface SourceImportUploadFile {
  diskPath: string
  originalName: string
}

export interface ParsedSourceUser {
  key: string
  name: string
  email: string | null
  title: string
  isBot: boolean
}

export interface ParsedSourceFile {
  sourceKey: string
  name: string
  mime: string
  size: number
  archivePath: string | null
  included: boolean
  skipReason: string | null
  storageKey?: string
}

export interface ParsedSourceReaction {
  emoji: string
  userKeys: string[]
}

export interface ParsedSourceMessage {
  sourceKey: string
  authorKey: string
  content: string
  createdAt: string
  editedAt: string | null
  parentKey: string | null
  reactions: ParsedSourceReaction[]
  files: ParsedSourceFile[]
}

export interface ParsedSourceChannel {
  sourceKey: string
  name: string
  kind: 'public' | 'private' | 'dm'
  /** Verdadero cuando el origen ya distingue un grupo (por ejemplo, mpims de Slack). */
  dmGroup?: boolean
  description: string
  createdAt: string
  creatorKey: string | null
  memberKeys: string[]
  messages: ParsedSourceMessage[]
}

export interface ParsedSource {
  provider: SourceImportProvider
  sourceName: string
  workspaceName: string
  users: ParsedSourceUser[]
  channels: ParsedSourceChannel[]
  threads: number
  reactions: number
  skippedMessages: number
  warnings: ImportWarnings
}

export interface ParseHooks {
  checkCancelled?: () => void
  onPhase?: (phase: 'reading' | 'converting', label: string) => void
  onProgress?: (phase: 'reading' | 'converting', processed: number, total: number) => void
  nowIso?: string
}

type WarningTemplate = (count: number) => string

export class ImportWarnings {
  private readonly entries = new Map<string, { count: number; template: WarningTemplate }>()

  add(code: string, count: number, template: WarningTemplate): void {
    if (count <= 0) return
    const existing = this.entries.get(code)
    if (existing) {
      existing.count += count
      return
    }
    this.entries.set(code, { count, template })
  }

  list(): SourceImportWarning[] {
    return [...this.entries.entries()].map(([code, entry]) => ({
      code,
      message: entry.template(entry.count),
      count: entry.count,
    }))
  }
}

export function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`
}

export function checkCancelled(hooks?: ParseHooks): void {
  hooks?.checkCancelled?.()
}

/** Cede el turno al bucle de eventos para permitir cancelar y pintar progreso. */
export async function yieldToEventLoop(hooks?: ParseHooks): Promise<void> {
  checkCancelled(hooks)
  await new Promise<void>((resolve) => setImmediate(resolve))
  checkCancelled(hooks)
}

export function sanitizeText(raw: unknown, maxLength: number): string {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\p{Cc}/gu, (char) => (char === '\n' || char === '\t' ? char : ''))
    .trim()
    .slice(0, maxLength)
}

export function sanitizeDisplayName(raw: unknown, fallback: string): string {
  const cleaned = sanitizeText(raw, 80).replace(/\s+/g, ' ').trim()
  return (cleaned || fallback).slice(0, 60)
}

export function sanitizeFileName(raw: unknown, fallback: string): string {
  const base = typeof raw === 'string' ? (raw.replace(/\\/g, '/').split('/').pop() ?? '') : ''
  const cleaned = base
    .replace(/\p{Cc}/gu, '')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 180)
  return cleaned || fallback
}

export function escapeLikeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function firstNameForMention(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? ''
  const cleaned = first.replace(/[^\p{L}\p{N}._-]/gu, '').slice(0, 40)
  return cleaned || 'usuario'
}

export function inferMime(name: string, declared?: unknown): string {
  if (typeof declared === 'string') {
    const clean = declared.trim().toLowerCase().slice(0, 120)
    if (/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(clean)) return clean
  }
  const ext = path.extname(name).toLowerCase()
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.csv': 'text/csv',
    '.json': 'application/json',
    '.zip': 'application/zip',
    '.mp3': 'audio/mpeg',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.wav': 'audio/wav',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  }
  return map[ext] ?? 'application/octet-stream'
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    })
    .replace(/&#(\d+);/g, (match, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

const SLACK_CODE_SPLIT = /(```[\s\S]*?```|`[^`\n]*`)/g

export interface SlackFormatContext {
  userName: (userId: string) => string | null
  channelName: (channelId: string) => string | null
}

function cleanChannelLabel(raw: string): string {
  const cleaned = raw.trim().replace(/^#+/, '').replace(/\s+/g, '-').slice(0, 60)
  return cleaned || 'canal'
}

function formatSlackToken(inner: string, ctx: SlackFormatContext): string {
  if (inner.startsWith('@')) {
    const [target, label] = inner.slice(1).split('|', 2)
    const name = target ? ctx.userName(target) : null
    if (name) return `@${firstNameForMention(name)}`
    const fallback = (label ?? '').replace(/^@+/, '').trim().split(/\s+/)[0]
    return `@${(fallback || 'usuario').replace(/[^\p{L}\p{N}._-]/gu, '').slice(0, 40) || 'usuario'}`
  }
  if (inner.startsWith('#')) {
    const [target, label] = inner.slice(1).split('|', 2)
    const name = target ? ctx.channelName(target) : null
    return `#${cleanChannelLabel(name ?? label ?? 'canal')}`
  }
  if (inner.startsWith('!')) {
    const [command, label] = inner.split('|', 2)
    if (label?.trim()) {
      const clean =
        label
          .trim()
          .replace(/^[@#]+/, '')
          .split(/\s+/)[0] ?? ''
      return `@${clean.replace(/[^\p{L}\p{N}._-]/gu, '').slice(0, 40) || 'grupo'}`
    }
    const base = (command ?? '').replace(/^!/, '').split('^')[0]?.trim() ?? ''
    return `@${base || 'grupo'}`
  }
  const pipe = inner.indexOf('|')
  const target = pipe >= 0 ? inner.slice(0, pipe) : inner
  const label = pipe >= 0 ? inner.slice(pipe + 1).trim() : ''
  const archive = /\/archives\/([A-Za-z0-9_-]+)(?:\/p(\d+))?/.exec(target)
  if (archive) {
    const chId = archive[1] ?? ''
    const messageDigits = archive[2]
    const channel = ctx.channelName(chId)
    if (channel) {
      return messageDigits
        ? `#${cleanChannelLabel(channel)} (mensaje)`
        : `#${cleanChannelLabel(channel)}`
    }
    if (label && !/^https?:\/\//i.test(label)) return label
    return `#${messageDigits ? 'canal (mensaje)' : 'canal'}`
  }
  if (/^https?:\/\//i.test(target)) {
    if (!label || label === target) return target
    return `${label} (${target})`
  }
  if (/^mailto:/i.test(target)) {
    const address = target.slice('mailto:'.length)
    if (!label || label === address) return address
    return `${label} (${address})`
  }
  if (target) {
    if (!label || label === target) return target
    return `${label} (${target})`
  }
  return label || inner
}

function formatSlackInline(segment: string, ctx: SlackFormatContext): string {
  const withTokens = segment.replace(/<([^>\n]+)>/g, (_match, inner: string) =>
    formatSlackToken(inner, ctx),
  )
  return withTokens.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '**$1**')
}

export function formatSlackText(raw: string, ctx: SlackFormatContext): string {
  const decoded = decodeHtmlEntities(raw)
  const parts = decoded.split(SLACK_CODE_SPLIT)
  return parts
    .map((part, index) => (index % 2 === 1 ? part : formatSlackInline(part, ctx)))
    .join('')
}

export interface DiscordFormatContext {
  userName: (userId: string) => string | null
  channelName: (channelId: string) => string | null
}

function formatDiscordToken(inner: string, ctx: DiscordFormatContext): string {
  if (inner.startsWith('@&') || inner.startsWith('@!')) {
    if (inner.startsWith('@!')) {
      const name = ctx.userName(inner.slice(2))
      return name ? `@${firstNameForMention(name)}` : '@usuario'
    }
    return '@rol'
  }
  if (inner.startsWith('@')) {
    const name = ctx.userName(inner.slice(1))
    return name ? `@${firstNameForMention(name)}` : '@usuario'
  }
  if (inner.startsWith('#')) {
    const name = ctx.channelName(inner.slice(1))
    return `#${cleanChannelLabel(name ?? 'canal')}`
  }
  const custom = /^a?:([A-Za-z0-9_+-]{2,32}):\d+$/.exec(inner)
  if (custom?.[1]) return `:${custom[1]}:`
  return inner
}

function formatDiscordInline(segment: string, ctx: DiscordFormatContext): string {
  let text = segment.replace(/<([^>\n]+)>/g, (_match, inner: string) =>
    formatDiscordToken(inner, ctx),
  )
  text = text.replace(
    /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g,
    (_match, label: string, url: string) => {
      const clean = label.trim()
      return !clean || clean === url ? url : `${clean} (${url})`
    },
  )
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '_$1_')
  return text
}

export function formatDiscordText(raw: string, ctx: DiscordFormatContext): string {
  const parts = raw.split(SLACK_CODE_SPLIT)
  return parts
    .map((part, index) => (index % 2 === 1 ? part : formatDiscordInline(part, ctx)))
    .join('')
}

const SLACK_EMOJI_NAMES: Record<string, string> = {
  '+1': '👍',
  thumbsup: '👍',
  '-1': '👎',
  thumbsdown: '👎',
  heart: '❤️',
  joy: '😂',
  laughing: '😆',
  tada: '🎉',
  eyes: '👀',
  raised_hands: '🙌',
  fire: '🔥',
  rocket: '🚀',
  clap: '👏',
  pray: '🙏',
  ok_hand: '👌',
  smile: '😄',
  slightly_smiling_face: '🙂',
  thinking_face: '🤔',
  thinking: '🤔',
  sob: '😭',
  wink: '😉',
  blush: '😊',
  star: '⭐',
  star2: '🌟',
  check: '✅',
  white_check_mark: '✅',
  heavy_check_mark: '✔️',
  x: '❌',
  warning: '⚠️',
  bulb: '💡',
  coffee: '☕',
  sparkles: '✨',
  wave: '👋',
  point_up: '☝️',
  muscle: '💪',
}

export function slackReactionEmoji(name: string): string {
  const raw = name.trim().replace(/^:+|:+$/g, '')
  if (!raw) return ''
  if (!/^[A-Za-z0-9_+-]+$/.test(raw)) return raw.slice(0, 64)
  const normalized = raw.toLowerCase().replace(/-/g, '_')
  if (SLACK_EMOJI_NAMES[normalized]) return SLACK_EMOJI_NAMES[normalized] as string
  if (SLACK_EMOJI_NAMES[raw.toLowerCase()]) return SLACK_EMOJI_NAMES[raw.toLowerCase()] as string
  return `:${raw}:`
}

export function emptyPlaceholder(files: Array<{ name: string; included: boolean }>): string {
  if (files.length === 0) return ''
  const names = files.map((file) => file.name).join(', ')
  if (files.every((file) => file.included)) return `Adjunto: ${names}`
  if (files.some((file) => file.included)) return `Adjunto: ${names}`
  return `Archivo adjunto no incluido en la exportación: ${names}`
}

export function truncateMessage(content: string): { content: string; truncated: boolean } {
  const trimmed = content.trim()
  if (trimmed.length <= SOURCE_IMPORT_MESSAGE_LIMIT) return { content: trimmed, truncated: false }
  return {
    content: `${trimmed.slice(0, SOURCE_IMPORT_MESSAGE_LIMIT - 1)}…`,
    truncated: true,
  }
}

export function uniqueStrings(values: Iterable<string>): string[] {
  return [...new Set(values)]
}

export function isoFromDate(value: unknown, fallback?: string): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value < 10_000_000_000 ? value * 1000 : value
    const date = new Date(ms)
    return Number.isNaN(date.getTime()) ? (fallback ?? null) : date.toISOString()
  }
  if (typeof value !== 'string' || !value.trim()) return fallback ?? null
  const trimmed = value.trim()
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed)
    if (!Number.isFinite(numeric) || numeric < 0) return fallback ?? null
    const ms = numeric < 10_000_000_000 ? numeric * 1000 : numeric
    const date = new Date(ms)
    return Number.isNaN(date.getTime()) ? (fallback ?? null) : date.toISOString()
  }
  const parsed = Date.parse(trimmed)
  if (Number.isNaN(parsed)) return fallback ?? null
  const date = new Date(parsed)
  // Evita fechas fuera del rango razonable de una conversación (antes de 1970 o año > 3000).
  if (date.getUTCFullYear() < 1970 || date.getUTCFullYear() > 3000) return fallback ?? null
  return date.toISOString()
}

export function stableHash(input: string): string {
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}
