export const APP_NAME = 'Nexo'
export const NEXO_VERSION = '0.3.0'
export const APP_TAGLINE = 'Conversaciones que mueven cosas.'
export const MESSAGE_MAX_LENGTH = 4000
export const FILE_MAX_BYTES = 10 * 1024 * 1024
export const MAX_FILES_PER_MESSAGE = 5
/** Límite de tamaño para vista previa de texto, Markdown y CSV. */
export const FILE_PREVIEW_TEXT_MAX_BYTES = 256 * 1024
export type FilePreviewKind =
  'image' | 'pdf' | 'video' | 'audio' | 'text' | 'markdown' | 'csv' | 'unsupported'

const PREVIEW_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
])
const PREVIEW_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/ogg'])
const PREVIEW_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/flac',
  'audio/x-flac',
])
const PREVIEW_TEXT_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'application/json',
  'application/xml',
  'text/xml',
  'text/javascript',
  'application/javascript',
])
const IMAGE_EXTENSIONS: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
}
const VIDEO_EXTENSIONS: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
}
const AUDIO_EXTENSIONS: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  wav: 'audio/wav',
  webm: 'audio/webm',
  flac: 'audio/flac',
}
function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
}
function normalizedMime(mime: string): string {
  return mime.split(';')[0]?.trim().toLowerCase() ?? ''
}
function isGenericMime(mime: string): boolean {
  return mime === '' || mime === 'application/octet-stream'
}

/** Clasifica un archivo por MIME y, si es genérico, por extensión. */
export function filePreviewKind(mime: string, name: string): FilePreviewKind {
  const clean = normalizedMime(mime)
  const ext = fileExtension(name)
  if (PREVIEW_IMAGE_MIMES.has(clean)) return 'image'
  if (clean === 'application/pdf') return 'pdf'
  if (PREVIEW_VIDEO_MIMES.has(clean)) return 'video'
  if (PREVIEW_AUDIO_MIMES.has(clean)) return 'audio'
  if (clean === 'text/csv' || clean === 'application/csv') return 'csv'
  if (clean === 'application/vnd.ms-excel' && ext === 'csv') return 'csv'
  if (clean === 'text/markdown' || clean === 'text/x-markdown') return 'markdown'
  if (PREVIEW_TEXT_MIMES.has(clean)) {
    if (ext === 'csv') return 'csv'
    if (ext === 'md' || ext === 'markdown') return 'markdown'
    return 'text'
  }
  if (!isGenericMime(clean)) return 'unsupported'
  if (ext in IMAGE_EXTENSIONS) return 'image'
  if (ext === 'pdf') return 'pdf'
  if (ext in VIDEO_EXTENSIONS) return 'video'
  if (ext in AUDIO_EXTENSIONS) return 'audio'
  if (ext === 'csv') return 'csv'
  if (ext === 'md' || ext === 'markdown') return 'markdown'
  if (['txt', 'log', 'json', 'xml', 'js', 'ts', 'css', 'html'].includes(ext)) return 'text'
  return 'unsupported'
}

export function isTextPreviewKind(kind: FilePreviewKind): boolean {
  return kind === 'text' || kind === 'markdown' || kind === 'csv'
}

export function isFilePreviewTooLarge(kind: FilePreviewKind, size: number): boolean {
  return isTextPreviewKind(kind) && size > FILE_PREVIEW_TEXT_MAX_BYTES
}

/** Indica si el archivo se puede servir inline con un MIME seguro. */
export function isFilePreviewInline(kind: FilePreviewKind, size: number): boolean {
  return kind !== 'unsupported' && !isFilePreviewTooLarge(kind, size)
}

/** MIME con el que se sirve un archivo inline; nunca HTML ni SVG. */
export function filePreviewContentType(mime: string, name: string): string {
  const kind = filePreviewKind(mime, name)
  const clean = normalizedMime(mime)
  const ext = fileExtension(name)
  if (kind === 'image') {
    return PREVIEW_IMAGE_MIMES.has(clean)
      ? clean
      : (IMAGE_EXTENSIONS[ext] ?? 'application/octet-stream')
  }
  if (kind === 'pdf') return 'application/pdf'
  if (kind === 'video') {
    return PREVIEW_VIDEO_MIMES.has(clean)
      ? clean
      : (VIDEO_EXTENSIONS[ext] ?? 'application/octet-stream')
  }
  if (kind === 'audio') {
    return PREVIEW_AUDIO_MIMES.has(clean)
      ? clean === 'audio/x-wav'
        ? 'audio/wav'
        : clean === 'audio/x-flac'
          ? 'audio/flac'
          : clean
      : (AUDIO_EXTENSIONS[ext] ?? 'application/octet-stream')
  }
  if (kind === 'csv') return 'text/csv; charset=utf-8'
  if (kind === 'text' || kind === 'markdown') return 'text/plain; charset=utf-8'
  return 'application/octet-stream'
}
/** Tope de participantes por llamada en malla WebRTC (sin servidor de medios). */
export const CALL_MAX_PARTICIPANTS = 6
export const SAVED_TAG_MAX_LENGTH = 40
export const SAVED_NOTE_MAX_LENGTH = 200
export const DM_GROUP_MAX_MEMBERS = 20
export const DM_NAME_MAX_LENGTH = 60
export const DM_GROUP_COLORS = [
  '#2f8f7a',
  '#3b6fb6',
  '#7a5ab5',
  '#b65a7a',
  '#c07a2c',
  '#4a8a3c',
  '#2f7f9e',
  '#8a5a3a',
] as const
export const SEARCH_MAX_RESULTS_PER_TYPE = 10
export const AUTOMATION_MAX_RUNS_PER_MINUTE = 10
export const AUTOMATION_MAX_CHAIN_DEPTH = 5
export const AUTOMATION_MAX_ACTIONS = 8
export const AUTOMATION_NAME_MAX_LENGTH = 80
export const AUTOMATION_DESCRIPTION_MAX_LENGTH = 300
export const NOTIFICATION_KEYWORDS_MAX = 30
export const NOTIFICATION_KEYWORD_MAX_LENGTH = 60
export const USER_BIO_MAX_LENGTH = 160
export const STATUS_TEXT_MAX_LENGTH = 60
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024
export const WORKSPACE_ICON_MAX_BYTES = 1024 * 1024
export const CUSTOM_EMOJI_MAX_BYTES = 128 * 1024
export const CUSTOM_EMOJI_MAX_PER_WORKSPACE = 100
export const CUSTOM_EMOJI_NAME_MAX_LENGTH = 32
export const INVITE_MAX_USES_LIMIT = 10_000
export const DEFAULT_WORKSPACE_COLOR = '#2f8f7a'

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '🙌'] as const

