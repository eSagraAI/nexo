import type { BootstrapResponse, Reminder, ScheduledMessage, User } from '@nexo/shared'
import {
  Bell,
  CalendarClock,
  FileText,
  Hash,
  ListChecks,
  LoaderCircle,
  MessagesSquare,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ApiError, api } from '../api'
import { subscribeRealtime } from '../lib/realtime-bus'
import {
  formatScheduleDate,
  relativeScheduleLabel,
  reminderStatusLabel,
  scheduledStatusLabel,
} from '../lib/schedule'
import { formatRelativeShort } from '../lib/time'

interface ScheduledPanelProps {
  boot: BootstrapResponse
  me: User
  onClose: () => void
  onOpenChannel: (channelId: string) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function ChannelButton({
  channel,
  onOpen,
}: {
  channel: ScheduledMessage['channel']
  onOpen: () => void
}) {
  const icon =
    channel.kind === 'dm' ? (
      <MessagesSquare size={13} aria-hidden="true" />
    ) : channel.channelType === 'forum' ? (
      <MessagesSquare size={13} aria-hidden="true" />
    ) : (
      <Hash size={13} aria-hidden="true" />
    )
  return (
    <button type="button" className="scheduled-channel" onClick={onOpen}>
      {icon}
      {channel.kind === 'dm' ? channel.name : `#${channel.name}`}
    </button>
  )
}

export default function ScheduledPanel({
  boot,
  me,
  onClose,
  onOpenChannel,
  onToast,
}: ScheduledPanelProps) {
  const [tab, setTab] = useState<'scheduled' | 'reminders'>('scheduled')
  const [scheduled, setScheduled] = useState<ScheduledMessage[]>([])
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [scheduledData, remindersData] = await Promise.all([
        api.scheduledMessages(boot.workspace.id),
        api.reminders(boot.workspace.id),
      ])
      setScheduled(scheduledData.scheduled)
      setReminders(remindersData.reminders)
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setLoading(false)
    }
  }, [boot.workspace.id, onToast])

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey fuerza recarga tras eventos en directo
  useEffect(() => {
    setLoading(true)
    void load()
  }, [load, refreshKey])

  useEffect(() => {
    const unsubscribe = subscribeRealtime((event) => {
      if (
        event.type === 'scheduled.refresh' ||
        event.type === 'reminder.due' ||
        event.type === 'hello'
      ) {
        setRefreshKey((value) => value + 1)
      }
    })
    return unsubscribe
  }, [])

  const cancelScheduled = async (id: string) => {
    if (busyId) return
    setBusyId(id)
    try {
      const updated = await api.cancelScheduledMessage(id)
      setScheduled((previous) => previous.map((item) => (item.id === id ? updated : item)))
      onToast('Mensaje programado cancelado.', 'info')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const cancelReminder = async (id: string) => {
    if (busyId) return
    setBusyId(id)
    try {
      const updated = await api.cancelReminder(id)
      setReminders((previous) => previous.map((item) => (item.id === id ? updated : item)))
      onToast('Recordatorio cancelado.', 'info')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const pendingScheduled = scheduled.filter((item) => item.status === 'pending').length
  const pendingReminders = reminders.filter((item) => item.status === 'pending').length

  return (
    <aside className="panel scheduled-panel" aria-label="Mensajes programados y recordatorios">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>
            <CalendarClock size={18} aria-hidden="true" />
            Programados
            {pendingScheduled + pendingReminders > 0 && (
              <span className="panel-count">{pendingScheduled + pendingReminders}</span>
            )}
          </h2>
          <p>Mensajes que se enviarán solos y recordatorios para ti</p>
        </div>
        <div className="panel-head-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setRefreshKey((value) => value + 1)}
            aria-label="Actualizar"
            title="Actualizar"
          >
            <RefreshCw size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Cerrar programados"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="scheduled-tabs" role="tablist" aria-label="Tipo de elemento">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'scheduled'}
          className={tab === 'scheduled' ? 'is-active' : ''}
          onClick={() => setTab('scheduled')}
        >
          <CalendarClock size={14} aria-hidden="true" />
          Mensajes
          {pendingScheduled > 0 && <span>{pendingScheduled}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'reminders'}
          className={tab === 'reminders' ? 'is-active' : ''}
          onClick={() => setTab('reminders')}
        >
          <Bell size={14} aria-hidden="true" />
          Recordatorios
          {pendingReminders > 0 && <span>{pendingReminders}</span>}
        </button>
      </div>

      <div className="panel-scroll scheduled-scroll">
        {loading ? (
          <div className="panel-loading">
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
            Cargando…
          </div>
        ) : tab === 'scheduled' ? (
          scheduled.length === 0 ? (
            <div className="panel-empty">
              <span className="panel-empty-icon">
                <CalendarClock size={24} aria-hidden="true" />
              </span>
              <h3>Sin mensajes programados</h3>
              <p>
                Escribe un mensaje en cualquier canal y pulsa el botón del reloj para enviarlo más
                tarde.
              </p>
            </div>
          ) : (
            <ul className="scheduled-list">
              {scheduled.map((item) => (
                <li key={item.id} className={`scheduled-card is-${item.status}`}>
                  <div className="scheduled-card-head">
                    <span className={`scheduled-status is-${item.status}`}>
                      {scheduledStatusLabel(item.status)}
                    </span>
                    <ChannelButton
                      channel={item.channel}
                      onOpen={() => onOpenChannel(item.channelId)}
                    />
                    <time
                      dateTime={item.scheduledFor}
                      title={formatScheduleDate(item.scheduledFor)}
                    >
                      {formatScheduleDate(item.scheduledFor)}
                    </time>
                  </div>
                  <p className="scheduled-content">
                    {item.content || (
                      <span className="scheduled-embed-label">
                        {item.embedType === 'note' ? (
                          <FileText size={13} aria-hidden="true" />
                        ) : (
                          <ListChecks size={13} aria-hidden="true" />
                        )}
                        {item.embedType === 'note' ? 'Nota insertada' : 'Lista insertada'}
                      </span>
                    )}
                  </p>
                  <div className="scheduled-card-foot">
                    <span className="scheduled-when">
                      {item.status === 'pending'
                        ? relativeScheduleLabel(item.scheduledFor)
                        : item.status === 'sent' && item.sentAt
                          ? `Enviado ${formatRelativeShort(item.sentAt)}`
                          : item.status === 'cancelled' && item.cancelledAt
                            ? `Cancelado ${formatRelativeShort(item.cancelledAt)}`
                            : item.error
                              ? `Error: ${item.error}`
                              : ''}
                      {item.parentId ? ' · respuesta en hilo' : ''}
                    </span>
                    {item.status === 'pending' && (
                      <button
                        type="button"
                        className="btn-ghost btn-sm scheduled-cancel"
                        onClick={() => void cancelScheduled(item.id)}
                        disabled={busyId === item.id}
                      >
                        {busyId === item.id ? (
                          <LoaderCircle size={13} className="spin" aria-hidden="true" />
                        ) : (
                          <Trash2 size={13} aria-hidden="true" />
                        )}
                        Cancelar
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : reminders.length === 0 ? (
          <div className="panel-empty">
            <span className="panel-empty-icon">
              <Bell size={24} aria-hidden="true" />
            </span>
            <h3>Sin recordatorios</h3>
            <p>
              En el menú de cualquier mensaje elige «Recordarme este mensaje» y te avisaremos a la
              hora que elijas.
            </p>
          </div>
        ) : (
          <ul className="scheduled-list">
            {reminders.map((item) => (
              <li key={item.id} className={`scheduled-card is-${item.status}`}>
                <div className="scheduled-card-head">
                  <span className={`scheduled-status is-${item.status}`}>
                    {reminderStatusLabel(item.status)}
                  </span>
                  <ChannelButton
                    channel={item.channel}
                    onOpen={() => onOpenChannel(item.channelId)}
                  />
                  <time dateTime={item.remindAt} title={formatScheduleDate(item.remindAt)}>
                    {formatScheduleDate(item.remindAt)}
                  </time>
                </div>
                <p className="scheduled-content">
                  {item.message ? (
                    <>
                      <strong>{item.message.authorName}:</strong> {item.message.content}
                    </>
                  ) : (
                    'Mensaje eliminado'
                  )}
                </p>
                <div className="scheduled-card-foot">
                  <span className="scheduled-when">
                    {item.status === 'pending'
                      ? relativeScheduleLabel(item.remindAt)
                      : item.status === 'sent' && item.sentAt
                        ? `Recordado ${formatRelativeShort(item.sentAt)}`
                        : item.status === 'cancelled' && item.cancelledAt
                          ? `Cancelado ${formatRelativeShort(item.cancelledAt)}`
                          : ''}
                  </span>
                  {item.status === 'pending' && (
                    <button
                      type="button"
                      className="btn-ghost btn-sm scheduled-cancel"
                      onClick={() => void cancelReminder(item.id)}
                      disabled={busyId === item.id}
                    >
                      {busyId === item.id ? (
                        <LoaderCircle size={13} className="spin" aria-hidden="true" />
                      ) : (
                        <Trash2 size={13} aria-hidden="true" />
                      )}
                      Cancelar
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <footer className="scheduled-foot">
        <span>
          <strong>{me.name}</strong>, los avisos de recordatorio te llegan solo a ti.
        </span>
      </footer>
    </aside>
  )
}
