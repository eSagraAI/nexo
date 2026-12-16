import type { AgentApproval, AgentTurnState, UserSummary, WorkspaceMember } from '@nexo/shared'
import { Bot, ShieldAlert, Square, Wrench } from 'lucide-react'
import { useState } from 'react'
import { cn } from '../lib/format'
import { RichText } from '../lib/rich-text'
import { Avatar } from './Avatar'

/** Turno activo tal como lo pinta el cliente: estado del servidor + texto acumulado. */
export interface AgentStreamState extends AgentTurnState {
  text: string
}

interface AgentStreamProps {
  turn: AgentStreamState
  member: WorkspaceMember | UserSummary | undefined
  approvals: AgentApproval[]
  mentionNames: string[]
  onDecideApproval: (approvalId: string, optionId: string) => Promise<void>
  onCancelTurn: (turnId: string) => Promise<void>
}

const TOOL_STATUS: Record<string, string> = {
  pending: 'pendiente',
  in_progress: 'en curso',
  completed: 'completada',
  failed: 'fallida',
  simulated: 'simulada (no ejecutada)',
}

function formatInput(input: unknown): string | null {
  if (input === null || input === undefined) return null
  try {
    const text = typeof input === 'string' ? input : JSON.stringify(input, null, 2)
    return text.length > 320 ? `${text.slice(0, 319)}…` : text
  } catch {
    return null
  }
}

export function AgentStream({
  turn,
  member,
  approvals,
  mentionNames,
  onDecideApproval,
  onCancelTurn,
}: AgentStreamProps) {
  const [busyApproval, setBusyApproval] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const name = member?.name ?? 'Agente'
  const toolStatus = turn.tool ? (TOOL_STATUS[turn.tool.status] ?? turn.tool.status) : ''
  const pending = approvals.filter(
    (approval) => approval.turnId === turn.id && approval.status === 'pending',
  )

  const decide = async (approvalId: string, optionId: string) => {
    if (busyApproval) return
    setBusyApproval(optionId)
    try {
      await onDecideApproval(approvalId, optionId)
    } finally {
      setBusyApproval(null)
    }
  }

  const stop = async () => {
    if (stopping) return
    setStopping(true)
    try {
      await onCancelTurn(turn.id)
    } finally {
      setStopping(false)
    }
  }

  const statusLabel =
    pending.length > 0 || turn.status === 'waiting_approval'
      ? 'esperando aprobación'
      : turn.tool
        ? `herramienta: ${toolStatus}`
        : 'escribiendo…'

  return (
    <article className="message agent-stream" aria-label={`Respuesta en curso de ${name}`}>
      <div className="msg-gutter">
        <Avatar name={name} color={member?.avatarColor} size={38} agent presence="online" />
      </div>
      <div className="msg-main">
        <header className="msg-head">
          <strong className="msg-author">{name}</strong>
          <span className="msg-flag is-agent">
            <Bot size={11} aria-hidden="true" />
            Agente
          </span>
          {turn.testMode && <span className="agent-badge">Modo de prueba</span>}
          <span className="msg-time agent-stream-status" role="status">
            {statusLabel}
          </span>
        </header>

        {turn.tool && (
          <div className={cn('agent-tool', `is-${turn.tool.status}`)}>
            <Wrench size={13} aria-hidden="true" />
            <span>{turn.tool.title}</span>
            <em>{toolStatus}</em>
          </div>
        )}

        {turn.previews.map((preview) => (
          <div className="agent-tool is-warning" key={`${preview.toolCallId}-${preview.title}`}>
            <Wrench size={13} aria-hidden="true" />
            <span>
              Habría hecho: {preview.title} ({preview.kind ?? 'other'})
            </span>
            <em>no ejecutada</em>
          </div>
        ))}

        {turn.text ? (
          <div className="msg-content agent-stream-text">
            <RichText content={turn.text} mentionNames={mentionNames} />
            <span className="stream-caret" aria-hidden="true" />
          </div>
        ) : (
          pending.length === 0 &&
          !turn.tool &&
          turn.previews.length === 0 && (
            <div className="agent-typing">
              <i className="typing-dots" aria-hidden="true">
                <b />
                <b />
                <b />
              </i>
              Escribiendo…
            </div>
          )
        )}

        {pending.map((approval) => {
          const input = formatInput(approval.input)
          return (
            <fieldset
              className="agent-approval"
              aria-label={`Aprobación pendiente: ${approval.title}`}
              key={approval.id}
            >
              <div className="agent-approval-head">
                <ShieldAlert size={16} aria-hidden="true" />
                <div>
                  <strong>{approval.title}</strong>
                  <span>
                    {approval.kind ? `Tipo: ${approval.kind}. ` : ''}
                    {approval.simulated
                      ? 'Modo de prueba: aunque apruebes, la acción no se ejecutará.'
                      : `${name} necesita permiso para continuar.`}
                  </span>
                </div>
              </div>
              {input && <pre className="agent-approval-input">{input}</pre>}
              <div className="agent-approval-actions">
                {approval.options.map((option) => (
                  <button
                    key={option.optionId}
                    type="button"
                    className={cn(
                      'btn-sm',
                      option.kind.startsWith('allow') ? 'btn-primary' : 'btn-secondary',
                    )}
                    disabled={busyApproval !== null}
                    onClick={() => void decide(approval.id, option.optionId)}
                  >
                    {busyApproval === option.optionId ? 'Enviando…' : option.name}
                  </button>
                ))}
              </div>
            </fieldset>
          )
        })}

        <div className="agent-stream-actions">
          <button
            type="button"
            className="btn-ghost btn-sm agent-stop"
            onClick={() => void stop()}
            disabled={stopping}
          >
            <Square size={11} aria-hidden="true" />
            {stopping ? 'Deteniendo…' : 'Detener turno'}
          </button>
        </div>
      </div>
    </article>
  )
}
