import type {
  AgentApproval,
  BootstrapResponse,
  ChannelSummary,
  DraftSummary,
  Message,
  User,
} from '@nexo/shared'
import { Hash, LoaderCircle, Lock, MessageCircle, X } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import type { AppLinkType } from '../lib/app-links'
import { AgentStream, type AgentStreamState } from './AgentStream'
import { Composer } from './Composer'
import { MessageItem } from './MessageItem'

export interface ThreadState {
  parent: Message
  replies: Message[]
  loading: boolean
}

interface ThreadPanelProps {
  thread: ThreadState | null
  channel: ChannelSummary | null
  me: User
  boot: BootstrapResponse
  highlightMessageId: string | null
  hasDraft?: boolean
  onDraftStateChange?: (
    channelId: string,
    threadId: string | null,
    draft: DraftSummary | null,
  ) => void
  agentTurns: AgentStreamState[]
  approvals: AgentApproval[]
  onDecideApproval: (approvalId: string, optionId: string) => Promise<void>
  onCancelTurn: (turnId: string) => Promise<void>
  onClose: () => void
  onSend: (
    content: string,
    files: File[],
    embed?: { type: 'note' | 'list'; id: string } | null,
  ) => Promise<boolean>
  onScheduleMessage: (
    content: string,
    scheduledFor: string,
    embed?: { type: 'note' | 'list'; id: string } | null,
    parentId?: string | null,
  ) => Promise<boolean>
  onRemind: (message: Message) => void
  onOpenAppLink: (type: AppLinkType, id: string) => void
  onTyping: () => void
  onStopTyping: () => void
  onReact: (messageId: string, emoji: string) => void
  onEdit: (messageId: string, content: string) => Promise<boolean>
  onDelete: (message: Message) => void
  onPin: (message: Message) => void
  onSave: (message: Message) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

export function ThreadPanel({
  thread,
  channel,
  me,
  boot,
  highlightMessageId,
  hasDraft = false,
  onDraftStateChange,
  agentTurns,
  approvals,
  onDecideApproval,
  onCancelTurn,
  onClose,
  onSend,
  onScheduleMessage,
  onRemind,
  onOpenAppLink,
  onTyping,
  onStopTyping,
  onReact,
  onEdit,
  onDelete,
  onPin,
  onSave,
  onToast,
}: ThreadPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const streamKeyRef = useRef('')
  const lastChannelRef = useRef<string | null>(null)
  const prevCountRef = useRef(0)

  const mentionNames = useMemo(
    () => [
      ...new Set(boot.members.map((member) => member.name.trim().split(/\s+/)[0] ?? member.name)),
    ],
    [boot.members],
  )

  const parentId = thread?.parent.id ?? null
  const replyCount = thread?.replies.length ?? 0
  const threadStreams = useMemo(
    () =>
      agentTurns
        .filter((turn) => Boolean(parentId) && turn.parentId === parentId)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
    [agentTurns, parentId],
  )
  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    if (threadStreams.length === 0) {
      streamKeyRef.current = ''
      return
    }
    const key = threadStreams.map((turn) => turn.id).join(',')
    const started = key !== streamKeyRef.current
    streamKeyRef.current = key
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 220
    if (started || nearBottom) element.scrollTo({ top: element.scrollHeight, behavior: 'instant' })
  }, [threadStreams])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const threadChanged = lastChannelRef.current !== parentId
    if (threadChanged) {
      lastChannelRef.current = parentId
      prevCountRef.current = replyCount
      element.scrollTop = element.scrollHeight
      return
    }
    if (highlightMessageId) {
      const target = document.getElementById(`message-${highlightMessageId}`)
      if (target) {
        target.scrollIntoView({ block: 'center' })
        prevCountRef.current = replyCount
        return
      }
    }
    if (replyCount > prevCountRef.current) {
      element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
    }
    prevCountRef.current = replyCount
  }, [replyCount, parentId, highlightMessageId])

  const channelLabel = channel
    ? channel.kind === 'dm'
      ? `con ${channel.name}`
      : `en #${channel.name}`
    : ''

  return (
    <aside className="panel" aria-label="Hilo de conversación">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>
            Hilo
            {thread && replyCount > 0 && <span className="panel-count">{replyCount}</span>}
            {hasDraft && <span className="panel-draft-tag">Borrador</span>}
          </h2>
          <p>{channelLabel}</p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar hilo">
          <X size={18} />
        </button>
      </header>

      <div className="panel-scroll" ref={scrollRef}>
        {!thread ? (
          <div className="panel-loading">
            <LoaderCircle size={20} className="spin" aria-hidden="true" />
            Abriendo hilo…
          </div>
        ) : (
          <>
            <div className="thread-parent">
              <MessageItem
                message={thread.parent}
                me={me}
                members={boot.members}
                mentionNames={mentionNames}
                inThread
                readOnly={Boolean(channel?.archived)}
                highlight={highlightMessageId === thread.parent.id}
                onReact={onReact}
                onEdit={onEdit}
                onDelete={onDelete}
                onPin={onPin}
                onSave={onSave}
                onRemind={onRemind}
                onOpenAppLink={onOpenAppLink}
                onToast={onToast}
              />
            </div>

            <div className="thread-divider">
              <span>
                <MessageCircle size={14} aria-hidden="true" />
                {thread.loading
                  ? 'Cargando respuestas…'
                  : replyCount === 0
                    ? 'Sin respuestas todavía'
                    : `${replyCount} ${replyCount === 1 ? 'respuesta' : 'respuestas'}`}
              </span>
            </div>

            {thread.loading && replyCount === 0 && threadStreams.length === 0 ? (
              <div className="panel-loading">
                <LoaderCircle size={18} className="spin" aria-hidden="true" />
                Cargando la conversación…
              </div>
            ) : replyCount === 0 && threadStreams.length === 0 ? (
              <div className="thread-empty">
                <span>{channel?.kind === 'private' ? <Lock size={18} /> : <Hash size={18} />}</span>
                <p>Responde aquí para continuar la conversación sin llenar el canal.</p>
              </div>
            ) : (
              <div className="thread-replies">
                {thread.replies.map((reply) => (
                  <MessageItem
                    key={reply.id}
                    message={reply}
                    me={me}
                    members={boot.members}
                    mentionNames={mentionNames}
                    inThread
                    readOnly={Boolean(channel?.archived)}
                    highlight={highlightMessageId === reply.id}
                    onReact={onReact}
                    onEdit={onEdit}
                    onDelete={onDelete}
                    onPin={onPin}
                    onSave={onSave}
                    onRemind={onRemind}
                    onOpenAppLink={onOpenAppLink}
                    onToast={onToast}
                  />
                ))}
                {threadStreams.map((turn) => (
                  <AgentStream
                    key={`stream-${turn.id}`}
                    turn={turn}
                    member={boot.members.find((member) => member.id === turn.agentId)}
                    approvals={approvals.filter((approval) => approval.turnId === turn.id)}
                    mentionNames={mentionNames}
                    onDecideApproval={onDecideApproval}
                    onCancelTurn={onCancelTurn}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {thread && channel?.archived && (
        <div className="panel-composer archived-note">Canal archivado: solo lectura.</div>
      )}
      {thread && !channel?.archived && (
        <div className="panel-composer">
          <Composer
            key={thread.parent.id}
            compact
            placeholder="Responde en el hilo…"
            draftKey={`thread-${thread.parent.id}`}
            members={boot.members}
            currentUserId={me.id}
            channelId={channel?.id}
            syncDraft
            threadId={thread.parent.id}
            onDraftStateChange={onDraftStateChange}
            onSend={onSend}
            onSchedule={(content, scheduledFor, embed) =>
              onScheduleMessage(content, scheduledFor, embed, thread.parent.id)
            }
            onTyping={onTyping}
            onStopTyping={onStopTyping}
          />
        </div>
      )}
    </aside>
  )
}
