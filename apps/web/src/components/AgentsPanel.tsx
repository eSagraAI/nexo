import type {
  AgentApproval,
  AgentSummary,
  AgentsOverviewResponse,
  BootstrapResponse,
  User,
} from '@nexo/shared'
import {
  Check,
  Copy,
  KeyRound,
  LoaderCircle,
  MessageCircle,
  Plus,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiError, api } from '../api'
import { formatLimitAlert, formatUsage } from '../lib/agents'
import { cn } from '../lib/format'
import { formatRelativeShort } from '../lib/time'
import { Avatar } from './Avatar'

interface AgentsPanelProps {
  boot: BootstrapResponse
  me: User
  refreshKey: number
  onClose: () => void
  onOpenDm: (userId: string) => void
  onCreateAgent: () => void
  onEditAgent: (agent: AgentSummary) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError ? caught.message : 'No se pudo completar la acción.'
}

export default function AgentsPanel({
  boot,
  me,
  refreshKey,
  onClose,
  onOpenDm,
  onCreateAgent,
  onEditAgent,
  onToast,
}: AgentsPanelProps) {
  const [data, setData] = useState<AgentsOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rotated, setRotated] = useState<{ name: string; token: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const myRole = boot.members.find((member) => member.id === me.id)?.role ?? 'member'
  const canManage = myRole === 'owner' || myRole === 'admin'
  const channelById = useMemo(
    () => new Map([...boot.channels, ...boot.dms].map((channel) => [channel.id, channel])),
    [boot.channels, boot.dms],
  )

  const channelLabel = (channelId: string | null): string => {
    if (!channelId) return 'General'
    const channel = channelById.get(channelId)
    if (!channel) return 'Canal'
    return channel.kind === 'dm' ? `DM con ${channel.name}` : `#${channel.name}`
  }

  const load = useCallback(async () => {
    try {
      const result = await api.agentsOverview(boot.workspace.id)
      setData(result)
      setError(null)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setLoading(false)
    }
  }, [boot.workspace.id])

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey fuerza a recargar tras eventos en directo.
  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const decide = async (approvalId: string, optionId: string) => {
    if (busyId) return
    setBusyId(approvalId)
    try {
      await api.decideApproval(approvalId, optionId)
      onToast('Decisión registrada en la auditoría.', 'success')
      await load()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
      await load()
    } finally {
      setBusyId(null)
    }
  }

  const rotate = async (agent: AgentSummary) => {
    if (busyId) return
    setBusyId(agent.id)
    try {
      const result = await api.rotateAgentToken(boot.workspace.id, agent.id)
      setRotated({ name: result.agent.name, token: result.token })
      setCopied(false)
      onToast('Token rotado. La conexión anterior del agente se ha cerrado.', 'success')
      await load()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const toggleTestMode = async (agent: AgentSummary) => {
    if (busyId) return
    setBusyId(agent.id)
    try {
      const result = await api.updateAgent(boot.workspace.id, agent.id, {
        testMode: !agent.testMode,
      })
      onToast(
        result.agent.testMode
          ? `Modo de prueba activado para ${agent.name}.`
          : `Modo de prueba desactivado para ${agent.name}.`,
        'success',
      )
      await load()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const copyRotated = async () => {
    if (!rotated) return
    try {
      await navigator.clipboard.writeText(rotated.token)
      setCopied(true)
      onToast('Token copiado al portapapeles.', 'info')
    } catch {
      onToast('No se pudo copiar. Selecciónalo y cópialo a mano.', 'error')
    }
  }

  const agents = data?.agents ?? []
  const pendingApprovals: AgentApproval[] = data?.pendingApprovals ?? []
  const audit = data?.audit ?? []

  return (
    <aside className="panel agents-panel" aria-label="Agentes">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Agentes</h2>
          <p>
            En {boot.workspace.name} · {agents.length} {agents.length === 1 ? 'agente' : 'agentes'}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar agentes">
          <X size={18} />
        </button>
      </header>

      <div className="panel-scroll">
        {canManage && (
          <button
            type="button"
            className="btn-secondary btn-sm agents-create-btn"
            onClick={onCreateAgent}
          >
            <Plus size={14} aria-hidden="true" />
            Crear agente
          </button>
        )}

        {rotated && (
          <div className="agent-token-box agent-token-rotated">
            <span>Token nuevo de {rotated.name} (se muestra solo esta vez)</span>
            <div className="agent-token-row">
              <code>{rotated.token}</code>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void copyRotated()}
              >
                {copied ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <Copy size={14} aria-hidden="true" />
                )}
                {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          </div>
        )}

        {loading && !data && (
          <div className="panel-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Cargando agentes…
          </div>
        )}
        {error && !data && (
          <div className="panel-empty">
            <p>{error}</p>
            <button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>
              Reintentar
            </button>
          </div>
        )}

        {data && (
          <>
            <div className="members-section-head">
              <span>Agentes del espacio</span>
            </div>
            {agents.length === 0 ? (
              <p className="side-empty">
                Aún no hay agentes en este espacio.
                {canManage
                  ? ' Crea uno para conectar un agente ACP por WebSocket.'
                  : ' Pide a una persona administradora que cree uno.'}
              </p>
            ) : (
              <div className="agent-list">
                {agents.map((agent) => {
                  const firstAlert = agent.limitStatus.alerts[0]
                  return (
                    <div className="agent-card" key={agent.id}>
                      <div className="agent-card-head">
                        <Avatar
                          name={agent.name}
                          color={agent.avatarColor}
                          size={34}
                          agent
                          presence={agent.online ? 'online' : 'offline'}
                        />
                        <div className="agent-card-info">
                          <strong>
                            {agent.name}
                            {agent.title && <em>{agent.title}</em>}
                          </strong>
                          <span className={cn('agent-status', agent.online && 'is-online')}>
                            {agent.online ? 'En línea' : 'Sin conexión'}
                            {agent.activeTurnId ? ' · trabajando' : ''}
                          </span>
                          <div className="agent-card-badges">
                            {agent.testMode && <span className="agent-badge">Modo de prueba</span>}
                            {agent.limitStatus.alerts.length > 0 && (
                              <span
                                className={cn(
                                  'agent-badge',
                                  agent.limitStatus.level === 'reached'
                                    ? 'is-danger'
                                    : 'is-warning',
                                )}
                              >
                                {agent.limitStatus.level === 'reached'
                                  ? 'Límite alcanzado'
                                  : 'Cerca del límite'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      {agent.description && <p className="agent-card-desc">{agent.description}</p>}
                      <div className="agent-card-meta">
                        <span>
                          {agent.adapterName
                            ? `${agent.adapterName}${agent.adapterVersion ? ` ${agent.adapterVersion}` : ''}`
                            : 'Sin conectar por ACP'}
                        </span>
                        <span>
                          {agent.channelIds.length}{' '}
                          {agent.channelIds.length === 1 ? 'canal' : 'canales'}
                        </span>
                      </div>
                      {firstAlert && (
                        <div
                          className={cn(
                            'agent-tool',
                            agent.limitStatus.level === 'reached' ? 'is-failed' : 'is-warning',
                          )}
                          title={agent.limitStatus.alerts.map(formatLimitAlert).join(' · ')}
                        >
                          <span>{formatLimitAlert(firstAlert)}</span>
                        </div>
                      )}
                      <div className="agent-card-meta">
                        <span>{formatUsage(agent)}</span>
                        <span>
                          {agent.usage.tokensLastDay} tok · {agent.usage.costLastDayUsd.toFixed(2)}{' '}
                          USD
                        </span>
                      </div>
                      <div className="agent-card-actions">
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => onOpenDm(agent.id)}
                        >
                          <MessageCircle size={13} aria-hidden="true" />
                          Mensaje directo
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => onEditAgent(agent)}
                            >
                              <Settings size={13} aria-hidden="true" />
                              Configurar
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => void toggleTestMode(agent)}
                              disabled={busyId === agent.id}
                            >
                              {agent.testMode ? 'Salir de prueba' : 'Activar prueba'}
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => void rotate(agent)}
                              disabled={busyId === agent.id}
                            >
                              <KeyRound size={13} aria-hidden="true" />
                              {busyId === agent.id ? 'Rotando…' : 'Rotar token'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <div className="members-section-head">
              <span>Aprobaciones pendientes</span>
              {pendingApprovals.length > 0 && (
                <span className="member-chip is-agent">{pendingApprovals.length}</span>
              )}
            </div>
            {pendingApprovals.length === 0 ? (
              <p className="side-empty">No hay aprobaciones pendientes.</p>
            ) : (
              <div className="agent-approval-list">
                {pendingApprovals.map((approval) => (
                  <div className="agent-approval is-panel" key={approval.id}>
                    <div className="agent-approval-head">
                      <ShieldAlert size={16} aria-hidden="true" />
                      <div>
                        <strong>{approval.title}</strong>
                        <span>
                          {approval.agentName} · {channelLabel(approval.channelId)}
                          {approval.simulated
                            ? ' · Modo de prueba: aprobar no ejecuta la acción.'
                            : ''}
                        </span>
                      </div>
                    </div>
                    <div className="agent-approval-actions">
                      {approval.options.map((option) => (
                        <button
                          key={option.optionId}
                          type="button"
                          className={cn(
                            'btn-sm',
                            option.kind.startsWith('allow') ? 'btn-primary' : 'btn-secondary',
                          )}
                          disabled={busyId !== null}
                          onClick={() => void decide(approval.id, option.optionId)}
                        >
                          {option.name}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="members-section-head">
              <span>Auditoría reciente</span>
            </div>
            {audit.length === 0 ? (
              <p className="side-empty">Todavía no hay actividad de agentes.</p>
            ) : (
              <ul className="agent-audit-list">
                {audit.slice(0, 30).map((entry) => (
                  <li key={entry.id} className="agent-audit-row" title={entry.type}>
                    <span className="agent-audit-time">{formatRelativeShort(entry.createdAt)}</span>
                    <div>
                      <strong>{entry.agentName}</strong>
                      <span>{entry.summary}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </aside>
  )
}
