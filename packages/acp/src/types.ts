/**
 * Tipos del Agent Client Protocol (ACP) v1.
 * Referencia pública: https://agentclientprotocol.com/protocol/v1/schema
 * Nexo implementa solo el subconjunto estable que necesita: inicialización,
 * sesiones, turnos con streaming, permisos y cancelación.
 */

export const ACP_PROTOCOL_VERSION = 1

export type JsonRpcId = string | number

export interface JsonRpcError {
  code: number
  message: string
  data?: unknown
}

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id: JsonRpcId
  method: string
  params?: unknown
}

export interface JsonRpcNotification {
  jsonrpc: '2.0'
  method: string
  params?: unknown
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: JsonRpcId | null
  result?: unknown
  error?: JsonRpcError
}

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse

export const RPC_ERRORS = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
  requestCancelled: -32800,
  authRequired: -32000,
} as const

export interface Implementation {
  name: string
  title?: string | null
  version: string
}

export interface FileSystemCapabilities {
  readTextFile?: boolean
  writeTextFile?: boolean
}

export interface ClientCapabilities {
  fs?: FileSystemCapabilities
  terminal?: boolean
  [key: string]: unknown
}

export interface InitializeRequest {
  protocolVersion: number
  clientCapabilities?: ClientCapabilities
  clientInfo?: Implementation | null
}

export interface AuthMethod {
  id: string
  name: string
  description?: string | null
}

export interface AgentCapabilities {
  loadSession?: boolean
  promptCapabilities?: {
    image?: boolean
    audio?: boolean
    embeddedContext?: boolean
  }
  [key: string]: unknown
}

export interface InitializeResponse {
  protocolVersion: number
  agentCapabilities?: AgentCapabilities
  agentInfo?: Implementation | null
  authMethods?: AuthMethod[]
}

export interface AuthenticateRequest {
  methodId: string
}

export type TextContentBlock = { type: 'text'; text: string }
export type ContentBlock = TextContentBlock | { type: string; [key: string]: unknown }

export interface NewSessionRequest {
  cwd: string
  mcpServers: unknown[]
  [key: string]: unknown
}

export interface NewSessionResponse {
  sessionId: string
}

export interface LoadSessionRequest {
  sessionId: string
  cwd: string
  mcpServers: unknown[]
}

export interface PromptRequest {
  sessionId: string
  prompt: ContentBlock[]
}

export type StopReason =
  'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled' | (string & {})

export interface PromptResponse {
  stopReason: StopReason
}

export interface CancelNotification {
  sessionId: string
}

export type ToolKind =
  | 'read'
  | 'edit'
  | 'delete'
  | 'move'
  | 'search'
  | 'execute'
  | 'think'
  | 'fetch'
  | 'switch_mode'
  | 'other'
  | (string & {})

export type ToolCallStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | (string & {})

export interface ToolCallContent {
  type?: string
  content?: ContentBlock
  [key: string]: unknown
}

export interface ToolCallUpdate {
  toolCallId: string
  title?: string | null
  kind?: ToolKind | null
  status?: ToolCallStatus | null
  content?: ToolCallContent[] | null
  rawInput?: unknown
  rawOutput?: unknown
  [key: string]: unknown
}

export interface AgentMessageChunkUpdate {
  sessionUpdate: 'agent_message_chunk'
  content: ContentBlock
  messageId?: string | null
}

export interface ToolCallUpdateNotification {
  sessionUpdate: 'tool_call_update'
  toolCallId: string
  title?: string | null
  kind?: ToolKind | null
  status?: ToolCallStatus | null
  content?: ToolCallContent[] | null
  rawInput?: unknown
  rawOutput?: unknown
  [key: string]: unknown
}

export interface SessionUpdateFallback {
  sessionUpdate: string
  [key: string]: unknown
}

export type SessionUpdate =
  AgentMessageChunkUpdate | ToolCallUpdateNotification | SessionUpdateFallback

export interface SessionNotification {
  sessionId: string
  update: SessionUpdate
}

export type PermissionOptionKind =
  'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | (string & {})

export interface PermissionOption {
  optionId: string
  name: string
  kind: PermissionOptionKind
}

export interface RequestPermissionRequest {
  sessionId: string
  toolCall: ToolCallUpdate
  options: PermissionOption[]
}

export type RequestPermissionOutcome =
  { outcome: 'cancelled' } | { outcome: 'selected'; optionId: string }

export interface RequestPermissionResponse {
  outcome: RequestPermissionOutcome
}

export interface ReadTextFileRequest {
  sessionId: string
  path: string
  line?: number | null
  limit?: number | null
}

export interface ReadTextFileResponse {
  content: string
}

export interface WriteTextFileRequest {
  sessionId: string
  path: string
  content: string
}

export const AGENT_METHODS = {
  initialize: 'initialize',
  authenticate: 'authenticate',
  sessionNew: 'session/new',
  sessionLoad: 'session/load',
  sessionPrompt: 'session/prompt',
  sessionCancel: 'session/cancel',
} as const

export const CLIENT_METHODS = {
  sessionUpdate: 'session/update',
  requestPermission: 'session/request_permission',
  readTextFile: 'fs/read_text_file',
  writeTextFile: 'fs/write_text_file',
} as const

export function isTextContentBlock(block: unknown): block is TextContentBlock {
  return (
    Boolean(block) &&
    typeof block === 'object' &&
    (block as { type?: unknown }).type === 'text' &&
    typeof (block as { text?: unknown }).text === 'string'
  )
}

export function extractText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!content || typeof content !== 'object') return ''
  if (isTextContentBlock(content)) return content.text
  return ''
}
