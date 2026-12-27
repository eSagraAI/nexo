import type {
  ActivityResponse,
  AdminOverviewResponse,
  AgentApproval,
  AgentApprovalRule,
  AgentCredentialsResponse,
  AgentLimits,
  AgentSummary,
  AgentsOverviewResponse,
  AppearancePreferences,
  Attachment,
  AuthResponse,
  AutomationActionConfig,
  AutomationActionType,
  AutomationPreviewResponse,
  AutomationRule,
  AutomationRun,
  AutomationsOverviewResponse,
  AutomationTriggerConfig,
  AutomationTriggerType,
  BackupRunInfo,
  BackupStatusResponse,
  BootstrapResponse,
  CallsConfigResponse,
  CallsResponse,
  ChannelApprovalsResponse,
  ChannelAssets,
  ChannelMessagesResponse,
  ChannelPermissionOverrides,
  ChannelSummary,
  ChannelTemplateData,
  ChannelType,
  ClientConfigResponse,
  CreateWorkspaceResponse,
  CreationTemplate,
  CustomEmoji,
  DndResponse,
  Draft,
  DraftSummary,
  ForumAuditEntry,
  ForumPostPermission,
  ForumSort,
  ForumSubscriptionMode,
  ForumTopicDetailResponse,
  ForumTopicState,
  ForumTopicsResponse,
  ImportAvailabilityResponse,
  InviteInfo,
  ListDetail,
  ListRowComment,
  ListsResponse,
  MeResponse,
  Message,
  MessageDetailResponse,
  Note,
  NoteScopeType,
  NoteVersion,
  NoteVersionSummary,
  NotificationMode,
  NotificationOverrideMode,
  NotificationScopeType,
  NotificationSummaryResponse,
  NotificationsOverviewResponse,
  PinnedMessagesResponse,
  QuietDay,
  Reminder,
  SavedMessagesResponse,
  ScheduledMessage,
  SearchContentType,
  SearchResponse,
  SourceImportJobStatus,
  SourceImportProvider,
  StartSourceImportResponse,
  TemplateInput,
  TemplatesResponse,
  ThreadResponse,
  User,
  WorkspaceInfo,
  WorkspaceInvite,
  WorkspacePermissionKey,
  WorkspaceRole,
  WorkspaceRoleInfo,
  WorkspaceSummary,
  WorkspaceTemplateData,
} from '@nexo/shared'
import { buildForumQuery } from './lib/forum'

export interface AutomationActionInput {
  id?: string
  type: AutomationActionType
  config?: AutomationActionConfig
}

export interface AutomationRuleInput {
  name: string
  description?: string
  enabled?: boolean
  triggerType: AutomationTriggerType
  triggerConfig?: AutomationTriggerConfig
  actions: AutomationActionInput[]
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
  keepalive?: boolean
}

async function parseError(response: Response): Promise<ApiError> {
  let message = 'No se pudo completar la acción.'
  let code: string | undefined
  try {
    const data = (await response.json()) as { error?: string; code?: string }
    if (data.error) message = data.error
    code = data.code
  } catch {
    // La respuesta no traía JSON.
  }
  return new ApiError(message, response.status, code)
}