export const EMOJI_CHOICES = [
  '👍',
  '👏',
  '🙌',
  '🔥',
  '🎉',
  '💡',
  '✅',
  '👀',
  '🚀',
  '❤️',
  '😂',
  '🤔',
  '😅',
  '😍',
  '🙏',
  '💪',
  '✨',
  '📌',
  '☕',
  '🍀',
] as const

export type WorkspaceRole = 'owner' | 'admin' | 'member'

/** Permisos del espacio que se pueden asignar a un rol propio o base. */
export type WorkspacePermissionKey =
  | 'manageChannels'
  | 'manageMembers'
  | 'removeMembers'
  | 'createInvites'
  | 'manageAgents'
  | 'moderateMessages'
  | 'viewAudit'
  | 'useCalls'

export interface WorkspacePermissionDefinition {
  key: WorkspacePermissionKey
  label: string
  description: string
  group: 'organizacion' | 'contenido' | 'seguridad'
}

export const WORKSPACE_PERMISSIONS: readonly WorkspacePermissionDefinition[] = [
  {
    key: 'manageChannels',
    label: 'Gestionar canales',
    description: 'Crear, archivar, desarchivar y configurar canales y foros.',
    group: 'organizacion',
  },
  {
    key: 'manageMembers',
    label: 'Gestionar miembros',
    description: 'Suspender y reactivar a personas del espacio.',
    group: 'organizacion',
  },
  {
    key: 'removeMembers',
    label: 'Expulsar miembros',
    description: 'Expulsar a personas del espacio, salvo al propietario y a administradores.',
    group: 'organizacion',
  },
  {
    key: 'createInvites',
    label: 'Crear invitaciones',
    description: 'Crear, ver y revocar enlaces de invitación del espacio.',
    group: 'organizacion',
  },
  {
    key: 'manageAgents',
    label: 'Gestionar agentes',
    description: 'Crear y editar agentes, sus canales y sus tokens.',
    group: 'contenido',
  },
  {
    key: 'moderateMessages',
    label: 'Moderar mensajes',
    description: 'Eliminar mensajes ajenos y moderar foros y temas.',
    group: 'contenido',
  },
  {
    key: 'viewAudit',
    label: 'Ver auditoría',
    description: 'Consultar el registro de acciones administrativas del espacio.',
    group: 'seguridad',
  },
  {
    key: 'useCalls',
    label: 'Usar llamadas',
    description: 'Iniciar y unirse a llamadas de voz y vídeo en canales y mensajes directos.',
    group: 'seguridad',
  },
] as const

export const WORKSPACE_PERMISSION_KEYS: readonly WorkspacePermissionKey[] =
  WORKSPACE_PERMISSIONS.map((permission) => permission.key)

/** Permisos que se pueden configurar en un canal. */
export type ChannelPermissionKey = 'write' | 'react' | 'openThreads' | 'invite' | 'manageChannel'

export interface ChannelPermissionDefinition {
  key: ChannelPermissionKey
  label: string
  description: string
  inheritedLabel: string
}

export const CHANNEL_PERMISSIONS: readonly ChannelPermissionDefinition[] = [
  {
    key: 'write',
    label: 'Escribir',
    description: 'Enviar mensajes y archivos en el canal.',
    inheritedLabel: 'Cualquier miembro con acceso al canal',
  },
  {
    key: 'react',
    label: 'Reaccionar',
    description: 'Añadir y quitar reacciones en los mensajes.',
    inheritedLabel: 'Cualquier miembro con acceso al canal',
  },
  {
    key: 'openThreads',
    label: 'Abrir hilos',
    description: 'Responder en hilos y crear temas en foros.',
    inheritedLabel: 'Cualquier miembro con acceso al canal',
  },
  {
    key: 'invite',
    label: 'Invitar',
    description: 'Añadir personas al canal.',
    inheritedLabel: 'Cualquier miembro con acceso al canal',
  },
  {
    key: 'manageChannel',
    label: 'Gestionar el canal',
    description: 'Archivar, cambiar la privacidad, los permisos y quitar personas.',
    inheritedLabel: 'Propietario, administradores y quien gestiona canales',
  },
] as const

export const CHANNEL_PERMISSION_KEYS: readonly ChannelPermissionKey[] = CHANNEL_PERMISSIONS.map(
  (permission) => permission.key,
)

export interface ChannelPermissionRule {
  roleIds: string[]
  userIds: string[]
}

export type ChannelPermissionOverrides = Partial<
  Record<ChannelPermissionKey, ChannelPermissionRule>
>

export interface WorkspaceRoleInfo {
  id: string
  workspaceId: string
  name: string
  color: string
  permissions: WorkspacePermissionKey[]
  builtin: boolean
  /** Rol base al que corresponde: owner, admin o member; null en roles propios. */
  builtinKey: WorkspaceRole | null
  createdAt: string
  updatedAt: string
}

export type ChannelKind = 'public' | 'private' | 'dm'
export type ChannelType = 'chat' | 'forum'
export type ForumPostPermission = 'everyone' | 'moderators'
export type ForumTopicState = 'open' | 'resolved' | 'closed'
export type ForumSort = 'activity' | 'newest'
export type ForumSubscriptionMode = 'subscribed' | 'muted'
export type MessageStatus = 'sending' | 'sent' | 'failed'

export type ThemePreference = 'system' | 'light' | 'dark' | 'contrast' | 'nexo'
export type ResolvedTheme = Exclude<ThemePreference, 'system'>
export type AccentPreference = 'coral' | 'forest' | 'gold' | 'violet'
export type DensityPreference = 'comfortable' | 'compact'
export type ChatFontSize = 'small' | 'medium' | 'large'

export interface AppearancePreferences {
  theme: ThemePreference
  accent: AccentPreference
  density: DensityPreference
  chatFontSize: ChatFontSize
}

