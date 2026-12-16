import type {
  ActivityResponse,
  AgentApproval,
  AgentApprovalRule,
  AgentCredentialsResponse,
  AgentLimits,
  AgentSummary,
  AgentsOverviewResponse,
  Attachment,
  AuthResponse,
  BootstrapResponse,
  ChannelApprovalsResponse,
  ChannelMessagesResponse,
  ChannelSummary,
  ChannelType,
  ForumAuditEntry,
  ForumPostPermission,
  ForumSort,
  ForumSubscriptionMode,
  ForumTopicDetailResponse,
  ForumTopicState,
  ForumTopicsResponse,
  InviteInfo,
  MeResponse,
  Message,
  PinnedMessagesResponse,
  SavedMessagesResponse,
  SearchResponse,
  ThreadResponse,
  User,
  WorkspaceSummary,
} from '@nexo/shared'
import { buildForumQuery } from './lib/forum'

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
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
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
  me: () => request<MeResponse>('/me'),
  register: (input: { name: string; email: string; password: string; inviteCode?: string }) =>
    request<AuthResponse>('/auth/register', { method: 'POST', body: input }),
  login: (input: { email: string; password: string }) =>
    request<AuthResponse>('/auth/login', { method: 'POST', body: input }),
  logout: () => request<{ ok: true }>('/auth/logout', { method: 'POST' }),
  updateProfile: (input: {
    name?: string
    title?: string
    statusEmoji?: string
    statusText?: string
  }) =>
    request<{ user: User; workspaces: WorkspaceSummary[] }>('/me', {
      method: 'PATCH',
      body: input,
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
  createWorkspace: (input: { name: string; description?: string }) =>
    request<{ workspaceId: string }>('/workspaces', { method: 'POST', body: input }),
  createChannel: (
    workspaceId: string,
    input: {
      name: string
      description?: string
      kind: 'public' | 'private'
      channelType?: ChannelType
      postPermission?: ForumPostPermission
    },
  ) =>
    request<ChannelSummary>(`/workspaces/${workspaceId}/channels`, { method: 'POST', body: input }),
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
  pinMessage: (messageId: string, pinned?: boolean) =>
    request<{ pinned: boolean; pinnedCount: number }>(`/messages/${messageId}/pin`, {
      method: 'POST',
      body: { pinned },
    }),
  saveMessage: (messageId: string, saved?: boolean) =>
    request<{ saved: boolean }>(`/messages/${messageId}/save`, {
      method: 'POST',
      body: { saved },
    }),
  pinnedMessages: (channelId: string) =>
    request<PinnedMessagesResponse>(`/channels/${channelId}/pinned`),
  savedMessages: (workspaceId: string) =>
    request<SavedMessagesResponse>(`/workspaces/${workspaceId}/saved`),
  activity: (workspaceId: string) =>
    request<ActivityResponse>(`/workspaces/${workspaceId}/activity`),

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
  markRead: (channelId: string, seq: number) =>
    request<{ lastReadSeq: number }>(`/channels/${channelId}/read`, {
      method: 'POST',
      body: { seq },
    }),
  search: (
    workspaceId: string,
    params: { q: string; channelId?: string; authorId?: string },
    signal?: AbortSignal,
  ) => {
    const search = new URLSearchParams({ q: params.q })
    if (params.channelId) search.set('channelId', params.channelId)
    if (params.authorId) search.set('authorId', params.authorId)
    return request<SearchResponse>(`/workspaces/${workspaceId}/search?${search.toString()}`, {
      signal,
    })
  },
  uploadFile: async (workspaceId: string, file: File): Promise<Attachment> => {
    const form = new FormData()
    form.append('file', file, file.name)
    let response: Response
    try {
      response = await fetch(`/api/workspaces/${workspaceId}/files`, {
        method: 'POST',
        credentials: 'include',
        body: form,
      })
    } catch {
      throw new ApiError('No se pudo subir el archivo. Revisa la conexión local.', 0, 'NETWORK')
    }
    if (!response.ok) throw await parseError(response)
    return (await response.json()) as Attachment
  },
}