async function uploadForm<T>(path: string, form: FormData): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method: 'POST',
      credentials: 'include',
      body: form,
    })
  } catch {
    throw new ApiError('No se pudo subir el archivo. Revisa la conexión local.', 0, 'NETWORK')
  }
  if (!response.ok) throw await parseError(response)
  return (await response.json()) as T
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {}
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
      keepalive: options.keepalive,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError(
      'No hay conexión con el servidor local. ¿Sigue encendido Nexo?',
      0,
      'NETWORK',
    )
  }
  if (!response.ok) throw await parseError(response)
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const api = {
  config: () => request<ClientConfigResponse>('/config'),
  me: () => request<MeResponse>('/me'),
  register: (input: { name: string; email: string; password: string; inviteCode?: string }) =>
    request<AuthResponse>('/auth/register', { method: 'POST', body: input }),
  login: (input: { email: string; password: string }) =>
    request<AuthResponse>('/auth/login', { method: 'POST', body: input }),
  logout: () => request<{ ok: true }>('/auth/logout', { method: 'POST' }),
  updateProfile: (input: {
    name?: string
    title?: string
    bio?: string
    statusEmoji?: string
    statusText?: string
    statusExpiresAt?: string | null
  }) =>
    request<{ user: User; workspaces: WorkspaceSummary[] }>('/me', {
      method: 'PATCH',
      body: input,
    }),
  uploadAvatar: (file: File) => {
    const form = new FormData()
    form.append('file', file, file.name)
    return uploadForm<{ user: User; workspaces: WorkspaceSummary[] }>('/me/avatar', form)
  },
  deleteAvatar: () =>
    request<{ user: User; workspaces: WorkspaceSummary[] }>('/me/avatar', { method: 'DELETE' }),
  updateAppearance: (input: Partial<AppearancePreferences>) =>
    request<{ user: User }>('/me/appearance', { method: 'PATCH', body: input }),

  adminOverview: (workspaceId: string) =>
    request<AdminOverviewResponse>(`/workspaces/${workspaceId}/admin`),
  backupStatus: (workspaceId: string) =>
    request<BackupStatusResponse>(`/workspaces/${workspaceId}/admin/backups`),
  createBackup: (workspaceId: string) =>
    request<{ run: BackupRunInfo }>(`/workspaces/${workspaceId}/admin/backups`, {
      method: 'POST',
    }),
  importAvailable: () => request<ImportAvailabilityResponse>('/import/available'),
  importWorkspace: (input: { name: string; email: string; password: string; file: File }) => {
    const form = new FormData()
    form.append('name', input.name)
    form.append('email', input.email)
    form.append('password', input.password)
    form.append('file', input.file, input.file.name)
    return uploadForm<AuthResponse>('/import', form)
  },
  analyzeSourceImport: (input: {
    provider: SourceImportProvider
    files: File[]
    workspaceId?: string
  }) => {
    const form = new FormData()
    form.append('provider', input.provider)
    for (const file of input.files) form.append('files', file, file.name)
    const path = input.workspaceId
      ? `/workspaces/${encodeURIComponent(input.workspaceId)}/imports/analyze`
      : '/imports/analyze'
    return uploadForm<SourceImportJobStatus>(path, form)
  },
  sourceImportJob: (jobId: string) =>
    request<SourceImportJobStatus>(`/imports/${encodeURIComponent(jobId)}`),
  startSourceImport: (jobId: string, owner?: { name: string; email: string; password: string }) =>
    request<StartSourceImportResponse>(`/imports/${encodeURIComponent(jobId)}/start`, {
      method: 'POST',
      body: owner ?? {},
    }),
  cancelSourceImport: (jobId: string) =>
    request<{ cancelled: boolean }>(`/imports/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
    }),
  updateWorkspace: (
    workspaceId: string,
    input: {
      name?: string
      description?: string
      color?: string
      allowMemberChannelCreation?: boolean
    },
  ) =>
    request<{ workspace: WorkspaceInfo }>(`/workspaces/${workspaceId}`, {
      method: 'PATCH',
      body: input,
    }),
  uploadWorkspaceIcon: (workspaceId: string, file: File) => {
    const form = new FormData()
    form.append('file', file, file.name)
    return uploadForm<{ workspace: WorkspaceInfo }>(`/workspaces/${workspaceId}/icon`, form)
  },
  deleteWorkspaceIcon: (workspaceId: string) =>
    request<{ workspace: WorkspaceInfo }>(`/workspaces/${workspaceId}/icon`, { method: 'DELETE' }),
  createInvite: (
    workspaceId: string,
    input: { label?: string; expiresInHours?: number | null; maxUses?: number | null },
  ) =>
    request<{ invite: WorkspaceInvite }>(`/workspaces/${workspaceId}/invites`, {
      method: 'POST',
      body: input,
    }),
  revokeInvite: (workspaceId: string, inviteId: string) =>
    request<{ invite: WorkspaceInvite }>(
      `/workspaces/${workspaceId}/invites/${encodeURIComponent(inviteId)}`,
      { method: 'DELETE' },
    ),
  updateMemberRole: (workspaceId: string, userId: string, role: WorkspaceRole) =>
    request<{ ok: true; role: WorkspaceRole }>(
      `/workspaces/${workspaceId}/members/${encodeURIComponent(userId)}`,
      { method: 'PATCH', body: { role } },
    ),
  setMemberRoles: (workspaceId: string, userId: string, roleIds: string[]) =>
    request<{ ok: true; roleIds: string[] }>(
      `/workspaces/${workspaceId}/members/${encodeURIComponent(userId)}/roles`,
      { method: 'PUT', body: { roleIds } },
    ),
  roles: (workspaceId: string) =>
    request<{ roles: WorkspaceRoleInfo[] }>(`/workspaces/${workspaceId}/roles`),
  createRole: (
    workspaceId: string,
    input: { name: string; color: string; permissions: WorkspacePermissionKey[] },
  ) =>
    request<{ role: WorkspaceRoleInfo }>(`/workspaces/${workspaceId}/roles`, {
      method: 'POST',
      body: input,
    }),
  updateRole: (
    workspaceId: string,
    roleId: string,
    input: { name?: string; color?: string; permissions?: WorkspacePermissionKey[] },
  ) =>
    request<{ role: WorkspaceRoleInfo }>(
      `/workspaces/${workspaceId}/roles/${encodeURIComponent(roleId)}`,
      { method: 'PATCH', body: input },
    ),
  deleteRole: (workspaceId: string, roleId: string) =>
    request<{ ok: true }>(`/workspaces/${workspaceId}/roles/${encodeURIComponent(roleId)}`, {
      method: 'DELETE',
    }),
  updateChannelPermissions: (
    channelId: string,
    input: {
      kind?: 'public' | 'private'
      accessRoleIds?: string[]
      accessUserIds?: string[]
      permissionOverrides?: ChannelPermissionOverrides
    },
  ) =>
    request<ChannelSummary>(`/channels/${encodeURIComponent(channelId)}/permissions`, {
      method: 'PATCH',
      body: input,
    }),
  setMemberSuspended: (workspaceId: string, userId: string, suspended: boolean) =>
    request<{ ok: true; suspended: boolean }>(
      `/workspaces/${workspaceId}/members/${encodeURIComponent(userId)}/suspend`,
      { method: 'POST', body: { suspended } },
    ),
  removeMember: (workspaceId: string, userId: string) =>
    request<{ ok: true }>(`/workspaces/${workspaceId}/members/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),
  createEmoji: (workspaceId: string, name: string, file: File) => {
    const form = new FormData()
    form.append('name', name)
    form.append('file', file, file.name)
    return uploadForm<{ emoji: CustomEmoji }>(`/workspaces/${workspaceId}/emojis`, form)
  },
  deleteEmoji: (workspaceId: string, emojiId: string) =>
    request<{ ok: true }>(`/workspaces/${workspaceId}/emojis/${encodeURIComponent(emojiId)}`, {
      method: 'DELETE',
    }),
  archiveChannel: (channelId: string) =>
    request<ChannelSummary>(`/channels/${channelId}/archive`, { method: 'POST' }),
  unarchiveChannel: (channelId: string) =>
    request<ChannelSummary>(`/channels/${channelId}/unarchive`, { method: 'POST' }),
  addFavorite: (workspaceId: string, channelId: string) =>
    request<{ favorites: string[] }>(
      `/workspaces/${workspaceId}/favorites/${encodeURIComponent(channelId)}`,
      { method: 'PUT' },
    ),
  removeFavorite: (workspaceId: string, channelId: string) =>
    request<{ favorites: string[] }>(
      `/workspaces/${workspaceId}/favorites/${encodeURIComponent(channelId)}`,
      { method: 'DELETE' },
    ),
  reorderFavorites: (workspaceId: string, channelIds: string[]) =>
    request<{ favorites: string[] }>(`/workspaces/${workspaceId}/favorites`, {
      method: 'PUT',
      body: { channelIds },
    }),

  inviteInfo: (code: string) => request<InviteInfo>(`/invites/${encodeURIComponent(code)}`),
  acceptInvite: (code: string) =>
    request<{ workspaceId: string; joined: boolean }>(
      `/invites/${encodeURIComponent(code)}/accept`,
      {
        method: 'POST',
      },
    ),

  bootstrap: (workspaceId: string) =>
    request<BootstrapResponse>(`/workspaces/${workspaceId}/bootstrap`),
  calls: () => request<CallsResponse>('/calls'),
  callConfig: () => request<CallsConfigResponse>('/calls/config'),
  createWorkspace: (input: { name: string; description?: string; templateId?: string }) =>
    request<CreateWorkspaceResponse>('/workspaces', { method: 'POST', body: input }),
  createChannel: (
    workspaceId: string,
    input: {
      name: string
      description?: string
      kind: 'public' | 'private'
      channelType?: ChannelType
      postPermission?: ForumPostPermission
      color?: string
      templateId?: string
    },
  ) =>
    request<ChannelSummary>(`/workspaces/${workspaceId}/channels`, { method: 'POST', body: input }),
  templates: (workspaceId: string) =>
    request<TemplatesResponse>(`/workspaces/${workspaceId}/templates`),
  createTemplate: (workspaceId: string, input: TemplateInput) =>
    request<{ template: CreationTemplate }>(`/workspaces/${workspaceId}/templates`, {
      method: 'POST',
      body: input,
    }),
  updateTemplate: (
    templateId: string,
    input: {
      name?: string
      description?: string
      data?: ChannelTemplateData | WorkspaceTemplateData
    },
  ) =>
    request<{ template: CreationTemplate }>(`/templates/${encodeURIComponent(templateId)}`, {
      method: 'PATCH',
      body: input,
    }),
  deleteTemplate: (templateId: string) =>
    request<{ ok: true }>(`/templates/${encodeURIComponent(templateId)}`, { method: 'DELETE' }),
  joinChannel: (channelId: string) =>
    request<ChannelSummary>(`/channels/${channelId}/join`, { method: 'POST' }),
  addChannelMember: (channelId: string, userId: string) =>
    request<ChannelSummary>(`/channels/${channelId}/members`, { method: 'POST', body: { userId } }),
  removeChannelMember: (channelId: string, userId: string) =>
    request<{ ok: true }>(`/channels/${channelId}/members/${userId}`, { method: 'DELETE' }),
  openDm: (workspaceId: string, userId: string) =>
    request<{ channelId: string }>(`/workspaces/${workspaceId}/dms`, {
      method: 'POST',
      body: { userId },
    }),
  createGroupDm: (
    workspaceId: string,
    input: { userIds: string[]; name?: string; color?: string },
  ) =>
    request<{ channelId: string }>(`/workspaces/${workspaceId}/dm-groups`, {
      method: 'POST',
      body: input,
    }),
  updateGroupDm: (channelId: string, input: { name?: string; color?: string }) =>
    request<ChannelSummary>(`/channels/${channelId}/dm`, { method: 'PATCH', body: input }),
  channelDrafts: (channelId: string) =>
    request<{ drafts: Draft[] }>(`/channels/${channelId}/drafts`),
  saveDraft: (
    channelId: string,
    input: { threadId?: string | null; content: string },
    keepalive = false,
  ) =>
    request<{ draft: DraftSummary | null }>(`/channels/${channelId}/drafts`, {
      method: 'PUT',
      body: input,
      keepalive,
    }),

  messages: (
    channelId: string,
    params: { limit?: number; beforeSeq?: number; aroundSeq?: number } = {},
  ) => {
    const search = new URLSearchParams()
    if (params.limit) search.set('limit', String(params.limit))
    if (params.beforeSeq) search.set('beforeSeq', String(params.beforeSeq))
    if (params.aroundSeq) search.set('aroundSeq', String(params.aroundSeq))
    const suffix = search.size > 0 ? `?${search.toString()}` : ''
    return request<ChannelMessagesResponse>(`/channels/${channelId}/messages${suffix}`)
  },
  sendMessage: (
    channelId: string,
    input: {
      content?: string
      clientMsgId?: string
      parentId?: string
      fileIds?: string[]
      quoteMessageId?: string
      embed?: { type: 'note' | 'list'; id: string } | null
    },
  ) => request<Message>(`/channels/${channelId}/messages`, { method: 'POST', body: input }),
  editMessage: (messageId: string, content: string) =>
    request<Message>(`/messages/${messageId}`, { method: 'PATCH', body: { content } }),
  deleteMessage: (messageId: string) =>
    request<{ ok: true }>(`/messages/${messageId}`, { method: 'DELETE' }),
  toggleReaction: (messageId: string, emoji: string) =>
    request<{ reactions: Message['reactions'] }>(`/messages/${messageId}/reactions`, {
      method: 'POST',
      body: { emoji },
    }),
  thread: (messageId: string) => request<ThreadResponse>(`/messages/${messageId}/thread`),
  messageDetail: (messageId: string) =>
    request<MessageDetailResponse>(`/messages/${encodeURIComponent(messageId)}`),
  pinMessage: (messageId: string, pinned?: boolean) =>
    request<{ pinned: boolean; pinnedCount: number }>(`/messages/${messageId}/pin`, {
      method: 'POST',
      body: { pinned },
    }),
  saveMessage: (
    messageId: string,
    input?: boolean | { saved?: boolean; tag?: string; note?: string },
  ) =>
    request<{ saved: boolean; tag: string; note: string }>(`/messages/${messageId}/save`, {
      method: 'POST',
      body: typeof input === 'boolean' ? { saved: input } : (input ?? {}),
    }),
  pinnedMessages: (channelId: string) =>
    request<PinnedMessagesResponse>(`/channels/${channelId}/pinned`),
  savedMessages: (workspaceId: string, params: { q?: string; tag?: string } = {}) => {
    const search = new URLSearchParams()
    if (params.q?.trim()) search.set('q', params.q.trim())
    if (params.tag?.trim()) search.set('tag', params.tag.trim())
    const suffix = search.size > 0 ? `?${search.toString()}` : ''
    return request<SavedMessagesResponse>(`/workspaces/${workspaceId}/saved${suffix}`)
  },
  activity: (workspaceId: string) =>
    request<ActivityResponse>(`/workspaces/${workspaceId}/activity`),
  notificationsOverview: (workspaceId: string) =>
    request<NotificationsOverviewResponse>(`/workspaces/${workspaceId}/notifications`),
  notificationsSummary: (workspaceId: string, since: string) =>
    request<NotificationSummaryResponse>(
      `/workspaces/${workspaceId}/notifications/summary?since=${encodeURIComponent(since)}`,
    ),
  updateNotificationPreferences: (
    workspaceId: string,
    input: {
      mode?: NotificationMode
      quietEnabled?: boolean
      quietStart?: string
      quietEnd?: string
      quietDays?: QuietDay[]
      timezone?: string
      soundEnabled?: boolean
      mutedAgentIds?: string[]
    },
  ) =>
    request<NotificationsOverviewResponse>(`/workspaces/${workspaceId}/notifications/preferences`, {
      method: 'PATCH',
      body: input,
    }),
  setNotificationKeywords: (workspaceId: string, keywords: string[]) =>
    request<NotificationsOverviewResponse>(`/workspaces/${workspaceId}/notifications/keywords`, {
      method: 'PUT',
      body: { keywords },
    }),
  setNotificationOverride: (
    workspaceId: string,
    input: {
      scopeType: NotificationScopeType
      scopeId: string
      mode: NotificationOverrideMode | null
    },
  ) =>
    request<NotificationsOverviewResponse>(`/workspaces/${workspaceId}/notifications/overrides`, {
      method: 'PUT',
      body: input,
    }),
  markNotificationRead: (workspaceId: string, notificationId: string, read = true) =>
    request<{ id: string }>(
      `/workspaces/${workspaceId}/notifications/${encodeURIComponent(notificationId)}/read`,
      { method: 'POST', body: { read } },
    ),
  markAllNotificationsRead: (workspaceId: string) =>
    request<{ updated: number }>(`/workspaces/${workspaceId}/notifications/read-all`, {
      method: 'POST',
    }),
  setDnd: (input: {
    enabled: boolean
    minutes?: number | null
    until?: 'tomorrow' | null
    timezone?: string
  }) => request<DndResponse>('/me/dnd', { method: 'PATCH', body: input }),

  forumTopics: (
    channelId: string,
    params: {
      q?: string
      tag?: string
      state?: ForumTopicState
      authorId?: string
      sort?: ForumSort
    } = {},
  ) =>
    request<ForumTopicsResponse>(`/channels/${channelId}/forum/topics${buildForumQuery(params)}`),
  createForumTopic: (
    channelId: string,
    input: {
      title: string
      content?: string
      tags?: string[]
      fileIds?: string[]
      clientMsgId?: string
    },
  ) =>
    request<ForumTopicDetailResponse>(`/channels/${channelId}/forum/topics`, {
      method: 'POST',
      body: input,
    }),
  forumTopic: (topicId: string) => request<ForumTopicDetailResponse>(`/forum/topics/${topicId}`),
  forumTopicForMessage: (messageId: string) =>
    request<{ topicId: string }>(`/forum/topics/by-message/${encodeURIComponent(messageId)}`),
  updateForumTopic: (topicId: string, input: { title?: string; tags?: string[] }) =>
    request<ForumTopicDetailResponse>(`/forum/topics/${topicId}`, { method: 'PATCH', body: input }),
  setForumTopicState: (topicId: string, state: ForumTopicState) =>
    request<ForumTopicDetailResponse>(`/forum/topics/${topicId}/state`, {
      method: 'PATCH',
      body: { state },
    }),
  acceptForumReply: (topicId: string, messageId: string, accepted?: boolean) =>
    request<ForumTopicDetailResponse>(`/forum/topics/${topicId}/replies/${messageId}/accept`, {
      method: 'POST',
      body: { accepted },
    }),
  pinForumReply: (topicId: string, messageId: string, pinned?: boolean) =>
    request<ForumTopicDetailResponse>(`/forum/topics/${topicId}/replies/${messageId}/pin`, {
      method: 'POST',
      body: { pinned },
    }),
  subscribeForumTopic: (topicId: string, mode: ForumSubscriptionMode) =>
    request<ForumTopicDetailResponse>(`/forum/topics/${topicId}/subscription`, {
      method: 'POST',
      body: { mode },
    }),
  moveForumTopic: (topicId: string, channelId: string) =>
    request<ForumTopicDetailResponse>(`/forum/topics/${topicId}/move`, {
      method: 'POST',
      body: { channelId },
    }),
  deleteForumTopic: (topicId: string) =>
    request<{ ok: true }>(`/forum/topics/${topicId}`, { method: 'DELETE' }),
  forumAudit: (channelId: string) =>
    request<{ entries: ForumAuditEntry[] }>(`/channels/${channelId}/forum/audit`),
  updateForumSettings: (channelId: string, input: { postPermission: ForumPostPermission }) =>
    request<ChannelSummary>(`/channels/${channelId}/forum`, { method: 'PATCH', body: input }),

  createAgent: (
    workspaceId: string,
    input: {
      name: string
      title?: string
      description?: string
      channelIds?: string[]
      testMode?: boolean
      limits?: Partial<AgentLimits>
      approvalRules?: AgentApprovalRule[]
    },
  ) =>
    request<AgentCredentialsResponse>(`/workspaces/${workspaceId}/agents`, {
      method: 'POST',
      body: input,
    }),
  updateAgent: (
    workspaceId: string,
    agentId: string,
    input: {
      name?: string
      title?: string
      description?: string
      channelIds?: string[]
      testMode?: boolean
      limits?: Partial<AgentLimits>
      approvalRules?: AgentApprovalRule[]
    },
  ) =>
    request<{ agent: AgentSummary }>(
      `/workspaces/${workspaceId}/agents/${encodeURIComponent(agentId)}`,
      { method: 'PATCH', body: input },
    ),
  rotateAgentToken: (workspaceId: string, agentId: string) =>
    request<AgentCredentialsResponse>(
      `/workspaces/${workspaceId}/agents/${encodeURIComponent(agentId)}/token`,
      { method: 'POST' },
    ),
  agentsOverview: (workspaceId: string) =>
    request<AgentsOverviewResponse>(`/workspaces/${workspaceId}/agents/activity`),
  channelApprovals: (channelId: string) =>
    request<ChannelApprovalsResponse>(`/channels/${channelId}/approvals`),
  decideApproval: (approvalId: string, optionId: string) =>
    request<{ approval: AgentApproval }>(`/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: 'POST',
      body: { optionId },
    }),
  cancelAgentTurn: (turnId: string) =>
    request<{ ok: true }>(`/agent-turns/${encodeURIComponent(turnId)}/cancel`, {
      method: 'POST',
    }),
  channelAssets: (channelId: string, topicId?: string | null) => {
    const search = new URLSearchParams()
    if (topicId) search.set('topicId', topicId)
    const suffix = search.size > 0 ? `?${search.toString()}` : ''
    return request<ChannelAssets>(`/channels/${channelId}/assets${suffix}`)
  },

  noteForScope: (scopeType: NoteScopeType, scopeId: string) => {
    const search = new URLSearchParams({ scopeType, scopeId })
    return request<{ note: Note | null }>(`/notes?${search.toString()}`)
  },
  createNote: (input: { scopeType: NoteScopeType; scopeId: string; title?: string }) =>
    request<{ note: Note }>('/notes', { method: 'POST', body: input }),
  note: (noteId: string) => request<Note>(`/notes/${noteId}`),
  updateNote: (noteId: string, input: { title?: string; document?: unknown }) =>
    request<Note>(`/notes/${noteId}`, { method: 'PATCH', body: input }),
  noteVersions: (noteId: string) =>
    request<{ versions: NoteVersionSummary[] }>(`/notes/${noteId}/versions`),
  noteVersion: (noteId: string, version: number) =>
    request<NoteVersion>(`/notes/${noteId}/versions/${version}`),
  saveNoteVersion: (noteId: string) =>
    request<{ version: NoteVersionSummary }>(`/notes/${noteId}/versions`, { method: 'POST' }),
  restoreNoteVersion: (noteId: string, version: number) =>
    request<Note>(`/notes/${noteId}/restore`, { method: 'POST', body: { version } }),

  channelLists: (channelId: string) => request<ListsResponse>(`/channels/${channelId}/lists`),
  createList: (
    channelId: string,
    input: { title: string; description?: string; template?: string },
  ) => request<ListDetail>(`/channels/${channelId}/lists`, { method: 'POST', body: input }),
  list: (listId: string, params: { filter?: string; sort?: string; dir?: 'asc' | 'desc' } = {}) => {
    const search = new URLSearchParams()
    if (params.filter?.trim()) search.set('filter', params.filter.trim())
    if (params.sort) search.set('sort', params.sort)
    if (params.dir) search.set('dir', params.dir)
    const suffix = search.size > 0 ? `?${search.toString()}` : ''
    return request<ListDetail>(`/lists/${listId}${suffix}`)
  },
  updateList: (listId: string, input: { title?: string; description?: string }) =>
    request<ListDetail>(`/lists/${listId}`, { method: 'PATCH', body: input }),
  deleteList: (listId: string) => request<{ ok: true }>(`/lists/${listId}`, { method: 'DELETE' }),
  addListColumn: (listId: string, input: { name: string; kind: string; options?: string[] }) =>
    request<ListDetail>(`/lists/${listId}/columns`, { method: 'POST', body: input }),
  updateListColumn: (
    listId: string,
    columnId: string,
    input: { name?: string; options?: string[] },
  ) =>
    request<ListDetail>(`/lists/${listId}/columns/${columnId}`, { method: 'PATCH', body: input }),
  deleteListColumn: (listId: string, columnId: string) =>
    request<ListDetail>(`/lists/${listId}/columns/${columnId}`, { method: 'DELETE' }),
  addListRow: (
    listId: string,
    input: { cells?: Record<string, string>; dueDate?: string | null },
  ) => request<ListDetail>(`/lists/${listId}/rows`, { method: 'POST', body: input }),
  updateListRow: (
    listId: string,
    rowId: string,
    input: { cells?: Record<string, string>; dueDate?: string | null },
  ) => request<ListDetail>(`/lists/${listId}/rows/${rowId}`, { method: 'PATCH', body: input }),
  deleteListRow: (listId: string, rowId: string) =>
    request<ListDetail>(`/lists/${listId}/rows/${rowId}`, { method: 'DELETE' }),
  listRowComments: (listId: string, rowId: string) =>
    request<{ comments: ListRowComment[] }>(`/lists/${listId}/rows/${rowId}/comments`),
  addListRowComment: (listId: string, rowId: string, content: string) =>
    request<ListRowComment>(`/lists/${listId}/rows/${rowId}/comments`, {
      method: 'POST',
      body: { content },
    }),

  automations: (workspaceId: string) =>
    request<AutomationsOverviewResponse>(`/workspaces/${workspaceId}/automations`),
  createAutomation: (workspaceId: string, input: AutomationRuleInput) =>
    request<{ rule: AutomationRule }>(`/workspaces/${workspaceId}/automations`, {
      method: 'POST',
      body: input,
    }),
  updateAutomation: (workspaceId: string, ruleId: string, input: Partial<AutomationRuleInput>) =>
    request<{ rule: AutomationRule }>(
      `/workspaces/${workspaceId}/automations/${encodeURIComponent(ruleId)}`,
      { method: 'PATCH', body: input },
    ),
  toggleAutomation: (workspaceId: string, ruleId: string, enabled: boolean) =>
    request<{ rule: AutomationRule }>(
      `/workspaces/${workspaceId}/automations/${encodeURIComponent(ruleId)}/toggle`,
      { method: 'POST', body: { enabled } },
    ),
  duplicateAutomation: (workspaceId: string, ruleId: string) =>
    request<{ rule: AutomationRule }>(
      `/workspaces/${workspaceId}/automations/${encodeURIComponent(ruleId)}/duplicate`,
      { method: 'POST' },
    ),
  deleteAutomation: (workspaceId: string, ruleId: string) =>
    request<{ ok: true }>(`/workspaces/${workspaceId}/automations/${encodeURIComponent(ruleId)}`, {
      method: 'DELETE',
    }),
  previewAutomation: (workspaceId: string, input: AutomationRuleInput & { ruleId?: string }) =>
    request<AutomationPreviewResponse>(`/workspaces/${workspaceId}/automations/preview`, {
      method: 'POST',
      body: input,
    }),
  automationRuns: (workspaceId: string, ruleId: string) =>
    request<{ runs: AutomationRun[] }>(
      `/workspaces/${workspaceId}/automations/${encodeURIComponent(ruleId)}/runs`,
    ),

  scheduledMessages: (workspaceId: string) =>
    request<{ scheduled: ScheduledMessage[] }>(
      `/scheduled-messages?workspaceId=${encodeURIComponent(workspaceId)}`,
    ),
  createScheduledMessage: (input: {
    channelId: string
    content?: string
    parentId?: string | null
    scheduledFor: string
    embed?: { type: 'note' | 'list'; id: string } | null
  }) => request<ScheduledMessage>('/scheduled-messages', { method: 'POST', body: input }),
  cancelScheduledMessage: (id: string) =>
    request<ScheduledMessage>(`/scheduled-messages/${id}`, { method: 'DELETE' }),
  reminders: (workspaceId: string) =>
    request<{ reminders: Reminder[] }>(`/reminders?workspaceId=${encodeURIComponent(workspaceId)}`),
  createReminder: (input: { messageId: string; remindAt: string }) =>
    request<Reminder>('/reminders', { method: 'POST', body: input }),
  cancelReminder: (id: string) => request<Reminder>(`/reminders/${id}`, { method: 'DELETE' }),

  markRead: (channelId: string, seq: number) =>
    request<{ lastReadSeq: number }>(`/channels/${channelId}/read`, {
      method: 'POST',
      body: { seq },
    }),
  search: (
    workspaceId: string,
    params: {
      q: string
      channelId?: string
      authorId?: string
      type?: SearchContentType
      from?: string
      to?: string
    },
    signal?: AbortSignal,
  ) => {
    const search = new URLSearchParams({ q: params.q })
    if (params.channelId) search.set('channelId', params.channelId)
    if (params.authorId) search.set('authorId', params.authorId)
    if (params.type) search.set('type', params.type)
    if (params.from) search.set('from', params.from)
    if (params.to) search.set('to', params.to)
    return request<SearchResponse>(`/workspaces/${workspaceId}/search?${search.toString()}`, {
      signal,
    })
  },
  uploadFile: (workspaceId: string, file: File): Promise<Attachment> => {
    const form = new FormData()
    form.append('file', file, file.name)
    return uploadForm<Attachment>(`/workspaces/${workspaceId}/files`, form)
  },
}