export const DEFAULT_APPEARANCE: AppearancePreferences = {
  theme: 'system',
  accent: 'coral',
  density: 'comfortable',
  chatFontSize: 'medium',
}

export interface User {
  id: string
  name: string
  email: string
  title: string
  bio: string
  statusEmoji: string
  statusText: string
  statusExpiresAt: string | null
  avatarColor: string
  avatarUrl: string | null
  isAgent: boolean
  dndUntil: string | null
  appearance: AppearancePreferences
  createdAt: string
}

export interface UserSummary {
  id: string
  name: string
  title: string
  bio: string
  statusEmoji: string
  statusText: string
  statusExpiresAt: string | null
  avatarColor: string
  avatarUrl: string | null
  isAgent: boolean
  dndUntil: string | null
}

export interface WorkspaceSummary {
  id: string
  name: string
  slug: string
  description: string
  role: WorkspaceRole
  memberCount: number
  unreadCount: number
  hasUnreadMentions: boolean
  color: string
  iconUrl: string | null
}

export interface AgentProfile {
  description: string
  adapterName: string | null
  adapterVersion: string | null
}

export interface WorkspaceMember extends UserSummary {
  email: string
  role: WorkspaceRole
  /** IDs de todos los roles asignados: el rol base y los roles propios. */
  roleIds: string[]
  joinedAt: string
  agent: AgentProfile | null
}

export interface WorkspaceInfo {
  id: string
  name: string
  slug: string
  description: string
  inviteCode: string
  color: string
  iconUrl: string | null
  allowMemberChannelCreation: boolean
  createdAt: string
  updatedAt: string
}

export interface ChannelSummary {
  id: string
  workspaceId: string
  name: string
  description: string
  kind: ChannelKind
  channelType: ChannelType
  postPermission: ForumPostPermission
  /** Color propio del canal; vacío si no se eligió ninguno. */
  color: string
  createdBy: string
  createdAt: string
  archived: boolean
  archivedAt: string | null
  isMember: boolean
  memberIds: string[]
  memberCount: number
  pinnedCount: number
  lastSeq: number
  lastReadSeq: number
  unreadCount: number
  /** Hay menciones personales o avisos @aquí/@canal sin leer en un canal que las permite. */
  hasUnreadMentions: boolean
  firstUnreadSeq: number | null
  dmUserId: string | null
  dmUser: UserSummary | null
  /** Verdadero en mensajes directos de grupo (3 o más personas). */
  dmGroup?: boolean
  /** Color propio del grupo; null en canales y DM 1:1. */
  dmColor?: string | null
  /** Nombre personalizado del grupo; null si se genera a partir de los miembros. */
  dmName?: string | null
  /** Persona que administra el grupo (puede quitar miembros). */
  dmOwnerId?: string | null
  /** Permisos del canal sobrescritos; si falta una clave, hereda el valor del espacio. */
  permissionOverrides?: ChannelPermissionOverrides
  /** Roles con acceso directo cuando el canal es privado. */
  accessRoleIds?: string[]
  /** Personas con acceso directo cuando el canal es privado. */
  accessUserIds?: string[]
  /** Permisos efectivos de quien consulta en este canal. */
  myPermissions?: Record<ChannelPermissionKey, boolean>
  lastMessagePreview: string | null
  lastMessageAt: string | null
  lastMessageAuthorId: string | null
}

export interface DraftSummary {
  channelId: string
  threadId: string | null
  preview: string
  updatedAt: string
}

export interface Draft {
  channelId: string
  threadId: string | null
  content: string
  updatedAt: string
}

export interface Attachment {
  id: string
  name: string
  mime: string
  size: number
  url: string
}

export interface ReactionGroup {
  emoji: string
  count: number
  userIds: string[]
  reacted: boolean
}

export interface Message {
  id: string
  channelId: string
  workspaceId: string
  author: UserSummary
  content: string
  createdAt: string
  editedAt: string | null
  deletedAt: string | null
  parentId: string | null
  clientMsgId: string | null
  seq: number
  attachments: Attachment[]
  reactions: ReactionGroup[]
  replyCount: number
  lastReplyAt: string | null
  pinned: boolean
  saved: boolean
  savedTag?: string
  savedNote?: string
  linkPreviews: LinkPreview[]
  embed: MessageEmbed | null
  status?: MessageStatus
}

export type NoteScopeType = 'channel' | 'topic'
export type NoteBlockType =
  | 'heading1'
  | 'heading2'
  | 'paragraph'
  | 'todo'
  | 'bullet'
  | 'numbered'
  | 'code'
  | 'quote'
  | 'image'
  | 'link'
  | 'table'

export interface NoteBlock {
  id: string
  type: NoteBlockType
  text: string
  checked?: boolean
  url?: string
  rows?: string[][]
}

export interface NoteDocument {
  blocks: NoteBlock[]
}

export interface Note {
  id: string
  workspaceId: string
  channelId: string
  scopeType: NoteScopeType
  scopeId: string
  title: string
  document: NoteDocument
  version: number
  createdBy: UserSummary
  updatedBy: UserSummary | null
  createdAt: string
  updatedAt: string
}

export interface NoteSummary {
  id: string
  workspaceId: string
  channelId: string
  scopeType: NoteScopeType
  scopeId: string
  title: string
  excerpt: string
  blockCount: number
  version: number
  updatedAt: string
  updatedBy: UserSummary | null
}

export interface NoteVersionSummary {
  id: string
  noteId: string
  version: number
  title: string
  author: UserSummary
  blockCount: number
  createdAt: string
}

export interface NoteVersion extends NoteVersionSummary {
  document: NoteDocument
}

export interface NoteCursor {
  blockId: string
  offset: number
}

export interface NotePresence {
  noteId: string
  channelId: string
  userId: string
  name: string
  avatarColor: string
  cursor: NoteCursor | null
  editing: boolean
  active: boolean
}

export type ClientNoteOp =
  | { type: 'edit'; blockId: string; baseText: string; text: string }
  | { type: 'insert'; afterId: string | null; block: NoteBlock }
  | { type: 'set'; block: NoteBlock }
  | { type: 'delete'; blockId: string }

