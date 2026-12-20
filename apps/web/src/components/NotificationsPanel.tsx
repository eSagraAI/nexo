import {
  type BootstrapResponse,
  type ChannelSummary,
  NOTIFICATION_KEYWORDS_MAX,
  type NotificationKind,
  type NotificationMode,
  type NotificationOverrideMode,
  type NotificationScopeType,
  type NotificationsOverviewResponse,
  type QuietDay,
  type User,
} from '@nexo/shared'
import {
  Bell,
  Bot,
  Clock,
  Hash,
  Inbox,
  LoaderCircle,
  Moon,
  Play,
  Plus,
  RefreshCw,
  Tag,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import {
  formatDndUntil,
  NOTIFICATION_LEVEL_HINTS,
  NOTIFICATION_LEVEL_LABEL,
} from '../lib/notifications'
import { playNotificationSound } from '../lib/sounds'
import '../styles/notifications.css'

interface NotificationsPanelProps {
  boot: BootstrapResponse
  me: User
  refreshKey?: number
  onClose: () => void
  onOpenInbox: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
  onChanged?: (overview: NotificationsOverviewResponse) => void
  onDndChanged?: (user: User, dndUntil: string | null) => void
}

const MODE_OPTIONS: Array<{
  id: NotificationMode
  label: string
  hint: string
}> = (['all', 'mentions', 'none'] as const).map((id) => ({
  id,
  label: NOTIFICATION_LEVEL_LABEL[id],
  hint: NOTIFICATION_LEVEL_HINTS[id],
}))

const DND_PRESETS: Array<{
  label: string
  minutes?: number | null
  until?: 'tomorrow'
}> = [
  { label: '30 min', minutes: 30 },
  { label: '1 hora', minutes: 60 },
  { label: 'Hasta mañana', until: 'tomorrow' },
  { label: 'Sin límite', minutes: null },
]

const OVERRIDE_OPTIONS: Array<{ value: '' | NotificationOverrideMode; label: string }> = [
  { value: '', label: 'Según ajuste del espacio' },
  { value: 'all', label: 'Todo' },
  { value: 'mentions', label: 'Solo menciones y palabras clave' },
  { value: 'muted', label: 'Nada' },
]

const WEEK_DAYS: Array<{ day: QuietDay; short: string; label: string }> = [
  { day: 1, short: 'L', label: 'Lunes' },
  { day: 2, short: 'M', label: 'Martes' },
  { day: 3, short: 'X', label: 'Miércoles' },
  { day: 4, short: 'J', label: 'Jueves' },
  { day: 5, short: 'V', label: 'Viernes' },
  { day: 6, short: 'S', label: 'Sábado' },
  { day: 7, short: 'D', label: 'Domingo' },
]

const SOUND_PREVIEWS: Array<{ kind: NotificationKind; label: string }> = [
  { kind: 'mention', label: 'Mención' },
  { kind: 'dm', label: 'Mensaje directo' },
  { kind: 'keyword', label: 'Palabra clave' },
  { kind: 'thread', label: 'Hilo' },
  { kind: 'channel', label: 'Canal' },
]

function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function supportedTimezones(current: string): string[] {
  const fallback = [
    'UTC',
    'Europe/Madrid',
    'Europe/London',
    'America/New_York',
    'America/Bogota',
    'America/Mexico_City',
    'America/Los_Angeles',
    'Asia/Tokyo',
  ]
  let list: string[] = fallback
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
    const values = intl.supportedValuesOf?.('timeZone')
    if (values && values.length > 0) list = values
  } catch {
    // Usamos la lista corta.
  }
  return [...new Set([browserTimezone(), current, ...list])].sort((left, right) =>
    left.localeCompare(right, 'es'),
  )
}

function channelTitle(channel: ChannelSummary): string {
  if (channel.kind === 'dm') return channel.name
  return `${channel.channelType === 'forum' ? 'Foro' : 'Canal'} #${channel.name}`
}

