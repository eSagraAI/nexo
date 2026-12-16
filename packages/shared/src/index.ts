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
export type ChannelType = 'chat' | 'forum'
export type ForumPostPermission = 'everyone' | 'moderators'
export type ForumTopicState = 'open' | 'resolved' | 'closed'
export type ForumSort = 'activity' | 'newest'
export type ForumSubscriptionMode = 'subscribed' | 'muted'
export type MessageStatus = 'sending' | 'sent' | 'failed'

export interface User {
  id: string
  name: string
  email: string
  title: string
  statusEmoji: string
  statusText: string
  avatarColor: string
  isAgent: boolean
  createdAt: string
}

export interface UserSummary {
  id: string
  name: string
  title: string
  statusEmoji: string
  statusText: string
  avatarColor: string
  isAgent: boolean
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

export interface AgentProfile {
  description: string
  adapterName: string | null
  adapterVersion: string | null
}

export interface WorkspaceMember extends UserSummary {
  email: string
  role: WorkspaceRole
  joinedAt: string
  agent: AgentProfile | null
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
  channelType: ChannelType
  postPermission: ForumPostPermission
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
    channelType: ChannelType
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
  channelType: ChannelType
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

export type ClientRealtimeEvent =
  { type: 'typing'; channelId: string } | { type: 'typing.stop'; channelId: string }

export interface ApiErrorBody {
  error: string
  code?: string
}