export type ServerNoteOp =
  | { type: 'edit'; blockId: string; text: string }
  | { type: 'insert'; afterId: string | null; block: NoteBlock }
  | { type: 'set'; block: NoteBlock }
  | { type: 'delete'; blockId: string }

export type ListColumnKind = 'text' | 'person' | 'date' | 'status' | 'tag'
export type ListTemplateId = 'blank' | 'tasks' | 'project' | 'meeting'

export interface ListTemplateColumn {
  name: string
  kind: ListColumnKind
  options?: string[]
}

export interface ListTemplate {
  id: ListTemplateId
  name: string
  description: string
  columns: ListTemplateColumn[]
}

export const LIST_TEMPLATES: ListTemplate[] = [
  {
    id: 'blank',
    name: 'Lista en blanco',
    description: 'Una columna de texto para empezar a tu manera.',
    columns: [{ name: 'Elemento', kind: 'text' }],
  },
  {
    id: 'tasks',
    name: 'Tareas',
    description: 'Tarea, estado, persona, vencimiento y etiqueta.',
    columns: [
      { name: 'Tarea', kind: 'text' },
      { name: 'Estado', kind: 'status', options: ['Pendiente', 'En curso', 'Hecho'] },
      { name: 'Persona', kind: 'person' },
      { name: 'Vencimiento', kind: 'date' },
      { name: 'Etiqueta', kind: 'tag', options: ['Alta', 'Media', 'Baja'] },
    ],
  },
  {
    id: 'project',
    name: 'Proyecto',
    description: 'Entregables con responsable, fechas y prioridad.',
    columns: [
      { name: 'Entregable', kind: 'text' },
      {
        name: 'Estado',
        kind: 'status',
        options: ['Planificado', 'En curso', 'Bloqueado', 'Hecho'],
      },
      { name: 'Responsable', kind: 'person' },
      { name: 'Inicio', kind: 'date' },
      { name: 'Fin', kind: 'date' },
      { name: 'Prioridad', kind: 'tag', options: ['Alta', 'Media', 'Baja'] },
    ],
  },
  {
    id: 'meeting',
    name: 'Reunión',
    description: 'Temas pendientes con responsable y fecha.',
    columns: [
      { name: 'Tema', kind: 'text' },
      { name: 'Responsable', kind: 'person' },
      { name: 'Fecha', kind: 'date' },
      { name: 'Estado', kind: 'status', options: ['Por hacer', 'En curso', 'Hecho'] },
    ],
  },
]

export interface ListColumn {
  id: string
  listId: string
  name: string
  kind: ListColumnKind
  options: string[]
  position: number
  createdAt: string
}

export interface ListSummary {
  id: string
  workspaceId: string
  channelId: string
  title: string
  description: string
  template: ListTemplateId
  createdBy: UserSummary | null
  createdAt: string
  updatedAt: string
  rowCount: number
  columnCount: number
}

export interface ListRow {
  id: string
  listId: string
  position: number
  dueDate: string | null
  cells: Record<string, string>
  commentCount: number
  createdBy: UserSummary | null
  createdAt: string
  updatedAt: string
}

export interface ListDetail {
  list: ListSummary
  columns: ListColumn[]
  rows: ListRow[]
  totalRows: number
  filtered: boolean
}

export interface ListRowComment {
  id: string
  rowId: string
  author: UserSummary
  content: string
  createdAt: string
}

export interface ListsResponse {
  lists: ListSummary[]
}

export interface ChannelAssets {
  channelNote: NoteSummary | null
  topicNote: NoteSummary | null
  lists: ListSummary[]
}

export type ScheduledMessageStatus = 'pending' | 'sent' | 'cancelled' | 'failed'

export interface ScheduledMessage {
  id: string
  workspaceId: string
  channelId: string
  parentId: string | null
  content: string
  embedType: 'note' | 'list' | null
  embedId: string | null
  scheduledFor: string
  status: ScheduledMessageStatus
  error: string | null
  sentMessageId: string | null
  createdAt: string
  sentAt: string | null
  cancelledAt: string | null
  channel: ChannelRef
}

export type ReminderStatus = 'pending' | 'sent' | 'cancelled'

export interface Reminder {
  id: string
  workspaceId: string
  channelId: string
  messageId: string
  remindAt: string
  status: ReminderStatus
  createdAt: string
  sentAt: string | null
  cancelledAt: string | null
  channel: ChannelRef
  message: {
    id: string
    content: string
    authorName: string
    parentId: string | null
    seq: number
  } | null
}

export interface ChannelRef {
  id: string
  name: string
  kind: ChannelKind
  channelType: ChannelType
  dmUserId: string | null
  dmGroup?: boolean
  dmColor?: string | null
}

export interface LinkPreview {
  type: 'note' | 'list' | 'topic' | 'message'
  id: string
  title: string
  subtitle: string
  url: string
  excerpt?: string
}

export interface MessageEmbedNote {
  type: 'note'
  id: string
  title: string
  subtitle: string
  url: string
  excerpt: string
  blockCount: number
  updatedAt: string
  updatedByName: string
}

export interface MessageEmbedList {
  type: 'list'
  id: string
  title: string
  subtitle: string
  url: string
  columns: Array<{ id: string; name: string; kind: ListColumnKind }>
  rows: string[][]
  rowCount: number
}

export type MessageEmbed = MessageEmbedNote | MessageEmbedList

export interface ThreadResponse {
  parent: Message
  replies: Message[]
}

export interface ChannelMessagesResponse {
  messages: Message[]
  hasMore: boolean
}

export interface BootstrapResponse {
  workspace: WorkspaceInfo
  channels: ChannelSummary[]
  dms: ChannelSummary[]
  discover: ChannelSummary[]
  members: WorkspaceMember[]
  roles: WorkspaceRoleInfo[]
  /** Permisos efectivos de quien consulta en el espacio. */
  myPermissions: WorkspacePermissionKey[]
  onlineUserIds: string[]
  favorites: string[]
  emojis: CustomEmoji[]
  drafts: DraftSummary[]
}

export interface MeResponse {
  user: User
  workspaces: WorkspaceSummary[]
}

