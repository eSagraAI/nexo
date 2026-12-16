import type {
  AutomationActionConfig,
  AutomationActionType,
  AutomationPreviewResponse,
  AutomationRule,
  AutomationTriggerConfig,
  AutomationTriggerType,
  BootstrapResponse,
  ListDetail,
  ListSummary,
  User,
} from '@nexo/shared'
import { LoaderCircle, Plus, Trash2 } from 'lucide-react'
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, type AutomationRuleInput, api } from '../api'
import { ACTION_OPTIONS, TEMPLATE_VARIABLES, TRIGGER_OPTIONS } from '../lib/automations'
import { Modal } from './Modal'

interface AutomationEditorProps {
  boot: BootstrapResponse
  me: User
  rule: AutomationRule | null
  onClose: () => void
  onSaved: (rule: AutomationRule) => void | Promise<void>
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

interface EditableAction {
  key: string
  id?: string
  type: AutomationActionType
  config: AutomationActionConfig
}

interface ListOption {
  list: ListSummary
  channelName: string
}

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function toLocalDateTimeInput(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function fromLocalDateTimeInput(value: string): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

function VariableChips({ onPick }: { onPick: (token: string) => void }) {
  return (
    <fieldset className="automation-vars">
      <legend className="visually-hidden">Datos del disparo disponibles</legend>
      {TEMPLATE_VARIABLES.map((variable) => (
        <button
          key={variable.token}
          type="button"
          className="automation-var"
          onClick={() => onPick(variable.token)}
          title={`Insertar ${variable.label}`}
        >
          {variable.label}
        </button>
      ))}
    </fieldset>
  )
}

export default function AutomationEditor({
  boot,
  me,
  rule,
  onClose,
  onSaved,
  onToast,
}: AutomationEditorProps) {
  const chatChannels = useMemo(
    () => boot.channels.filter((channel) => channel.channelType === 'chat'),
    [boot.channels],
  )
  const forumChannels = useMemo(
    () => boot.channels.filter((channel) => channel.channelType === 'forum'),
    [boot.channels],
  )
  const humans = useMemo(() => boot.members.filter((member) => !member.isAgent), [boot.members])
  const agents = useMemo(() => boot.members.filter((member) => member.isAgent), [boot.members])
  const timeZone = useMemo(() => browserTimeZone(), [])

  const [name, setName] = useState(rule?.name ?? '')
  const [description, setDescription] = useState(rule?.description ?? '')
  const [enabled, setEnabled] = useState(rule?.enabled ?? false)
  const [triggerType, setTriggerType] = useState<AutomationTriggerType>(
    rule?.triggerType ?? 'message',
  )
  const [triggerConfig, setTriggerConfig] = useState<AutomationTriggerConfig>(() => {
    if (!rule) {
      return { channelId: chatChannels[0]?.id ?? null, contains: '', authorId: null, tag: '' }
    }
    if (rule.triggerType === 'schedule_once') {
      return { at: toLocalDateTimeInput(rule.triggerConfig.at) }
    }
    if (rule.triggerType === 'schedule_daily') {
      return {
        time: rule.triggerConfig.time ?? '09:00',
        timezone: rule.triggerConfig.timezone || timeZone,
      }
    }
    return { ...rule.triggerConfig }
  })
  const nextKey = useRef(1)
  const [actions, setActions] = useState<EditableAction[]>(() => {
    if (rule) {
      return rule.actions.map((action) => ({
        key: action.id,
        id: action.id,
        type: action.type,
        config: { ...action.config },
      }))
    }
    return [
      {
        key: 'new-0',
        type: 'send_message',
        config: {
          channelId: chatChannels[0]?.id ?? '',
          text: '{{autor}} escribió en {{canal}}: {{texto}}\n{{enlace}}',
        },
      },
    ]
  })
  const [addType, setAddType] = useState<AutomationActionType>('send_message')
  const [lists, setLists] = useState<ListOption[]>([])
  const [listsLoading, setListsLoading] = useState(true)
  const [listDetails, setListDetails] = useState<Record<string, ListDetail>>({})
  const requestedLists = useRef(new Set<string>())
  const [preview, setPreview] = useState<AutomationPreviewResponse | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      const results = await Promise.all(
        chatChannels.map(async (channel) => {
          try {
            const response = await api.channelLists(channel.id)
            return response.lists.map((list) => ({ list, channelName: channel.name }))
          } catch {
            return []
          }
        }),
      )
      if (cancelled) return
      const all = results.flat()
      setLists(all)
      setListsLoading(false)
      const firstList = all[0]?.list
      const firstChat = chatChannels[0]
      const firstForum = forumChannels[0]
      const firstHuman = humans.find((member) => member.id !== me.id)
      const firstAgent = agents[0]
      setTriggerConfig((current) => {
        if (
          (triggerType === 'list_row_added' || triggerType === 'list_row_updated') &&
          !current.listId &&
          firstList
        ) {
          return { ...current, listId: firstList.id }
        }
        return current
      })
      setActions((current) =>
        current.map((action) => {
          if (action.type === 'create_list_row' && !action.config.listId && firstList) {
            return { ...action, config: { ...action.config, listId: firstList.id } }
          }
          if (
            (action.type === 'send_message' || action.type === 'mention_agent') &&
            !action.config.channelId &&
            firstChat
          ) {
            return { ...action, config: { ...action.config, channelId: firstChat.id } }
          }
          if (action.type === 'create_forum_topic' && !action.config.forumChannelId && firstForum) {
            return { ...action, config: { ...action.config, forumChannelId: firstForum.id } }
          }
          if (action.type === 'notify_person' && !action.config.userId && firstHuman) {
            return { ...action, config: { ...action.config, userId: firstHuman.id } }
          }
          if (action.type === 'mention_agent' && !action.config.agentId && firstAgent) {
            return { ...action, config: { ...action.config, agentId: firstAgent.id } }
          }
          return action
        }),
      )
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [agents, chatChannels, forumChannels, humans, me.id, triggerType])

  useEffect(() => {
    for (const action of actions) {
      if (action.type !== 'create_list_row') continue
      const listId = action.config.listId
      if (!listId || requestedLists.current.has(listId)) continue
      requestedLists.current.add(listId)
      void api
        .list(listId)
        .then((detail) => setListDetails((current) => ({ ...current, [listId]: detail })))
        .catch(() => undefined)
    }
  }, [actions])

  const changeTriggerType = (next: AutomationTriggerType) => {
    setTriggerType(next)
    setPreview(null)
    if (next === 'message') {
      setTriggerConfig({
        channelId: chatChannels[0]?.id ?? null,
        contains: '',
        authorId: null,
        tag: '',
      })
    } else if (next === 'forum_topic' || next === 'forum_reply') {
      setTriggerConfig({ channelId: forumChannels[0]?.id ?? null })
    } else if (next === 'list_row_added' || next === 'list_row_updated') {
      setTriggerConfig({ listId: lists[0]?.list.id ?? null })
    } else if (next === 'schedule_once') {
      setTriggerConfig({ at: '' })
    } else {
      setTriggerConfig({ time: '09:00', timezone: timeZone })
    }
  }

  const updateTrigger = (patch: Partial<AutomationTriggerConfig>) => {
    setTriggerConfig((current) => ({ ...current, ...patch }))
    setPreview(null)
  }

  const updateAction = (key: string, patch: Partial<EditableAction>) => {
    setActions((current) =>
      current.map((action) => (action.key === key ? { ...action, ...patch } : action)),
    )
    setPreview(null)
  }

  const updateActionConfig = (key: string, patch: Partial<AutomationActionConfig>) => {
    setActions((current) =>
      current.map((action) =>
        action.key === key ? { ...action, config: { ...action.config, ...patch } } : action,
      ),
    )
    setPreview(null)
  }

  const changeActionType = (key: string, next: AutomationActionType) => {
    const defaults: AutomationActionConfig =
      next === 'send_message'
        ? {
            channelId: chatChannels[0]?.id ?? '',
            text: '{{autor}} escribió en {{canal}}: {{texto}}\n{{enlace}}',
          }
        : next === 'create_list_row'
          ? { listId: lists[0]?.list.id ?? '', cells: {}, dueDate: '' }
          : next === 'create_forum_topic'
            ? {
                forumChannelId: forumChannels[0]?.id ?? '',
                title: '{{titulo}}',
                content: '{{autor}} escribió en {{canal}}: {{texto}}\n{{enlace}}',
                tags: [],
              }
            : next === 'notify_person'
              ? {
                  userId: humans.find((member) => member.id !== me.id)?.id ?? '',
                  text: '{{autor}} te avisa desde {{canal}}: {{texto}}\n{{enlace}}',
                }
              : {
                  agentId: agents[0]?.id ?? '',
                  channelId: chatChannels[0]?.id ?? '',
                  text: 'Contexto del disparo: {{autor}} en {{canal}} dijo «{{texto}}». Enlace: {{enlace}}',
                }
    updateAction(key, { type: next, config: defaults })
  }

  const addAction = () => {
    const key = `new-${nextKey.current}`
    nextKey.current += 1
    const defaults: AutomationActionConfig =
      addType === 'send_message'
        ? {
            channelId: chatChannels[0]?.id ?? '',
            text: '{{autor}} escribió en {{canal}}: {{texto}}\n{{enlace}}',
          }
        : addType === 'create_list_row'
          ? { listId: lists[0]?.list.id ?? '', cells: {}, dueDate: '' }
          : addType === 'create_forum_topic'
            ? {
                forumChannelId: forumChannels[0]?.id ?? '',
                title: '{{titulo}}',
                content: '{{autor}} escribió en {{canal}}: {{texto}}\n{{enlace}}',
                tags: [],
              }
            : addType === 'notify_person'
              ? {
                  userId: humans.find((member) => member.id !== me.id)?.id ?? '',
                  text: '{{autor}} te avisa desde {{canal}}: {{texto}}\n{{enlace}}',
                }
              : {
                  agentId: agents[0]?.id ?? '',
                  channelId: chatChannels[0]?.id ?? '',
                  text: 'Contexto del disparo: {{autor}} en {{canal}} dijo «{{texto}}». Enlace: {{enlace}}',
                }
    setActions((current) => [...current, { key, type: addType, config: defaults }])
    setPreview(null)
  }

  const removeAction = (key: string) => {
    setActions((current) => current.filter((action) => action.key !== key))
    setPreview(null)
  }

  const moveAction = (index: number, direction: -1 | 1) => {
    setActions((current) => {
      const target = index + direction
      if (target < 0 || target >= current.length) return current
      const next = [...current]
      const item = next[index]
      const other = next[target]
      if (!item || !other) return current
      next[index] = other
      next[target] = item
      return next
    })
    setPreview(null)
  }

  const appendToken = (key: string, field: 'text' | 'content' | 'title', token: string) => {
    setActions((current) =>
      current.map((action) => {
        if (action.key !== key) return action
        const existing = action.config[field] ?? ''
        const separator = existing && !existing.endsWith(' ') && !existing.endsWith('\n') ? ' ' : ''
        return {
          ...action,
          config: { ...action.config, [field]: `${existing}${separator}${token}` },
        }
      }),
    )
    setPreview(null)
  }

  const buildInput = (): AutomationRuleInput => {
    const trigger: AutomationTriggerConfig = {}
    if (triggerType === 'message') {
      if (triggerConfig.channelId) trigger.channelId = triggerConfig.channelId
      if (triggerConfig.contains?.trim()) trigger.contains = triggerConfig.contains.trim()
      if (triggerConfig.authorId) trigger.authorId = triggerConfig.authorId
      if (triggerConfig.tag?.trim()) trigger.tag = triggerConfig.tag.trim().replace(/^#+/, '')
    } else if (triggerType === 'forum_topic' || triggerType === 'forum_reply') {
      if (triggerConfig.channelId) trigger.channelId = triggerConfig.channelId
    } else if (triggerType === 'list_row_added' || triggerType === 'list_row_updated') {
      if (triggerConfig.listId) trigger.listId = triggerConfig.listId
    } else if (triggerType === 'schedule_once') {
      trigger.at = fromLocalDateTimeInput(triggerConfig.at ?? '')
    } else {
      trigger.time = triggerConfig.time ?? '09:00'
      trigger.timezone = triggerConfig.timezone || timeZone
    }
    return {
      name: name.trim(),
      description: description.trim(),
      enabled,
      triggerType,
      triggerConfig: trigger,
      actions: actions.map((action) => ({
        ...(action.id ? { id: action.id } : {}),
        type: action.type,
        config: action.config,
      })),
    }
  }

  const runPreview = async () => {
    if (previewing || saving) return
    setError(null)
    setPreviewing(true)
    try {
      const result = await api.previewAutomation(boot.workspace.id, {
        ...buildInput(),
        ...(rule ? { ruleId: rule.id } : {}),
      })
      setPreview(result)
    } catch (caught) {
      setError(errorMessage(caught))
      setPreview(null)
    } finally {
      setPreviewing(false)
    }
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving || previewing) return
    setError(null)
    setSaving(true)
    try {
      const input = buildInput()
      const result = rule
        ? await api.updateAutomation(boot.workspace.id, rule.id, input)
        : await api.createAutomation(boot.workspace.id, input)
      onToast(rule ? 'Automatización actualizada.' : 'Automatización creada.', 'success')
      await onSaved(result.rule)
      onClose()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  const actionList = (action: EditableAction) => {
    const listId = action.config.listId ?? ''
    const detail = listId ? listDetails[listId] : undefined
    return (
      <div className="automation-action-fields">
        <label className="field">
          <span>Lista de destino</span>
          <select
            value={listId}
            onChange={(event) => {
              updateActionConfig(action.key, { listId: event.target.value, cells: {} })
            }}
          >
            <option value="">Elige una lista</option>
            {lists.map((option) => (
              <option key={option.list.id} value={option.list.id}>
                {option.list.title} · #{option.channelName}
              </option>
            ))}
          </select>
        </label>
        {listsLoading && <p className="automation-hint">Cargando listas…</p>}
        {!listsLoading && lists.length === 0 && (
          <p className="automation-hint">Crea una lista en un canal para usar esta acción.</p>
        )}
        {detail && (
          <>
            {detail.columns.map((column) => (
              <label className="field" key={column.id}>
                <span>
                  {column.name}
                  {column.options.length > 0 ? ` (${column.options.join(', ')})` : ''}
                </span>
                <input
                  type="text"
                  value={action.config.cells?.[column.id] ?? ''}
                  onChange={(event) =>
                    updateActionConfig(action.key, {
                      cells: { ...(action.config.cells ?? {}), [column.id]: event.target.value },
                    })
                  }
                  placeholder={
                    column.kind === 'person'
                      ? 'ID de persona o {{autorId}}'
                      : column.kind === 'date'
                        ? 'AAAA-MM-DD o {{fecha}}'
                        : 'Valor o {{texto}}'
                  }
                />
              </label>
            ))}
            <label className="field">
              <span>Vencimiento (opcional)</span>
              <input
                type="text"
                value={action.config.dueDate ?? ''}
                onChange={(event) =>
                  updateActionConfig(action.key, { dueDate: event.target.value })
                }
                placeholder="AAAA-MM-DD o {{fecha}}"
              />
            </label>
            <p className="automation-hint">
              Puedes usar datos del disparo en cualquier celda, por ejemplo {'{{texto}}'} o{' '}
              {'{{autor}}'}.
            </p>
          </>
        )}
      </div>
    )
  }

  const actionFields = (action: EditableAction) => {
    if (action.type === 'send_message') {
      return (
        <div className="automation-action-fields">
          <label className="field">
            <span>Canal de destino</span>
            <select
              value={action.config.channelId ?? ''}
              onChange={(event) =>
                updateActionConfig(action.key, { channelId: event.target.value })
              }
            >
              <option value="">Elige un canal</option>
              {chatChannels.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  #{channel.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Mensaje</span>
            <textarea
              rows={3}
              value={action.config.text ?? ''}
              onChange={(event) => updateActionConfig(action.key, { text: event.target.value })}
              placeholder="Escribe el mensaje con datos del disparo"
            />
          </label>
          <VariableChips onPick={(token) => appendToken(action.key, 'text', token)} />
        </div>
      )
    }
    if (action.type === 'create_list_row') return actionList(action)
    if (action.type === 'create_forum_topic') {
      return (
        <div className="automation-action-fields">
          <label className="field">
            <span>Foro de destino</span>
            <select
              value={action.config.forumChannelId ?? ''}
              onChange={(event) =>
                updateActionConfig(action.key, { forumChannelId: event.target.value })
              }
            >
              <option value="">Elige un foro</option>
              {forumChannels.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  #{channel.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Título del tema</span>
            <input
              type="text"
              value={action.config.title ?? ''}
              onChange={(event) => updateActionConfig(action.key, { title: event.target.value })}
              placeholder="Título con datos del disparo"
            />
          </label>
          <label className="field">
            <span>Contenido del tema</span>
            <textarea
              rows={3}
              value={action.config.content ?? ''}
              onChange={(event) => updateActionConfig(action.key, { content: event.target.value })}
              placeholder="Contenido con datos del disparo"
            />
          </label>
          <VariableChips onPick={(token) => appendToken(action.key, 'content', token)} />
          <label className="field">
            <span>Etiquetas (separadas por comas)</span>
            <input
              type="text"
              value={(action.config.tags ?? []).join(', ')}
              onChange={(event) =>
                updateActionConfig(action.key, {
                  tags: event.target.value
                    .split(',')
                    .map((tag) => tag.trim())
                    .filter(Boolean),
                })
              }
              placeholder="automatico, incidencia"
            />
          </label>
        </div>
      )
    }
    if (action.type === 'notify_person') {
      return (
        <div className="automation-action-fields">
          <label className="field">
            <span>Persona a la que avisar</span>
            <select
              value={action.config.userId ?? ''}
              onChange={(event) => updateActionConfig(action.key, { userId: event.target.value })}
            >
              <option value="">Elige una persona</option>
              {humans
                .filter((member) => member.id !== me.id)
                .map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>Texto del aviso</span>
            <textarea
              rows={3}
              value={action.config.text ?? ''}
              onChange={(event) => updateActionConfig(action.key, { text: event.target.value })}
              placeholder="Escribe el aviso"
            />
          </label>
          <VariableChips onPick={(token) => appendToken(action.key, 'text', token)} />
        </div>
      )
    }
    const selectedAgent = agents.find((agent) => agent.id === action.config.agentId)
    const agentChannels = selectedAgent
      ? chatChannels.filter((channel) => channel.memberIds.includes(selectedAgent.id))
      : chatChannels
    return (
      <div className="automation-action-fields">
        <label className="field">
          <span>Agente</span>
          <select
            value={action.config.agentId ?? ''}
            onChange={(event) => {
              const agentId = event.target.value
              const agent = agents.find((candidate) => candidate.id === agentId)
              const validChannel = agent
                ? chatChannels.find((channel) => channel.memberIds.includes(agent.id))?.id
                : action.config.channelId
              updateActionConfig(action.key, {
                agentId,
                ...(validChannel ? { channelId: validChannel } : {}),
              })
            }}
          >
            <option value="">Elige un agente</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </label>
        {agents.length === 0 && (
          <p className="automation-hint">Crea un agente en el panel de Agentes para mencionarlo.</p>
        )}
        <label className="field">
          <span>Canal donde mencionarlo</span>
          <select
            value={action.config.channelId ?? ''}
            onChange={(event) => updateActionConfig(action.key, { channelId: event.target.value })}
          >
            <option value="">Elige un canal</option>
            {agentChannels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                #{channel.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Contexto para el agente</span>
          <textarea
            rows={3}
            value={action.config.text ?? ''}
            onChange={(event) => updateActionConfig(action.key, { text: event.target.value })}
            placeholder="Incluye datos del disparo para que el agente responda con contexto"
          />
        </label>
        <VariableChips onPick={(token) => appendToken(action.key, 'text', token)} />
        <p className="automation-hint">
          La mención respeta los límites, el modo de prueba y las aprobaciones del agente.
        </p>
      </div>
    )
  }

  return (
    <Modal
      title={rule ? 'Editar automatización' : 'Nueva automatización'}
      subtitle="Define un disparador y encadena acciones. Puedes probar la vista previa antes de activarla."
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void runPreview()}
            disabled={previewing || saving}
          >
            {previewing && <LoaderCircle size={15} className="spin" aria-hidden="true" />}
            Vista previa
          </button>
          <button
            type="submit"
            form="automation-editor-form"
            className="btn-primary"
            disabled={saving || previewing}
          >
            {saving && <LoaderCircle size={15} className="spin" aria-hidden="true" />}
            {rule ? 'Guardar cambios' : 'Crear regla'}
          </button>
        </>
      }
    >
      <form id="automation-editor-form" className="automation-editor" onSubmit={submit}>
        {error && (
          <div className="automation-error" role="alert">
            {error}
          </div>
        )}

        <section className="automation-editor-section" aria-labelledby="automation-basics-title">
          <h3 id="automation-basics-title">Datos de la regla</h3>
          <div className="automation-grid-2">
            <label className="field">
              <span>Nombre</span>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                placeholder="Por ejemplo: Avisar de incidencias urgentes"
                required
              />
            </label>
            <label className="field">
              <span>Descripción (opcional)</span>
              <input
                type="text"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={300}
                placeholder="Para qué sirve esta automatización"
              />
            </label>
          </div>
          <label className="automation-check">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            <span>Activar la regla al guardar</span>
          </label>
        </section>

        <section className="automation-editor-section" aria-labelledby="automation-trigger-title">
          <div className="automation-section-head">
            <span className="automation-block-number" aria-hidden="true">
              1
            </span>
            <div>
              <h3 id="automation-trigger-title">Disparador</h3>
              <p>Cuándo se ejecuta la regla.</p>
            </div>
          </div>
          <label className="field">
            <span>Tipo de disparador</span>
            <select
              value={triggerType}
              onChange={(event) => changeTriggerType(event.target.value as AutomationTriggerType)}
            >
              {TRIGGER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <p className="automation-hint">
            {TRIGGER_OPTIONS.find((option) => option.value === triggerType)?.description}
          </p>

          {triggerType === 'message' && (
            <div className="automation-trigger-fields">
              <label className="field">
                <span>Canal</span>
                <select
                  value={triggerConfig.channelId ?? ''}
                  onChange={(event) => updateTrigger({ channelId: event.target.value || null })}
                >
                  <option value="">Cualquier canal de chat</option>
                  {chatChannels.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                      #{channel.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Contiene la palabra</span>
                <input
                  type="text"
                  value={triggerConfig.contains ?? ''}
                  onChange={(event) => updateTrigger({ contains: event.target.value })}
                  placeholder="urgente"
                />
              </label>
              <label className="field">
                <span>Lo escribe</span>
                <select
                  value={triggerConfig.authorId ?? ''}
                  onChange={(event) => updateTrigger({ authorId: event.target.value || null })}
                >
                  <option value="">Cualquier persona</option>
                  {humans.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Lleva la etiqueta</span>
                <input
                  type="text"
                  value={triggerConfig.tag ?? ''}
                  onChange={(event) => updateTrigger({ tag: event.target.value })}
                  placeholder="urgente (se escribe #urgente en el mensaje)"
                />
              </label>
              <p className="automation-hint automation-span-2">
                Se cumplen todas las condiciones que rellenes. La etiqueta se busca como #palabra en
                el texto del mensaje.
              </p>
            </div>
          )}

          {(triggerType === 'forum_topic' || triggerType === 'forum_reply') && (
            <label className="field">
              <span>Foro</span>
              <select
                value={triggerConfig.channelId ?? ''}
                onChange={(event) => updateTrigger({ channelId: event.target.value || null })}
              >
                <option value="">Cualquier foro</option>
                {forumChannels.map((channel) => (
                  <option key={channel.id} value={channel.id}>
                    #{channel.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {(triggerType === 'list_row_added' || triggerType === 'list_row_updated') && (
            <label className="field">
              <span>Lista</span>
              <select
                value={triggerConfig.listId ?? ''}
                onChange={(event) => updateTrigger({ listId: event.target.value || null })}
              >
                <option value="">Cualquier lista</option>
                {lists.map((option) => (
                  <option key={option.list.id} value={option.list.id}>
                    {option.list.title} · #{option.channelName}
                  </option>
                ))}
              </select>
            </label>
          )}

          {triggerType === 'schedule_once' && (
            <label className="field">
              <span>Fecha y hora</span>
              <input
                type="datetime-local"
                value={triggerConfig.at ?? ''}
                onChange={(event) => updateTrigger({ at: event.target.value })}
              />
              <small>Se ejecuta una sola vez. La hora se guarda en tu zona horaria local.</small>
            </label>
          )}

          {triggerType === 'schedule_daily' && (
            <div className="automation-grid-2">
              <label className="field">
                <span>Hora</span>
                <input
                  type="time"
                  value={triggerConfig.time ?? '09:00'}
                  onChange={(event) => updateTrigger({ time: event.target.value })}
                />
              </label>
              <div className="field">
                <span>Zona horaria</span>
                <p className="automation-readonly">{triggerConfig.timezone || timeZone}</p>
              </div>
            </div>
          )}
        </section>

        <section className="automation-editor-section" aria-labelledby="automation-actions-title">
          <div className="automation-section-head">
            <span className="automation-block-number" aria-hidden="true">
              2
            </span>
            <div>
              <h3 id="automation-actions-title">Acciones</h3>
              <p>Se ejecutan en orden. Puedes encadenar hasta 8.</p>
            </div>
          </div>

          <ol className="automation-action-list">
            {actions.map((action, index) => (
              <li key={action.key} className="automation-action-card">
                <div className="automation-action-head">
                  <span className="automation-action-index" aria-hidden="true">
                    {index + 1}
                  </span>
                  <label className="field automation-action-type">
                    <span className="visually-hidden">Tipo de acción {index + 1}</span>
                    <select
                      value={action.type}
                      onChange={(event) =>
                        changeActionType(action.key, event.target.value as AutomationActionType)
                      }
                      aria-label={`Tipo de acción ${index + 1}`}
                    >
                      {ACTION_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="automation-action-tools">
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => moveAction(index, -1)}
                      disabled={index === 0}
                      aria-label={`Subir acción ${index + 1}`}
                      title="Subir"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => moveAction(index, 1)}
                      disabled={index === actions.length - 1}
                      aria-label={`Bajar acción ${index + 1}`}
                      title="Bajar"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="icon-btn automation-remove"
                      onClick={() => removeAction(action.key)}
                      disabled={actions.length <= 1}
                      aria-label={`Quitar acción ${index + 1}`}
                      title="Quitar acción"
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <p className="automation-action-desc">
                  {ACTION_OPTIONS.find((option) => option.value === action.type)?.description}
                </p>
                {actionFields(action)}
              </li>
            ))}
          </ol>

          <div className="automation-add-action">
            <label className="field">
              <span>Añadir acción</span>
              <select
                value={addType}
                onChange={(event) => setAddType(event.target.value as AutomationActionType)}
              >
                {ACTION_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn-secondary"
              onClick={addAction}
              disabled={actions.length >= 8}
            >
              <Plus size={15} aria-hidden="true" />
              Añadir
            </button>
          </div>
        </section>

        {preview && (
          <section className="automation-preview" aria-labelledby="automation-preview-title">
            <h3 id="automation-preview-title">Vista previa</h3>
            <p className="automation-hint">
              Simulación con datos de ejemplo. No se envía nada ni se ejecuta ninguna acción.
            </p>
            {preview.warnings.length > 0 && (
              <ul className="automation-warnings">
                {preview.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
            <ol className="automation-preview-steps">
              {preview.steps.map((step, index) => (
                <li key={step.actionId} className="automation-preview-step">
                  <div className="automation-preview-step-head">
                    <strong>
                      {index + 1}. {step.label}
                    </strong>
                    <span>{step.target}</span>
                  </div>
                  <pre>{step.summary}</pre>
                  {step.warnings.map((warning) => (
                    <p key={warning} className="automation-preview-warning">
                      {warning}
                    </p>
                  ))}
                </li>
              ))}
            </ol>
            <details className="automation-preview-data">
              <summary>Datos de ejemplo del disparo</summary>
              <dl>
                {Object.entries(preview.sample)
                  .filter(([, value]) => value)
                  .map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
              </dl>
            </details>
          </section>
        )}
      </form>
    </Modal>
  )
}
