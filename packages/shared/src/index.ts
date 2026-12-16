export const APP_NAME = 'Nexo'
export const APP_TAGLINE = 'Conversaciones que mueven cosas.'
export const MESSAGE_MAX_LENGTH = 4000
export const FILE_MAX_BYTES = 10 * 1024 * 1024
export const MAX_FILES_PER_MESSAGE = 5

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
export type ChannelKind = 'public' | 'private' | 'dm'
export type MessageStatus = 'sending' | 'sent' | 'failed'

export interface User {
  id: string
  name: string
  email: string
  title: string
  statusEmoji: string
  statusText: string
  avatarColor: string
  createdAt: string
}

export interface UserSummary {
  id: string
  name: string
  title: string
  statusEmoji: string
  statusText: string
  avatarColor: string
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
}

export interface WorkspaceMember extends UserSummary {
  email: string
  role: WorkspaceRole
  joinedAt: string
}

export interface WorkspaceInfo {
  id: string
  name: string
  slug: string
  description: string
  inviteCode: string
  createdAt: string
}

export interface ChannelSummary {
  id: string
  workspaceId: string
  name: string
  description: string
  kind: ChannelKind
  createdBy: string
  createdAt: string
  isMember: boolean
  memberIds: string[]
  memberCount: number
  pinnedCount: number
  lastSeq: number
  lastReadSeq: number
  unreadCount: number
  dmUserId: string | null
  dmUser: UserSummary | null
  lastMessagePreview: string | null
  lastMessageAt: string | null
  lastMessageAuthorId: string | null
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
  status?: MessageStatus
}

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
  onlineUserIds: string[]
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
}

export interface SearchResult {
  message: Message
  channel: {
    id: string
    name: string
    kind: ChannelKind
    dmUserId: string | null
  }
}

export interface SearchResponse {
  results: SearchResult[]
  tookMs: number
}

export type ActivityKind = 'mention' | 'thread' | 'unread'

export interface ActivityChannel {
  id: string
  name: string
  kind: ChannelKind
  dmUserId: string | null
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

export interface SavedMessage {
  message: Message
  channel: ActivityChannel
}

export interface SavedMessagesResponse {
  items: SavedMessage[]
}

export interface PinnedMessagesResponse {
  messages: Message[]
}

export interface AuthResponse {
  me: MeResponse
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
  | { type: 'message.saved'; messageId: string; channelId: string; saved: boolean }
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
  | { type: 'member.updated'; user: UserSummary }

export type ClientRealtimeEvent =
  { type: 'typing'; channelId: string } | { type: 'typing.stop'; channelId: string }

export interface ApiErrorBody {
  error: string
  code?: string
}