export interface InviteInfo {
  workspaceId: string
  workspaceName: string
  description: string
  memberCount: number
  inviteCode: string
  /** Enlace absoluto si NEXO_PUBLIC_URL está configurado; null en caso contrario. */
  inviteUrl: string | null
  expiresAt: string | null
  maxUses: number | null
  uses: number
  label: string
}

export interface ClientConfigResponse {
  publicUrl: string | null
}

export type BackupRunKind = 'manual' | 'automatic'
export type BackupRunStatus = 'success' | 'error'

export interface BackupRunInfo {
  id: string
  kind: BackupRunKind
  status: BackupRunStatus
  backupName: string | null
  createdAt: string
  durationMs: number
  sizeBytes: number
  error: string | null
  triggeredByName: string
}

export interface BackupStatusResponse {
  last: BackupRunInfo | null
  runs: BackupRunInfo[]
  config: {
    directory: string
    intervalHours: number
    keep: number
    automatic: boolean
  }
}

export interface ImportAvailabilityResponse {
  available: boolean
}

export type SourceImportProvider = 'slack' | 'discord'

export interface SourceImportWarning {
  code: string
  message: string
  count: number
}

export interface SourceImportFileSample {
  name: string
  size: number | null
  included: boolean
  reason: string | null
}

export interface SourceImportAnalysis {
  provider: SourceImportProvider
  sourceName: string
  workspaceName: string
  users: number
  channels: number
  messages: number
  threads: number
  reactions: number
  files: number
  filesReferenced: number
  filesSkipped: number
  skippedMessages: number
  fileSamples: SourceImportFileSample[]
  warnings: SourceImportWarning[]
}

export type SourceImportPhase =
  'queued' | 'reading' | 'converting' | 'files' | 'saving' | 'done' | 'cancelled'

export interface SourceImportProgress {
  phase: SourceImportPhase
  label: string
  processed: number
  total: number
  percent: number
}

export interface SourceImportResult {
  provider: SourceImportProvider
  workspaceId: string
  workspaceName: string
  users: number
  usersCreated: number
  channels: number
  messages: number
  threads: number
  reactions: number
  files: number
  filesSkipped: number
  skippedMessages: number
  warnings: SourceImportWarning[]
}

export interface SourceImportJobStatus {
  jobId: string
  provider: SourceImportProvider
  scope: 'empty' | 'workspace'
  status: 'ready' | 'running' | 'completed' | 'failed' | 'cancelled'
  analysis: SourceImportAnalysis
  progress: SourceImportProgress
  result?: SourceImportResult
  error?: string
}

export interface StartSourceImportResponse {
  result: SourceImportResult
  auth?: AuthResponse
}

export type InviteStatus = 'active' | 'expired' | 'used_up' | 'revoked'

export interface WorkspaceInvite {
  id: string
  workspaceId: string
  code: string
  label: string
  createdBy: string | null
  createdByName: string
  expiresAt: string | null
  maxUses: number | null
  uses: number
  revokedAt: string | null
  revokedByName: string | null
  createdAt: string
  lastUsedAt: string | null
  status: InviteStatus
}

export interface AdminMember extends WorkspaceMember {
  suspendedAt: string | null
  online: boolean
}

export interface WorkspaceAuditEntry {
  id: string
  workspaceId: string
  actorId: string | null
  actorName: string
  type: string
  summary: string
  data: Record<string, unknown> | null
  createdAt: string
}

export interface CustomEmoji {
  id: string
  name: string
  url: string
  createdAt: string
}

export interface AdminOverviewResponse {
  workspace: WorkspaceInfo
  members: AdminMember[]
  roles: WorkspaceRoleInfo[]
  myPermissions: WorkspacePermissionKey[]
  invites: WorkspaceInvite[]
  emojis: CustomEmoji[]
  channels: ChannelSummary[]
  audit: WorkspaceAuditEntry[]
  onlineUserIds: string[]
}

export type SearchContentType = 'message' | 'topic' | 'note' | 'list' | 'person'

export interface SearchTextPart {
  text: string
  match: boolean
}

interface SearchResultBase {
  id: string
  type: SearchContentType
  title: string
  titleParts: SearchTextPart[]
  snippet: string
  snippetParts: SearchTextPart[]
  author: UserSummary | null
  channel: ActivityChannel | null
  createdAt: string
  updatedAt: string
}

export interface SearchMessageResult extends SearchResultBase {
  type: 'message'
  messageId: string
  parentId: string | null
  seq: number
  channel: ActivityChannel
  author: UserSummary
}

export interface SearchTopicResult extends SearchResultBase {
  type: 'topic'
  topicId: string
  messageId: string
  channel: ActivityChannel
  author: UserSummary
}

export interface SearchNoteResult extends SearchResultBase {
  type: 'note'
  noteId: string
  channel: ActivityChannel
  author: UserSummary | null
}

export interface SearchListResult extends SearchResultBase {
  type: 'list'
  listId: string
  channel: ActivityChannel
  author: UserSummary | null
}

export interface SearchPersonResult extends SearchResultBase {
  type: 'person'
  userId: string
  user: UserSummary
  channel: null
  author: null
}

export type SearchResult =
  SearchMessageResult | SearchTopicResult | SearchNoteResult | SearchListResult | SearchPersonResult

export interface SearchResponse {
  results: SearchResult[]
  counts: Record<SearchContentType, number>
  total: number
  tookMs: number
}

export interface MessageDetailResponse {
  message: Message
  channel: ActivityChannel
}

export type ActivityKind = 'mention' | 'thread' | 'unread'

export interface ActivityChannel {
  id: string
  name: string
  kind: ChannelKind
  channelType: ChannelType
  dmUserId: string | null
  dmGroup?: boolean
  dmColor?: string | null
}

export interface ActivityItem {
  id: string
  kind: ActivityKind
  channel: ActivityChannel
  message: Message
  parent: Message | null
  read: boolean
}

export interface ActivityResponse {
  items: ActivityItem[]
  counts: {
    mentions: number
    threads: number
    unread: number
  }
}

export type NotificationKind = 'mention' | 'thread' | 'keyword' | 'channel' | 'dm'
export type NotificationMode = 'all' | 'mentions' | 'none'
export type NotificationOverrideMode = 'all' | 'mentions' | 'muted'
export type NotificationScopeType = 'channel' | 'topic'
export type NotificationBroadcast = 'here' | 'channel'
export type QuietDay = 1 | 2 | 3 | 4 | 5 | 6 | 7

