import {
  AGENT_TOOL_KINDS,
  type AgentApprovalPolicy,
  type AgentApprovalRule,
  type AgentLimits,
  type AgentSummary,
  type BootstrapResponse,
} from '@nexo/shared'
import { LoaderCircle } from 'lucide-react'
import { type FormEvent, useMemo, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import { formatLimitAlert, formatUsage, POLICY_LABELS, toolKindLabel } from '../lib/agents'
import { cn } from '../lib/format'
import { Modal } from './Modal'

interface AgentSettingsModalProps {
  boot: BootstrapResponse
  agent: AgentSummary
  onClose: () => void
  onSaved: (agent: AgentSummary) => void | Promise<void>
}

interface EditableRule {
  key: number
  channelId: string
  toolKind: string
  policy: AgentApprovalPolicy
}

const POLICIES: AgentApprovalPolicy[] = ['always', 'outside_test', 'never']

function messageOf(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo guardar la configuración del agente.'
}

export default function AgentSettingsModal({
  boot,
  agent,
  onClose,
  onSaved,
}: AgentSettingsModalProps) {
  const [testMode, setTestMode] = useState(agent.testMode)
  const [limits, setLimits] = useState<Record<keyof AgentLimits, string>>({
    maxTurnsPerHour: String(agent.limits.maxTurnsPerHour),
    maxTurnsPerDay: String(agent.limits.maxTurnsPerDay),
    maxTokensPerDay: String(agent.limits.maxTokensPerDay),
    maxCostPerDayUsd: String(agent.limits.maxCostPerDayUsd),
    turnTimeoutSeconds: String(agent.limits.turnTimeoutSeconds),
  })
  const nextKey = useRef(1)
  const [rules, setRules] = useState<EditableRule[]>(() =>
    agent.approvalRules.map((rule, index) => ({
      key: index,
      channelId: rule.channelId ?? '',
      toolKind: rule.toolKind,
      policy: rule.policy,
    })),
  )
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const firstAlert = agent.limitStatus.alerts[0]

  const channelOptions = useMemo(
    () =>
      boot.channels.filter(
        (channel) =>
          agent.channelIds.includes(channel.id) ||
          rules.some((rule) => rule.channelId === channel.id),
      ),
    [agent.channelIds, boot.channels, rules],
  )
  const toolKinds = useMemo(
    () => [...new Set<string>([...AGENT_TOOL_KINDS, ...rules.map((rule) => rule.toolKind)])],
    [rules],
  )

  const setLimit = (key: keyof AgentLimits, value: string) => {
    setLimits((current) => ({ ...current, [key]: value }))
  }

  const updateRule = (key: number, patch: Partial<Omit<EditableRule, 'key'>>) => {
    setRules((current) => current.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)))
  }

  const addRule = () => {
    const key = nextKey.current
    nextKey.current += 1
    setRules((current) => [
      ...current,
      { key, channelId: '', toolKind: '*', policy: 'outside_test' },
    ])
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    setError(null)
    const parsed: AgentLimits = {
      maxTurnsPerHour: Number(limits.maxTurnsPerHour),
      maxTurnsPerDay: Number(limits.maxTurnsPerDay),
      maxTokensPerDay: Number(limits.maxTokensPerDay),
      maxCostPerDayUsd: Number(limits.maxCostPerDayUsd),
      turnTimeoutSeconds: Number(limits.turnTimeoutSeconds),
    }
    const valid =
      Number.isInteger(parsed.maxTurnsPerHour) &&
      Number.isInteger(parsed.maxTurnsPerDay) &&
      Number.isInteger(parsed.maxTokensPerDay) &&
      parsed.maxTurnsPerHour > 0 &&
      parsed.maxTurnsPerDay > 0 &&
      parsed.maxTokensPerDay > 0 &&
      Number.isFinite(parsed.maxCostPerDayUsd) &&
      parsed.maxCostPerDayUsd > 0 &&
      Number.isFinite(parsed.turnTimeoutSeconds) &&
      parsed.turnTimeoutSeconds > 0
    if (!valid) {
      setError('Los límites deben ser números positivos; turnos y tokens deben ser enteros.')
      return
    }
    const approvalRules: AgentApprovalRule[] = rules.map((rule) => ({
      channelId: rule.channelId || null,
      toolKind: rule.toolKind,
      policy: rule.policy,
    }))
    setSubmitting(true)
    try {
      const result = await api.updateAgent(boot.workspace.id, agent.id, {
        testMode,
        limits: parsed,
        approvalRules,
      })
      await onSaved(result.agent)
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title={`Configurar ${agent.name}`}
      subtitle="Límites de uso, modo de prueba y políticas de aprobación por agente y canal."
      size="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="agent-settings-form"
            className="btn-primary"
            disabled={submitting}
          >
            {submitting && <LoaderCircle size={15} className="spin" aria-hidden="true" />}
            Guardar cambios
          </button>
        </>
      }
    >
      <form id="agent-settings-form" className="form-stack" onSubmit={submit}>
        <label className={cn('agent-channel-option', testMode && 'is-selected')}>
          <input
            type="checkbox"
            checked={testMode}
            onChange={(event) => setTestMode(event.target.checked)}
          />
          <span>
            <strong>Modo de prueba</strong>
            <em>Lee y propone, pero ninguna acción con efecto real se ejecuta.</em>
          </span>
        </label>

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

        <fieldset className="field">
          <legend>Límites del agente</legend>
          <div className="field-row">
            <label className="field">
              <span>Turnos por hora</span>
              <input
                type="number"
                min={1}
                step={1}
                value={limits.maxTurnsPerHour}
                onChange={(event) => setLimit('maxTurnsPerHour', event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Turnos por día</span>
              <input
                type="number"
                min={1}
                step={1}
                value={limits.maxTurnsPerDay}
                onChange={(event) => setLimit('maxTurnsPerDay', event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Tokens por día</span>
              <input
                type="number"
                min={1}
                step={1}
                value={limits.maxTokensPerDay}
                onChange={(event) => setLimit('maxTokensPerDay', event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Coste máximo diario (USD)</span>
              <input
                type="number"
                min={0.01}
                step={0.01}
                value={limits.maxCostPerDayUsd}
                onChange={(event) => setLimit('maxCostPerDayUsd', event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>Tiempo máximo por turno (s)</span>
              <input
                type="number"
                min={1}
                step={1}
                value={limits.turnTimeoutSeconds}
                onChange={(event) => setLimit('turnTimeoutSeconds', event.target.value)}
                required
              />
            </label>
          </div>
          <p className="agent-note">
            Uso actual: {formatUsage(agent)} · {agent.usage.tokensLastDay} tokens ·{' '}
            {agent.usage.costLastDayUsd.toFixed(2)} USD.
          </p>
          <small>
            El tope de tokens y coste solo se aplica si el adaptador informa uso en ACP.
          </small>
        </fieldset>

        <fieldset className="field">
          <legend>Políticas de aprobación</legend>
          <p className="agent-note">
            Sin reglas, toda herramienta pide aprobación humana. La regla del canal concreto tiene
            prioridad sobre la general; dentro de cada una, la herramienta concreta sobre
            «cualquiera».
          </p>
          {rules.length === 0 ? (
            <p className="agent-note">No hay reglas: se pide aprobación siempre.</p>
          ) : (
            <div className="agent-rules-editor">
              {rules.map((rule) => (
                <div className="agent-rule-row" key={rule.key}>
                  <label className="field">
                    <span>Canal</span>
                    <select
                      value={rule.channelId}
                      onChange={(event) => updateRule(rule.key, { channelId: event.target.value })}
                    >
                      <option value="">Todos los canales</option>
                      {channelOptions.map((channel) => (
                        <option key={channel.id} value={channel.id}>
                          #{channel.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Herramienta</span>
                    <select
                      value={rule.toolKind}
                      onChange={(event) => updateRule(rule.key, { toolKind: event.target.value })}
                    >
                      {toolKinds.map((kind) => (
                        <option key={kind} value={kind}>
                          {toolKindLabel(kind)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Política</span>
                    <select
                      value={rule.policy}
                      onChange={(event) =>
                        updateRule(rule.key, { policy: event.target.value as AgentApprovalPolicy })
                      }
                    >
                      {POLICIES.map((policy) => (
                        <option key={policy} value={policy}>
                          {POLICY_LABELS[policy]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() =>
                      setRules((current) => current.filter((item) => item.key !== rule.key))
                    }
                  >
                    Quitar
                  </button>
                </div>
              ))}
            </div>
          )}
          <button type="button" className="btn-secondary btn-sm" onClick={addRule}>
            Añadir regla
          </button>
        </fieldset>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}
