import type {
  AutomationRule,
  AutomationRun,
  AutomationRunStatus,
  AutomationsOverviewResponse,
  BootstrapResponse,
  User,
} from '@nexo/shared'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  History,
  LoaderCircle,
  MinusCircle,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { ApiError, api } from '../api'
import '../styles/automations.css'
import {
  describeAction,
  describeTrigger,
  formatAutomationDate,
  formatAutomationRelative,
  ruleSummary,
  runStatusLabel,
  stepStatusLabel,
  triggerLabel,
} from '../lib/automations'
import { cn } from '../lib/format'

const AutomationEditor = lazy(() => import('./AutomationEditor'))

interface AutomationsPanelProps {
  boot: BootstrapResponse
  me: User
  refreshKey: number
  onClose: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function RunStatusIcon({ status }: { status: AutomationRunStatus }) {
  if (status === 'success') return <CheckCircle2 size={14} aria-hidden="true" />
  if (status === 'partial') return <AlertTriangle size={14} aria-hidden="true" />
  if (status === 'failed') return <XCircle size={14} aria-hidden="true" />
  return <MinusCircle size={14} aria-hidden="true" />
}

function RunDetails({ run }: { run: AutomationRun }) {
  return (
    <li className="automation-run">
      <div className="automation-run-head">
        <span className={cn('automation-run-status', `is-${run.status}`)}>
          <RunStatusIcon status={run.status} />
          {runStatusLabel(run.status)}
        </span>
        <time dateTime={run.startedAt} title={formatAutomationDate(run.startedAt)}>
          {formatAutomationRelative(run.startedAt)}
        </time>
      </div>
      <p className="automation-run-trigger">{run.triggerSummary || 'Ejecución manual'}</p>
      {run.error && <p className="automation-run-error">{run.error}</p>}
      {run.steps.length > 0 && (
        <ol className="automation-run-steps">
          {run.steps.map((step) => (
            <li key={`${run.id}-${step.actionId}`} className={cn(`is-${step.status}`)}>
              <span className="automation-step-status">{stepStatusLabel(step.status)}</span>
              <span>{step.summary}</span>
              {step.error && <em>{step.error}</em>}
            </li>
          ))}
        </ol>
      )}
    </li>
  )
}

export default function AutomationsPanel({
  boot,
  me,
  refreshKey,
  onClose,
  onToast,
}: AutomationsPanelProps) {
  const [data, setData] = useState<AutomationsOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expandedRuleId, setExpandedRuleId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [editor, setEditor] = useState<{ rule: AutomationRule | null } | null>(null)

  const myRole = boot.members.find((member) => member.id === me.id)?.role ?? 'member'
  const canManage = myRole === 'owner' || myRole === 'admin'

  const load = useCallback(async () => {
    try {
      const result = await api.automations(boot.workspace.id)
      setData(result)
      setError(null)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setLoading(false)
    }
  }, [boot.workspace.id])

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey fuerza recarga tras eventos en directo.
  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const runsByRule = useMemo(() => {
    const map = new Map<string, AutomationRun[]>()
    for (const run of data?.runs ?? []) {
      const list = map.get(run.ruleId) ?? []
      list.push(run)
      map.set(run.ruleId, list)
    }
    return map
  }, [data?.runs])

  const toggleRule = async (rule: AutomationRule) => {
    if (busyId) return
    setBusyId(rule.id)
    try {
      const result = await api.toggleAutomation(boot.workspace.id, rule.id, !rule.enabled)
      onToast(
        result.rule.enabled
          ? `Regla «${result.rule.name}» activada.`
          : `Regla «${result.rule.name}» pausada.`,
        'success',
      )
      await load()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const duplicateRule = async (rule: AutomationRule) => {
    if (busyId) return
    setBusyId(rule.id)
    try {
      const result = await api.duplicateAutomation(boot.workspace.id, rule.id)
      onToast(`Regla duplicada como «${result.rule.name}».`, 'success')
      await load()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const deleteRule = async (rule: AutomationRule) => {
    if (busyId) return
    setBusyId(rule.id)
    try {
      await api.deleteAutomation(boot.workspace.id, rule.id)
      setConfirmDeleteId(null)
      if (expandedRuleId === rule.id) setExpandedRuleId(null)
      onToast(`Regla «${rule.name}» eliminada.`, 'info')
      await load()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const rules = data?.rules ?? []
  const audit = data?.audit ?? []
  const limits = data?.limits

  return (
    <aside className="panel automations-panel" aria-label="Automatizaciones">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>
            <Zap size={18} aria-hidden="true" />
            Automatizaciones
            {rules.length > 0 && <span className="panel-count">{rules.length}</span>}
          </h2>
          <p>Reglas y agentes que mueven Nexo</p>
        </div>
        <div className="panel-head-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => void load()}
            aria-label="Actualizar automatizaciones"
            title="Actualizar"
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Cerrar automatizaciones"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="panel-scroll">
        {!canManage && (
          <div className="automation-notice" role="status">
            <ShieldCheck size={16} aria-hidden="true" />
            <p>
              Solo los administradores del espacio pueden crear o editar reglas. Puedes consultar
              las reglas y su historial.
            </p>
          </div>
        )}

        {canManage && (
          <button
            type="button"
            className="btn-primary btn-sm automation-create-btn"
            onClick={() => setEditor({ rule: null })}
          >
            <Plus size={15} aria-hidden="true" />
            Nueva regla
          </button>
        )}

        {limits && (
          <p className="automation-limits">
            <ShieldCheck size={13} aria-hidden="true" />
            Hasta {limits.maxRunsPerMinute} ejecuciones por minuto por regla ·{' '}
            {limits.maxChainDepth} reglas encadenadas como máximo · {limits.maxActions} acciones por
            regla.
          </p>
        )}

        {loading && !data ? (
          <div className="panel-loading" role="status">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Cargando automatizaciones…
          </div>
        ) : error ? (
          <div className="automation-error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>
              Reintentar
            </button>
          </div>
        ) : rules.length === 0 ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Zap size={26} aria-hidden="true" />
            </span>
            <h3>Sin automatizaciones todavía</h3>
            <p>
              Crea una regla para avisar de incidencias, abrir temas, añadir filas a una lista o
              pedir a un agente que responda con el contexto de un mensaje.
            </p>
            {canManage && (
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => setEditor({ rule: null })}
              >
                <Plus size={15} aria-hidden="true" />
                Crear la primera regla
              </button>
            )}
          </div>
        ) : (
          <ul className="automation-rule-list">
            {rules.map((rule) => {
              const runs = runsByRule.get(rule.id) ?? []
              const latest = runs[0]
              const expanded = expandedRuleId === rule.id
              const busy = busyId === rule.id
              const confirming = confirmDeleteId === rule.id
              return (
                <li key={rule.id} className={cn('automation-rule', rule.enabled && 'is-enabled')}>
                  <div className="automation-rule-head">
                    <div className="automation-rule-title">
                      <h3>{rule.name}</h3>
                      <span className={cn('automation-state', rule.enabled ? 'is-on' : 'is-off')}>
                        {rule.enabled ? 'Activa' : 'Pausada'}
                      </span>
                    </div>
                    {canManage && (
                      <div className="automation-rule-actions">
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => void toggleRule(rule)}
                          disabled={busy}
                          aria-label={rule.enabled ? `Pausar ${rule.name}` : `Activar ${rule.name}`}
                        >
                          {rule.enabled ? (
                            <Pause size={13} aria-hidden="true" />
                          ) : (
                            <Play size={13} aria-hidden="true" />
                          )}
                          {rule.enabled ? 'Pausar' : 'Activar'}
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => setEditor({ rule })}
                          disabled={busy}
                          aria-label={`Editar ${rule.name}`}
                          title="Editar"
                        >
                          <Pencil size={15} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => void duplicateRule(rule)}
                          disabled={busy}
                          aria-label={`Duplicar ${rule.name}`}
                          title="Duplicar"
                        >
                          <Copy size={15} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="icon-btn automation-remove"
                          onClick={() => setConfirmDeleteId(rule.id)}
                          disabled={busy}
                          aria-label={`Borrar ${rule.name}`}
                          title="Borrar"
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  {rule.description && <p className="automation-rule-desc">{rule.description}</p>}

                  <dl className="automation-rule-flow">
                    <div>
                      <dt>Disparador</dt>
                      <dd>
                        <strong>{triggerLabel(rule.triggerType)}</strong>
                        <span>{describeTrigger(rule.triggerType, rule.triggerConfig, boot)}</span>
                      </dd>
                    </div>
                    <div>
                      <dt>Acciones</dt>
                      <dd>
                        <ol>
                          {rule.actions.map((action) => (
                            <li key={action.id}>{describeAction(action, boot)}</li>
                          ))}
                        </ol>
                      </dd>
                    </div>
                  </dl>

                  <p className="automation-rule-summary">{ruleSummary(rule, boot)}</p>

                  {confirming && (
                    <div
                      className="automation-confirm"
                      role="alertdialog"
                      aria-label="Confirmar borrado"
                    >
                      <p>¿Borrar «{rule.name}»? También se perderá su historial de ejecuciones.</p>
                      <div>
                        <button
                          type="button"
                          className="btn-danger btn-sm"
                          onClick={() => void deleteRule(rule)}
                          disabled={busy}
                        >
                          Borrar regla
                        </button>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={busy}
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="automation-rule-foot">
                    {latest ? (
                      <span className={cn('automation-last-run', `is-${latest.status}`)}>
                        <RunStatusIcon status={latest.status} />
                        Última: {runStatusLabel(latest.status)} ·{' '}
                        <time
                          dateTime={latest.startedAt}
                          title={formatAutomationDate(latest.startedAt)}
                        >
                          {formatAutomationRelative(latest.startedAt)}
                        </time>
                      </span>
                    ) : (
                      <span className="automation-last-run is-none">
                        <Clock size={13} aria-hidden="true" />
                        Todavía no se ha ejecutado
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn-ghost btn-sm automation-history-toggle"
                      onClick={() => setExpandedRuleId(expanded ? null : rule.id)}
                      aria-expanded={expanded}
                    >
                      <History size={14} aria-hidden="true" />
                      Historial ({runs.length})
                      {expanded ? (
                        <ChevronUp size={14} aria-hidden="true" />
                      ) : (
                        <ChevronDown size={14} aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  {expanded && (
                    <div className="automation-history">
                      {runs.length === 0 ? (
                        <p className="automation-hint">
                          Aún no hay ejecuciones. Cuando la regla se dispare, verás aquí la hora, el
                          resultado y el error si lo hubo.
                        </p>
                      ) : (
                        <ol className="automation-run-list">
                          {runs.map((run) => (
                            <RunDetails key={run.id} run={run} />
                          ))}
                        </ol>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        {audit.length > 0 && (
          <details className="automation-audit">
            <summary>
              <ShieldCheck size={14} aria-hidden="true" />
              Auditoría reciente ({audit.length})
            </summary>
            <ul>
              {audit.slice(0, 30).map((entry) => (
                <li key={entry.id}>
                  <div>
                    <strong>{entry.summary}</strong>
                    <span>
                      {entry.actorName} · {formatAutomationRelative(entry.createdAt)} · {entry.type}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {editor && (
        <Suspense
          fallback={
            <div className="modal-layer">
              <div className="modal-card modal-xl">
                <div className="panel-loading" role="status">
                  <LoaderCircle size={18} className="spin" aria-hidden="true" />
                  Abriendo editor…
                </div>
              </div>
            </div>
          }
        >
          <AutomationEditor
            boot={boot}
            me={me}
            rule={editor.rule}
            onClose={() => setEditor(null)}
            onSaved={async () => {
              await load()
            }}
            onToast={onToast}
          />
        </Suspense>
      )}
    </aside>
  )
}