/** Días ISO de la semana (1 = lunes … 7 = domingo). */
export const QUIET_DAYS: QuietDay[] = [1, 2, 3, 4, 5, 6, 7]

/** Detecta @aquí / @canal (y sus variantes sin tilde o en inglés) en un mensaje. */
export function detectBroadcastMention(content: string): NotificationBroadcast | null {
  if (/(?:^|[^\p{L}\p{N}_@])@(?:canal|channel)(?![\p{L}\p{N}_])/iu.test(content)) {
    return 'channel'
  }
  if (/(?:^|[^\p{L}\p{N}_@])@(?:aquí|aqui)(?![\p{L}\p{N}_])/iu.test(content)) {
    return 'here'
  }
  return null
}

export interface NotificationPreferences {
  mode: NotificationMode
  quietEnabled: boolean
  quietStart: string
  quietEnd: string
  quietDays: QuietDay[]
  timezone: string
  soundEnabled: boolean
  mutedAgentIds: string[]
  dndUntil: string | null
  dndActive: boolean
  quietActive: boolean
}

export interface NotificationOverride {
  scopeType: NotificationScopeType
  scopeId: string
  mode: NotificationOverrideMode
}

export interface NotificationItem {
  id: string
  kind: NotificationKind
  channel: ActivityChannel | null
  message: Message | null
  messageId: string | null
  parentId: string | null
  seq: number | null
  authorName: string
  snippet: string
  keyword: string | null
  /** '@aquí' o '@canal' cuando el aviso es una mención amplia. */
  broadcast: NotificationBroadcast | null
  createdAt: string
  read: boolean
}

export interface NotificationCounts {
  all: number
  mentions: number
  threads: number
  other: number
  unread: number
}

export interface NotificationsOverviewResponse {
  preferences: NotificationPreferences
  keywords: string[]
  overrides: NotificationOverride[]
  notifications: NotificationItem[]
  counts: NotificationCounts
  serverTime: string
}

export interface NotificationSummaryChannel {
  channelId: string | null
  channelName: string
  count: number
  unread: number
  latestSnippet: string
  latestAt: string
}

export interface NotificationSummaryResponse {
  since: string
  total: number
  unread: number
  kinds: {
    mentions: number
    threads: number
    other: number
  }
  channels: NotificationSummaryChannel[]
  systemAllowed: boolean
}

export interface DndResponse {
  user: User
  dndUntil: string | null
}

export interface SavedMessage {
  message: Message
  channel: ActivityChannel
  tag: string
  note: string
  savedAt: string
}

export interface SavedMessagesResponse {
  items: SavedMessage[]
  tags: string[]
}

export interface PinnedMessagesResponse {
  messages: Message[]
}

export type AutomationTriggerType =
  | 'message'
  | 'forum_topic'
  | 'forum_reply'
  | 'list_row_added'
  | 'list_row_updated'
  | 'schedule_once'
  | 'schedule_daily'

export type AutomationActionType =
  'send_message' | 'create_list_row' | 'create_forum_topic' | 'notify_person' | 'mention_agent'

export type AutomationRunStatus = 'success' | 'partial' | 'failed' | 'skipped'
export type AutomationStepStatus = 'success' | 'failed' | 'skipped'

export interface AutomationTriggerConfig {
  channelId?: string | null
  contains?: string
  authorId?: string | null
  tag?: string
  listId?: string | null
  at?: string
  time?: string
  timezone?: string
}

export interface AutomationActionConfig {
  channelId?: string
  listId?: string
  forumChannelId?: string
  userId?: string
  agentId?: string
  text?: string
  title?: string
  content?: string
  tags?: string[]
  cells?: Record<string, string>
  dueDate?: string
}

export interface AutomationAction {
  id: string
  type: AutomationActionType
  config: AutomationActionConfig
}

export interface AutomationRule {
  id: string
  workspaceId: string
  name: string
  description: string
  enabled: boolean
  createdBy: UserSummary | null
  updatedBy: UserSummary | null
  createdAt: string
  updatedAt: string
  triggerType: AutomationTriggerType
  triggerConfig: AutomationTriggerConfig
  actions: AutomationAction[]
  lastFiredAt: string | null
  lastScheduleKey: string | null
}

export interface AutomationRunStep {
  actionId: string
  type: AutomationActionType
  status: AutomationStepStatus
  summary: string
  error: string | null
  targetId: string | null
  targetUrl: string | null
}

export interface AutomationRun {
  id: string
  workspaceId: string
  ruleId: string
  ruleName: string
  status: AutomationRunStatus
  triggerSummary: string
  triggerData: Record<string, string>
  steps: AutomationRunStep[]
  error: string | null
  startedAt: string
  finishedAt: string
}

export interface AutomationAuditEntry {
  id: string
  workspaceId: string
  ruleId: string | null
  ruleName: string | null
  actorId: string | null
  actorName: string
  type: string
  summary: string
  data: Record<string, unknown> | null
  createdAt: string
}

export interface AutomationPreviewStep {
  actionId: string
  type: AutomationActionType
  label: string
  summary: string
  target: string
  warnings: string[]
}

export interface AutomationPreviewResponse {
  steps: AutomationPreviewStep[]
  sample: Record<string, string>
  valid: boolean
  warnings: string[]
}

export interface AutomationsOverviewResponse {
  rules: AutomationRule[]
  runs: AutomationRun[]
  audit: AutomationAuditEntry[]
  limits: { maxRunsPerMinute: number; maxChainDepth: number; maxActions: number }
}

export interface AutomationRunsResponse {
  runs: AutomationRun[]
}

export interface ForumTopicSummary {
  id: string
  channelId: string
  workspaceId: string
  messageId: string
  title: string
  state: ForumTopicState
  tags: string[]
  author: UserSummary
  createdAt: string
  lastActivityAt: string
  replyCount: number
  acceptedReplyId: string | null
  pinnedReplyId: string | null
  excerpt: string
  subscription: ForumSubscriptionMode | null
}

export interface ForumQuote {
  messageId: string
  authorName: string
  content: string
}