export default function NotificationsPanel({
  boot,
  me,
  refreshKey = 0,
  onClose,
  onOpenInbox,
  onToast,
  onChanged,
  onDndChanged,
}: NotificationsPanelProps) {
  const [data, setData] = useState<NotificationsOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<NotificationMode>('mentions')
  const [quietEnabled, setQuietEnabled] = useState(false)
  const [quietStart, setQuietStart] = useState('22:00')
  const [quietEnd, setQuietEnd] = useState('08:00')
  const [quietDays, setQuietDays] = useState<QuietDay[]>([1, 2, 3, 4, 5, 6, 7])
  const [timezone, setTimezone] = useState(browserTimezone())
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [mutedAgentIds, setMutedAgentIds] = useState<string[]>([])
  const [agentBusy, setAgentBusy] = useState<string | null>(null)
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [keywordInput, setKeywordInput] = useState('')
  const [keywordBusy, setKeywordBusy] = useState(false)
  const [overrideBusy, setOverrideBusy] = useState<string | null>(null)
  const [dndBusy, setDndBusy] = useState(false)
  const [topicsOpen, setTopicsOpen] = useState<Set<string>>(new Set())
  const [topicsByChannel, setTopicsByChannel] = useState<
    Record<string, Array<{ id: string; title: string }>>
  >({})
  const [topicsLoading, setTopicsLoading] = useState<string | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const loadedRef = useRef(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const applyOverview = useCallback(
    (next: NotificationsOverviewResponse, syncForm = true) => {
      setData(next)
      // Las acciones inmediatas (sonido de prueba, agentes, palabras clave, DND) no deben
      // descartar cambios del formulario que aún no se han guardado.
      if (syncForm) {
        setMode(next.preferences.mode)
        setQuietEnabled(next.preferences.quietEnabled)
        setQuietStart(next.preferences.quietStart)
        setQuietEnd(next.preferences.quietEnd)
        setQuietDays(next.preferences.quietDays)
        setTimezone(next.preferences.timezone)
        setSoundEnabled(next.preferences.soundEnabled)
      }
      setMutedAgentIds(next.preferences.mutedAgentIds)
      onChanged?.(next)
    },
    [onChanged],
  )

  const load = useCallback(
    async (syncForm = false) => {
      setLoading(true)
      setError(null)
      try {
        const next = await api.notificationsOverview(boot.workspace.id)
        applyOverview(next, syncForm || !loadedRef.current)
        loadedRef.current = true
      } catch (caught) {
        setError(caught instanceof ApiError ? caught.message : 'No se pudieron cargar los ajustes.')
      } finally {
        setLoading(false)
      }
    },
    [applyOverview, boot.workspace.id],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey recarga los ajustes.
  useEffect(() => {
    void load()
  }, [load, refreshKey])

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[aria-modal="true"]')) return
      onCloseRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus?.()
    }
  }, [])

  const timezones = useMemo(() => supportedTimezones(timezone), [timezone])
  const channels = useMemo(
    () =>
      [...boot.channels, ...boot.dms].sort((left, right) => {
        if (left.kind !== right.kind) return left.kind === 'dm' ? 1 : -1
        return left.name.localeCompare(right.name, 'es')
      }),
    [boot.channels, boot.dms],
  )

  const preferences = data?.preferences
  const dndActive = Boolean(preferences?.dndActive)
  const agents = useMemo(() => boot.members.filter((member) => member.isAgent), [boot.members])
  const overrideOf = (
    scopeType: NotificationScopeType,
    scopeId: string,
  ): '' | NotificationOverrideMode => {
    return (
      data?.overrides.find((item) => item.scopeType === scopeType && item.scopeId === scopeId)
        ?.mode ?? ''
    )
  }

  const savePreferences = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (savingPrefs) return
    if (quietEnabled && quietDays.length === 0) {
      onToast('Elige al menos un día para el horario de silencio.', 'error')
      return
    }
    setSavingPrefs(true)
    try {
      const next = await api.updateNotificationPreferences(boot.workspace.id, {
        mode,
        quietEnabled,
        quietStart,
        quietEnd,
        quietDays,
        timezone,
        soundEnabled,
      })
      applyOverview(next)
      onToast('Preferencias de notificaciones guardadas.', 'success')
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudieron guardar los cambios.',
        'error',
      )
    } finally {
      setSavingPrefs(false)
    }
  }

  const setDnd = async (
    enabled: boolean,
    options: { minutes?: number | null; until?: 'tomorrow' } = {},
  ) => {
    if (dndBusy) return
    setDndBusy(true)
    try {
      const result = await api.setDnd(
        enabled
          ? options.until === 'tomorrow'
            ? { enabled: true, until: 'tomorrow', timezone }
            : { enabled: true, minutes: options.minutes ?? null }
          : { enabled: false },
      )
      onDndChanged?.(result.user, result.dndUntil)
      const next = await api.notificationsOverview(boot.workspace.id)
      applyOverview(next, false)
      if (enabled) {
        onToast(
          result.dndUntil === '9999-12-31T23:59:59.999Z'
            ? 'No molestar activado hasta que lo desactives.'
            : `No molestar activado ${formatDndUntil(result.dndUntil)}.`,
          'success',
        )
      } else {
        onToast('No molestar desactivado.', 'info')
      }
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudo cambiar No molestar.',
        'error',
      )
    } finally {
      setDndBusy(false)
    }
  }

  const addKeyword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const keyword = keywordInput.trim().replace(/\s+/g, ' ')
    if (!keyword || !data || keywordBusy) return
    setKeywordBusy(true)
    try {
      const next = await api.setNotificationKeywords(boot.workspace.id, [...data.keywords, keyword])
      applyOverview(next, false)
      setKeywordInput('')
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudo añadir la palabra clave.',
        'error',
      )
    } finally {
      setKeywordBusy(false)
    }
  }

  const removeKeyword = async (keyword: string) => {
    if (!data || keywordBusy) return
    setKeywordBusy(true)
    try {
      const next = await api.setNotificationKeywords(
        boot.workspace.id,
        data.keywords.filter((entry) => entry !== keyword),
      )
      applyOverview(next, false)
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudo quitar la palabra clave.',
        'error',
      )
    } finally {
      setKeywordBusy(false)
    }
  }

  const saveOverride = async (scopeType: NotificationScopeType, scopeId: string, raw: string) => {
    if (!data) return
    const key = `${scopeType}:${scopeId}`
    setOverrideBusy(key)
    try {
      const next = await api.setNotificationOverride(boot.workspace.id, {
        scopeType,
        scopeId,
        mode: raw === '' ? null : (raw as NotificationOverrideMode),
      })
      applyOverview(next, false)
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudo guardar el ajuste.',
        'error',
      )
    } finally {
      setOverrideBusy(null)
    }
  }

  const toggleQuietDay = (day: QuietDay) => {
    setQuietDays((current) =>
      current.includes(day)
        ? current.filter((entry) => entry !== day)
        : [...current, day].sort((left, right) => left - right),
    )
  }

  const toggleMutedAgent = async (agentId: string) => {
    if (!data || agentBusy) return
    const nextIds = mutedAgentIds.includes(agentId)
      ? mutedAgentIds.filter((id) => id !== agentId)
      : [...mutedAgentIds, agentId]
    setAgentBusy(agentId)
    try {
      const next = await api.updateNotificationPreferences(boot.workspace.id, {
        mutedAgentIds: nextIds,
      })
      applyOverview(next, false)
      onToast(
        nextIds.includes(agentId)
          ? 'Agente silenciado: no suma avisos ni contadores.'
          : 'Agente reactivado.',
        'success',
      )
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudo cambiar el silencio del agente.',
        'error',
      )
    } finally {
      setAgentBusy(null)
    }
  }

  const toggleTopics = async (channel: ChannelSummary) => {
    const willOpen = !topicsOpen.has(channel.id)
    setTopicsOpen((current) => {
      const next = new Set(current)
      if (willOpen) next.add(channel.id)
      else next.delete(channel.id)
      return next
    })
    if (!willOpen || topicsByChannel[channel.id]) return
    setTopicsLoading(channel.id)
    try {
      const result = await api.forumTopics(channel.id)
      setTopicsByChannel((current) => ({
        ...current,
        [channel.id]: result.topics.map((topic) => ({ id: topic.id, title: topic.title })),
      }))
    } catch (caught) {
      onToast(
        caught instanceof ApiError ? caught.message : 'No se pudieron cargar los temas.',
        'error',
      )
    } finally {
      setTopicsLoading(null)
    }
  }

  const quietNow = preferences?.quietActive ?? false

  return (
    <aside className="panel notifications-panel" aria-label="Preferencias de notificaciones">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Notificaciones</h2>
          <p>Elige qué te avisa y cuándo descansar</p>
        </div>
        <div className="panel-head-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={onOpenInbox}
            aria-label="Abrir centro de notificaciones"
            title="Centro de notificaciones"
          >
            <Inbox size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void load(true)}
            aria-label="Actualizar preferencias"
            title="Actualizar"
          >
            <RefreshCw size={16} className={cn(loading && 'spin')} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Cerrar preferencias de notificaciones"
            ref={closeRef}
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="panel-scroll notif-settings-scroll">
        {loading && !data ? (
          <div className="panel-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Cargando preferencias…
          </div>
        ) : error ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Bell size={22} aria-hidden="true" />
            </span>
            <h3>No se pudo cargar</h3>
            <p>{error}</p>
            <button type="button" className="btn-ghost btn-sm" onClick={() => void load(true)}>
              Reintentar
            </button>
          </div>
        ) : data ? (
          <>
            <section className="notif-card" aria-labelledby="notif-dnd-title">
              <div className="notif-card-head">
                <div>
                  <h3 id="notif-dnd-title">
                    <Moon size={15} aria-hidden="true" />
                    No molestar
                  </h3>
                  <p>
                    {dndActive
                      ? `Activo ${formatDndUntil(preferences?.dndUntil)}. No se mostrarán avisos del sistema.`
                      : 'Pausa los avisos del navegador y de Windows sin perder los mensajes.'}
                  </p>
                </div>
                {dndActive && <span className="notif-status-pill is-dnd">Activo</span>}
              </div>
              <div className="notif-dnd-actions">
                {DND_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="btn-ghost btn-sm"
                    disabled={dndBusy}
                    onClick={() =>
                      void setDnd(
                        true,
                        preset.until === 'tomorrow'
                          ? { until: 'tomorrow' }
                          : { minutes: preset.minutes ?? null },
                      )
                    }
                  >
                    {preset.label}
                  </button>
                ))}
                {dndActive && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm is-danger"
                    disabled={dndBusy}
                    onClick={() => void setDnd(false)}
                  >
                    Desactivar
                  </button>
                )}
              </div>
            </section>

            <form className="notif-card" onSubmit={(event) => void savePreferences(event)}>
              <fieldset className="notif-fieldset">
                <legend>Avisos generales</legend>
                <div className="notif-mode-list">
                  {MODE_OPTIONS.map((option) => (
                    <label
                      key={option.id}
                      className={cn('notif-mode-option', mode === option.id && 'is-selected')}
                    >
                      <input
                        type="radio"
                        name="notif-mode"
                        value={option.id}
                        checked={mode === option.id}
                        onChange={() => setMode(option.id)}
                      />
                      <span>
                        <strong>{option.label}</strong>
                        <small>{option.hint}</small>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="notif-fieldset">
                <legend>Horario de silencio por persona</legend>
                <label className="notif-check">
                  <input
                    type="checkbox"
                    checked={quietEnabled}
                    onChange={(event) => setQuietEnabled(event.target.checked)}
                  />
                  <span>Silenciar los avisos del sistema en este horario</span>
                </label>
                <div className="notif-quiet-grid">
                  <label>
                    Desde
                    <input
                      type="time"
                      value={quietStart}
                      onChange={(event) => setQuietStart(event.target.value)}
                      disabled={!quietEnabled}
                      required
                    />
                  </label>
                  <label>
                    Hasta
                    <input
                      type="time"
                      value={quietEnd}
                      onChange={(event) => setQuietEnd(event.target.value)}
                      disabled={!quietEnabled}
                      required
                    />
                  </label>
                </div>
                <div className="notif-days">
                  <span>Días del horario de silencio</span>
                  <div className="notif-days-buttons">
                    {WEEK_DAYS.map((entry) => {
                      const selected = quietDays.includes(entry.day)
                      return (
                        <button
                          key={entry.day}
                          type="button"
                          className={cn('notif-day-btn', selected && 'is-selected')}
                          aria-pressed={selected}
                          aria-label={entry.label}
                          title={entry.label}
                          disabled={!quietEnabled}
                          onClick={() => toggleQuietDay(entry.day)}
                        >
                          {entry.short}
                        </button>
                      )
                    })}
                  </div>
                </div>
                <label className="notif-timezone">
                  Zona horaria
                  <select value={timezone} onChange={(event) => setTimezone(event.target.value)}>
                    {timezones.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ))}
                  </select>
                  {browserTimezone() !== timezone && (
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => setTimezone(browserTimezone())}
                    >
                      Usar mi zona ({browserTimezone()})
                    </button>
                  )}
                </label>
                <p className="notif-hint">
                  <Clock size={13} aria-hidden="true" />
                  {preferences?.quietEnabled
                    ? quietNow
                      ? 'Ahora mismo el horario de silencio está activo.'
                      : 'Ahora mismo estás fuera del horario de silencio.'
                    : 'El horario de silencio está desactivado.'}{' '}
                  La zona horaria también se usa para «hasta mañana». La bandeja sigue guardando lo
                  que llegue.
                </p>
              </fieldset>

              <fieldset className="notif-fieldset">
                <legend>
                  {soundEnabled ? (
                    <Volume2 size={14} aria-hidden="true" />
                  ) : (
                    <VolumeX size={14} aria-hidden="true" />
                  )}
                  Sonidos de Nexo
                </legend>
                <label className="notif-check">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={(event) => setSoundEnabled(event.target.checked)}
                  />
                  <span>Activar sonidos propios por tipo de aviso</span>
                </label>
                <p className="notif-hint">
                  {soundEnabled
                    ? 'Cada tipo de aviso tiene su propio sonido. Desactívalo para silencio total.'
                    : 'Silencio total activado: no sonará ningún aviso de Nexo.'}
                </p>
                <div className="notif-sound-list">
                  {SOUND_PREVIEWS.map((entry) => (
                    <button
                      key={entry.kind}
                      type="button"
                      className="btn-ghost btn-sm"
                      disabled={!soundEnabled}
                      onClick={() => playNotificationSound(entry.kind, { enabled: soundEnabled })}
                    >
                      <Play size={12} aria-hidden="true" />
                      {entry.label}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className="notif-form-actions">
                <button type="submit" className="btn-primary btn-sm" disabled={savingPrefs}>
                  {savingPrefs ? 'Guardando…' : 'Guardar preferencias'}
                </button>
              </div>
            </form>

            <section className="notif-card" aria-labelledby="notif-keywords-title">
              <div className="notif-card-head">
                <div>
                  <h3 id="notif-keywords-title">
                    <Tag size={15} aria-hidden="true" />
                    Palabras clave
                  </h3>
                  <p>
                    Te avisan en canales en «Todo» o «Solo menciones y palabras clave»; no en
                    canales en «Nada». No distinguen tildes ni mayúsculas.
                  </p>
                </div>
                <span className="notif-count">
                  {data.keywords.length}/{NOTIFICATION_KEYWORDS_MAX}
                </span>
              </div>
              {data.keywords.length > 0 && (
                <ul className="notif-keyword-list">
                  {data.keywords.map((keyword) => (
                    <li key={keyword} className="notif-keyword-chip">
                      <span>{keyword}</span>
                      <button
                        type="button"
                        onClick={() => void removeKeyword(keyword)}
                        aria-label={`Quitar palabra clave ${keyword}`}
                        disabled={keywordBusy}
                      >
                        <X size={12} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <form className="notif-keyword-form" onSubmit={(event) => void addKeyword(event)}>
                <input
                  type="text"
                  value={keywordInput}
                  onChange={(event) => setKeywordInput(event.target.value)}
                  placeholder="Añade una palabra o frase…"
                  aria-label="Añadir palabra clave"
                  maxLength={60}
                  disabled={keywordBusy || data.keywords.length >= NOTIFICATION_KEYWORDS_MAX}
                />
                <button
                  type="submit"
                  className="btn-ghost btn-sm"
                  disabled={
                    keywordBusy ||
                    !keywordInput.trim() ||
                    data.keywords.length >= NOTIFICATION_KEYWORDS_MAX
                  }
                >
                  <Plus size={14} aria-hidden="true" />
                  Añadir
                </button>
              </form>
            </section>

            <section className="notif-card" aria-labelledby="notif-agents-title">
              <div className="notif-card-head">
                <div>
                  <h3 id="notif-agents-title">
                    <Bot size={15} aria-hidden="true" />
                    Agentes silenciados
                  </h3>
                  <p>
                    Sus mensajes no generan avisos, menciones ni contadores para ti. Se guarda al
                    momento en este espacio.
                  </p>
                </div>
              </div>
              {agents.length > 0 ? (
                <div className="notif-agent-list">
                  {agents.map((agent) => {
                    const muted = mutedAgentIds.includes(agent.id)
                    return (
                      <label key={agent.id} className="notif-check notif-agent-row">
                        <input
                          type="checkbox"
                          checked={muted}
                          disabled={agentBusy === agent.id}
                          onChange={() => void toggleMutedAgent(agent.id)}
                        />
                        <span>
                          <strong>{agent.name}</strong>
                          <small>{agent.agent?.description || 'Agente de Nexo'}</small>
                        </span>
                      </label>
                    )
                  })}
                </div>
              ) : (
                <p className="notif-hint">Todavía no hay agentes en este espacio.</p>
              )}
            </section>

            <section className="notif-card" aria-labelledby="notif-channels-title">
              <div className="notif-card-head">
                <div>
                  <h3 id="notif-channels-title">
                    <Hash size={15} aria-hidden="true" />
                    Canales y temas
                  </h3>
                  <p>Ajusta cada canal, o cada tema de foro, por encima del ajuste general.</p>
                </div>
              </div>
              <div className="notif-channel-list">
                {channels.map((channel) => {
                  const key = `channel:${channel.id}`
                  const isForum = channel.channelType === 'forum' && channel.kind !== 'dm'
                  const open = topicsOpen.has(channel.id)
                  const topics = topicsByChannel[channel.id]
                  return (
                    <div className="notif-channel-item" key={channel.id}>
                      <div className="notif-channel-row">
                        <label htmlFor={`notif-override-${channel.id}`}>
                          {channelTitle(channel)}
                        </label>
                        <select
                          id={`notif-override-${channel.id}`}
                          value={overrideOf('channel', channel.id)}
                          disabled={overrideBusy === key}
                          onChange={(event) =>
                            void saveOverride('channel', channel.id, event.target.value)
                          }
                        >
                          {OVERRIDE_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      {isForum && (
                        <>
                          <button
                            type="button"
                            className="notif-topics-toggle"
                            aria-expanded={open}
                            onClick={() => void toggleTopics(channel)}
                          >
                            {open ? 'Ocultar temas' : 'Ajustar temas concretos'}
                            {topicsLoading === channel.id && (
                              <LoaderCircle size={13} className="spin" aria-hidden="true" />
                            )}
                          </button>
                          {open && (
                            <div className="notif-topic-list">
                              {topicsLoading === channel.id && !topics ? (
                                <span className="notif-hint">Cargando temas…</span>
                              ) : topics && topics.length > 0 ? (
                                topics.map((topic) => {
                                  const topicKey = `topic:${topic.id}`
                                  return (
                                    <div className="notif-topic-row" key={topic.id}>
                                      <label htmlFor={`notif-topic-${topic.id}`}>
                                        {topic.title}
                                      </label>
                                      <select
                                        id={`notif-topic-${topic.id}`}
                                        value={overrideOf('topic', topic.id)}
                                        disabled={overrideBusy === topicKey}
                                        onChange={(event) =>
                                          void saveOverride('topic', topic.id, event.target.value)
                                        }
                                      >
                                        {OVERRIDE_OPTIONS.map((option) => (
                                          <option key={option.value} value={option.value}>
                                            {option.label}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  )
                                })
                              ) : (
                                <span className="notif-hint">
                                  Todavía no hay temas en este foro.
                                </span>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          </>
        ) : null}
      </div>
    </aside>
  )
}