export interface ForumReply {
  message: Message
  quote: ForumQuote | null
  accepted: boolean
  pinned: boolean
}

export interface ForumTopicPermissions {
  canPost: boolean
  canModerate: boolean
  canAnswer: boolean
  canDelete: boolean
}

export interface ForumTopicDetailResponse {
  topic: ForumTopicSummary
  post: Message
  replies: ForumReply[]
  permissions: ForumTopicPermissions
  availableForums: Array<{ id: string; name: string }>
}

export interface ForumTopicsResponse {
  topics: ForumTopicSummary[]
  tags: string[]
  total: number
}

export type ForumAuditType =
  | 'channel.created'
  | 'channel.post_permission'
  | 'topic.created'
  | 'topic.updated'
  | 'topic.state'
  | 'topic.moved'
  | 'topic.deleted'
  | 'topic.accepted'
  | 'topic.pinned_reply'
  | 'topic.subscription'

export interface ForumAuditEntry {
  id: string
  workspaceId: string
  channelId: string | null
  topicId: string | null
  actorId: string
  actorName: string
  type: ForumAuditType
  summary: string
  data: Record<string, unknown> | null
  createdAt: string
}

export interface AuthResponse {
  me: MeResponse
}

export type AgentApprovalPolicy = 'always' | 'never' | 'outside_test'

export const AGENT_TOOL_KINDS = [
  '*',
  'read',
  'search',
  'think',
  'edit',
  'delete',
  'move',
  'execute',
  'fetch',
  'switch_mode',
  'other',
] as const

export interface AgentLimits {
  maxTurnsPerHour: number
  maxTurnsPerDay: number
  maxTokensPerDay: number
  maxCostPerDayUsd: number
  turnTimeoutSeconds: number
}

export const AGENT_DEFAULT_LIMITS: AgentLimits = {
  maxTurnsPerHour: 60,
  maxTurnsPerDay: 300,
  maxTokensPerDay: 200_000,
  maxCostPerDayUsd: 5,
  turnTimeoutSeconds: 120,
}

export interface AgentApprovalRule {
  /** `null` aplica a todos los canales del agente. */
  channelId: string | null
  /** `*` aplica a cualquier herramienta; si no, al kind ACP (read, edit, execute…). */
  toolKind: string
  policy: AgentApprovalPolicy
}

export interface AgentUsage {
  turnsLastHour: number
  turnsLastDay: number
  tokensLastDay: number
  costLastDayUsd: number
  hourResetAt: string | null
  dayResetAt: string | null
}

export type AgentLimitAlertKind = 'turns_hour' | 'turns_day' | 'tokens_day' | 'cost_day'

export interface AgentLimitAlert {
  kind: AgentLimitAlertKind
  level: 'near' | 'reached'
  used: number
  limit: number
  resetsAt: string | null
}

export interface AgentLimitStatus {
  level: 'ok' | 'near' | 'reached'
  alerts: AgentLimitAlert[]
}

export interface AgentSummary {
  id: string
  workspaceId: string
  name: string
  title: string
  description: string
  avatarColor: string
  adapterName: string | null
  adapterVersion: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
  online: boolean
  channelIds: string[]
  activeTurnId: string | null
  testMode: boolean
  limits: AgentLimits
  usage: AgentUsage
  limitStatus: AgentLimitStatus
  approvalRules: AgentApprovalRule[]
}

export interface AgentCredentialsResponse {
  agent: AgentSummary
  /** Se muestra una sola vez; el servidor solo guarda su hash. */
  token: string
}

export type AgentTurnStatus = 'running' | 'waiting_approval' | 'completed' | 'cancelled' | 'failed'

export interface AgentTurnTool {
  toolCallId: string
  title: string
  kind: string | null
  status: string
}

export interface AgentToolPreview {
  toolCallId: string
  title: string
  kind: string | null
  input: unknown
  policy: AgentApprovalPolicy
}

/** Estado público de un turno mientras está en curso (running o waiting_approval). */
export interface AgentTurnState {
  id: string
  agentId: string
  channelId: string
  parentId: string | null
  status: 'running' | 'waiting_approval'
  tool: AgentTurnTool | null
  createdAt: string
  testMode: boolean
  previews: AgentToolPreview[]
}

export type AgentApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

export interface AgentApprovalOption {
  optionId: string
  name: string
  kind: string
}

export interface AgentApproval {
  id: string
  workspaceId: string
  channelId: string
  agentId: string
  agentName: string
  agentAvatarColor: string
  turnId: string
  toolCallId: string
  title: string
  kind: string | null
  input: unknown
  options: AgentApprovalOption[]
  status: AgentApprovalStatus
  selectedOptionId: string | null
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: string | null
  createdAt: string
  /** Aprobación pedida en modo de prueba: aunque se apruebe, la herramienta no se ejecuta. */
  simulated: boolean
}

export type AgentAuditType =
  | 'agent.created'
  | 'agent.updated'
  | 'agent.token_rotated'
  | 'agent.connected'
  | 'agent.disconnected'
  | 'turn.started'
  | 'turn.completed'
  | 'turn.cancelled'
  | 'turn.failed'
  | 'tool.call'
  | 'tool.update'
  | 'approval.requested'
  | 'approval.decided'
  | 'approval.cancelled'
  | 'approval.auto_allowed'
  | 'limit.reached'
  | 'turn.timeout'
  | 'test.simulated'
  | 'security.injection_detected'
  | 'security.cross_agent_blocked'

export interface AgentAuditEntry {
  id: string
  workspaceId: string
  channelId: string | null
  agentId: string
  agentName: string
  turnId: string | null
  type: AgentAuditType
  summary: string
  data: Record<string, unknown> | null
  createdAt: string
}

export interface AgentsOverviewResponse {
  agents: AgentSummary[]
  pendingApprovals: AgentApproval[]
  audit: AgentAuditEntry[]
}

export interface ChannelApprovalsResponse {
  approvals: AgentApproval[]
}

export interface CallParticipant {
  userId: string
  name: string
  avatarColor: string
  isAgent: boolean
  joinedAt: string
  muted: boolean
  cameraOn: boolean
  screenSharing: boolean
}

export interface CallSnapshot {
  channelId: string
  workspaceId: string
  startedAt: string
  maxParticipants: number
  participants: CallParticipant[]
}

export type CallErrorCode =
  | 'call_full'
  | 'already_in_call'
  | 'not_member'
  | 'forbidden'
  | 'unsupported_channel'
  | 'not_in_call'
  | 'bad_signal'

export type CallSignal =
  | { kind: 'offer'; sdp: string }
  | { kind: 'answer'; sdp: string }
  | {
      kind: 'candidate'
      candidate: {
        candidate: string
        sdpMid?: string | null
        sdpMLineIndex?: number | null
        usernameFragment?: string | null
      }
    }

export interface CallsResponse {
  maxParticipants: number
  calls: CallSnapshot[]
}

export interface CallsConfigResponse {
  maxParticipants: number
  iceServers: Array<{ urls: string[]; username?: string; credential?: string }>
  /** IPs extra (por ejemplo Tailscale 100.x) o URLs ICE (stun:, turn:, turns:) extra. */
  extraIceCandidates: string[]
}

/** URL de servidor ICE aceptada en NEXO_ICE_EXTRA_CANDIDATES (stun, stuns, turn o turns). */
export function isIceServerUrl(value: string): boolean {
  return /^(?:stun|stuns|turn|turns):[^\s,]+$/i.test(value.trim())
}

/**
 * Devuelve una copia de un candidato ICE de tipo host con otra IP, conservando
 * puerto y resto de campos. Sirve para anunciar la IP de Tailscale cuando el
 * navegador oculta la IP local detrás de un nombre mDNS `.local`.
 */
export function replaceIceCandidateHost(candidate: string, host: string): string | null {
  const target = host.trim()
  if (!target || /\s/.test(target)) return null
  const trimmed = candidate.trim()
  if (!trimmed) return null
  const tokens = trimmed.split(/\s+/)
  if (tokens.length < 8) return null
  if (!/^(?:a=)?candidate:/.test(tokens[0] ?? '')) return null
  if (tokens[6] !== 'typ' || tokens[7] !== 'host') return null
  const current = tokens[4] ?? ''
  if (!current || current.toLowerCase() === target.toLowerCase()) return null
  tokens[4] = target
  return tokens.join(' ')
}

/** Todos los candidatos host alternativos únicos para una lista de IPs. */
export function extraIceCandidatesForHost(candidate: string, hosts: string[]): string[] {
  const result: string[] = []
  for (const host of hosts) {
    const next = replaceIceCandidateHost(candidate, host)
    if (next && !result.includes(next)) result.push(next)
  }
  return result
}

export type ServerRealtimeEvent =
  | { type: 'hello'; onlineUserIds: string[] }
  | { type: 'presence.changed'; userId: string; online: boolean }
  | { type: 'message.created'; message: Message }
  | { type: 'message.updated'; message: Message }
  | { type: 'message.deleted'; messageId: string; channelId: string; parentId: string | null }
  | {
      type: 'message.pinned'
      messageId: string
      channelId: string
      pinned: boolean
      pinnedCount: number
    }
  | {
      type: 'message.saved'
      messageId: string
      channelId: string
      saved: boolean
      tag: string
      note: string
    }
  | {
      type: 'message.reactions'
      messageId: string
      channelId: string
      parentId: string | null
      reactions: ReactionGroup[]
    }
  | { type: 'typing.started'; channelId: string; userId: string }
  | { type: 'typing.stopped'; channelId: string; userId: string }
  | { type: 'workspace.refresh' }
  | { type: 'workspace.access_revoked'; workspaceId: string; reason: 'removed' | 'suspended' }
  | { type: 'favorites.updated'; workspaceId: string; favorites: string[] }
  | { type: 'forum.refresh'; channelId: string }
  | { type: 'member.updated'; user: UserSummary }
  | { type: 'agents.refresh' }
  | { type: 'agent.turn'; turn: AgentTurnState }
  | {
      type: 'agent.turn.delta'
      turnId: string
      agentId: string
      channelId: string
      parentId: string | null
      delta: string
    }
  | {
      type: 'agent.turn.finished'
      turnId: string
      agentId: string
      channelId: string
      parentId: string | null
      status: 'completed' | 'cancelled' | 'failed'
      error?: string
    }
  | { type: 'agent.approval'; approval: AgentApproval }
  | { type: 'note.sync'; note: Note }
  | {
      type: 'note.op'
      noteId: string
      channelId: string
      userId: string
      op: ServerNoteOp
    }
  | { type: 'note.replaced'; note: Note }
  | { type: 'note.presence'; presence: NotePresence }
  | {
      type: 'note.version'
      noteId: string
      channelId: string
      version: number
      updatedAt: string
      updatedBy: UserSummary | null
    }
  | { type: 'scheduled.refresh' }
  | { type: 'automations.refresh' }
  | {
      type: 'automation.notification'
      ruleId: string
      ruleName: string
      text: string
      channelId: string | null
    }
  | { type: 'reminder.due'; reminder: Reminder }
  | { type: 'notification.created'; notification: NotificationItem; system: boolean }
  | { type: 'notifications.refresh' }
  | { type: 'lists.refresh'; channelId: string }
  | { type: 'call.state'; channelId: string; call: CallSnapshot | null }
  | { type: 'call.joined'; call: CallSnapshot }
  | { type: 'call.signal'; channelId: string; from: string; signal: CallSignal }
  | { type: 'call.error'; channelId: string; code: CallErrorCode; message: string }

export type ClientRealtimeEvent =
  | { type: 'typing'; channelId: string }
  | { type: 'typing.stop'; channelId: string }
  | { type: 'note.join'; noteId: string }
  | { type: 'note.leave'; noteId: string }
  | { type: 'note.op'; noteId: string; op: ClientNoteOp }
  | {
      type: 'note.presence'
      noteId: string
      cursor: NoteCursor | null
      editing: boolean
    }
  | { type: 'call.join'; channelId: string }
  | { type: 'call.leave'; channelId: string }
  | {
      type: 'call.update'
      channelId: string
      muted?: boolean
      cameraOn?: boolean
      screenSharing?: boolean
    }
  | { type: 'call.signal'; channelId: string; to: string; signal: CallSignal }

export interface ApiErrorBody {
  error: string
  code?: string
}

export * from './templates.js'
