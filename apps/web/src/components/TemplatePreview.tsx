import { CHANNEL_COLOR_OPTIONS, type ChannelTemplateData } from '@nexo/shared'
import {
  AlertTriangle,
  Check,
  FileText,
  Hash,
  ListChecks,
  Lock,
  MessagesSquare,
  Pin,
  Shield,
  Users,
} from 'lucide-react'
import { cn } from '../lib/format'
import {
  FALLBACK_CHANNEL_COLOR,
  normalizeChannelName,
  postPermissionLabel,
  type WorkspaceTemplatePreview,
} from '../lib/templates'

export function ColorOptions({
  value,
  onChange,
  label,
}: {
  value: string
  onChange: (color: string) => void
  label: string
}) {
  return (
    <div className="color-options" role="radiogroup" aria-label={label}>
      {CHANNEL_COLOR_OPTIONS.map((color) => (
        <label
          key={color}
          className={cn(
            'color-option',
            value.toLowerCase() === color.toLowerCase() && 'is-selected',
          )}
          title={color}
        >
          <input
            type="radio"
            className="visually-hidden"
            name={`color-${label}`}
            checked={value.toLowerCase() === color.toLowerCase()}
            onChange={() => onChange(color)}
            aria-label={`Color ${color}`}
          />
          <span style={{ background: color }} aria-hidden="true" />
        </label>
      ))}
    </div>
  )
}

export function WritePermissionOptions({
  value,
  onChange,
  name,
}: {
  value: 'everyone' | 'moderators'
  onChange: (value: 'everyone' | 'moderators') => void
  name: string
}) {
  return (
    <div className="kind-options" role="radiogroup" aria-label="Quién puede escribir">
      <label className={cn('kind-option', value === 'everyone' && 'is-selected')}>
        <input
          type="radio"
          name={name}
          value="everyone"
          checked={value === 'everyone'}
          onChange={() => onChange('everyone')}
          className="visually-hidden"
        />
        <span className="kind-icon">
          <Users size={17} aria-hidden="true" />
        </span>
        <span>
          <strong>Cualquier miembro</strong>
          <em>Todas las personas del canal pueden escribir mensajes.</em>
        </span>
        {value === 'everyone' && <Check size={16} className="kind-check" aria-hidden="true" />}
      </label>
      <label className={cn('kind-option', value === 'moderators' && 'is-selected')}>
        <input
          type="radio"
          name={name}
          value="moderators"
          checked={value === 'moderators'}
          onChange={() => onChange('moderators')}
          className="visually-hidden"
        />
        <span className="kind-icon">
          <Shield size={17} aria-hidden="true" />
        </span>
        <span>
          <strong>Solo administradores</strong>
          <em>
            El resto de miembros puede leer; solo administradores y responsables del canal escriben.
          </em>
        </span>
        {value === 'moderators' && <Check size={16} className="kind-check" aria-hidden="true" />}
      </label>
    </div>
  )
}

export function ChannelTemplatePreviewPanel({
  data,
  name,
  forumNote = false,
}: {
  data: ChannelTemplateData
  name?: string
  forumNote?: boolean
}) {
  const suggested = normalizeChannelName(name || data.suggestedName) || 'canal'
  const pins = data.pinnedMessages.length
  const guide = data.guide.trim()
  return (
    <div className="template-preview">
      <div className="template-preview-channel-head">
        <span
          className="template-color-dot"
          style={{ background: data.color || FALLBACK_CHANNEL_COLOR }}
          aria-hidden="true"
        />
        <div>
          <strong>#{suggested}</strong>
          <p>{data.description || 'Sin descripción.'}</p>
        </div>
      </div>
      <div className="template-preview-badges">
        <span className="template-badge">
          {data.postPermission === 'moderators' ? (
            <Shield size={12} aria-hidden="true" />
          ) : (
            <Users size={12} aria-hidden="true" />
          )}
          {postPermissionLabel(data.postPermission)}
        </span>
        <span className="template-badge">
          <Pin size={12} aria-hidden="true" />
          {pins + (guide ? 1 : 0)} {pins + (guide ? 1 : 0) === 1 ? 'fijado' : 'fijados'}
        </span>
      </div>
      {forumNote && (
        <p className="template-preview-note">
          En un foro, la guía y los fijados no se publican como mensajes: se aplican la descripción,
          el color y el permiso de escritura.
        </p>
      )}
      <div className="template-preview-section">
        <h4>Guía corta</h4>
        {guide ? (
          <p className="template-preview-guide">{guide}</p>
        ) : (
          <p className="template-preview-empty">Esta plantilla no incluye guía.</p>
        )}
      </div>
      <div className="template-preview-section">
        <h4>Fijados de bienvenida</h4>
        {pins === 0 ? (
          <p className="template-preview-empty">No hay mensajes fijados de bienvenida.</p>
        ) : (
          <ul className="template-pinned-list">
            {data.pinnedMessages.map((message) => (
              <li key={message}>
                <Pin size={12} aria-hidden="true" />
                <span>{message}</span>
              </li>
            ))}
          </ul>
        )}
        {guide && (
          <p className="template-preview-guide-note">
            La guía se añade también como mensaje fijado con el título «Guía del canal».
          </p>
        )}
      </div>
    </div>
  )
}

export function WorkspaceTemplatePreviewPanel({
  preview,
  existingCount = 0,
}: {
  preview: WorkspaceTemplatePreview
  existingCount?: number
}) {
  const active = preview.channels.filter((channel) => channel.status === 'create')
  const skipped = preview.channels.filter((channel) => channel.status === 'skip')
  return (
    <div className="template-preview">
      <div className="template-preview-summary">
        <strong>
          {active.length} {active.length === 1 ? 'canal se creará' : 'canales se crearán'}
        </strong>
        {skipped.length > 0 && (
          <span className="template-badge is-warning">
            <AlertTriangle size={12} aria-hidden="true" />
            {skipped.length} {skipped.length === 1 ? 'se omite' : 'se omiten'}
          </span>
        )}
      </div>
      <ul className="template-channel-list">
        {preview.channels.map((channel) => (
          <li
            key={channel.key}
            className={
              channel.status === 'skip' ? 'template-channel-row is-skipped' : 'template-channel-row'
            }
          >
            <span
              className="template-color-dot"
              style={{ background: channel.color || FALLBACK_CHANNEL_COLOR }}
              aria-hidden="true"
            />
            <div className="template-channel-info">
              <div className="template-channel-title">
                {channel.channelType === 'forum' ? (
                  <MessagesSquare size={14} aria-hidden="true" />
                ) : channel.kind === 'private' ? (
                  <Lock size={14} aria-hidden="true" />
                ) : (
                  <Hash size={14} aria-hidden="true" />
                )}
                <strong>{channel.name || 'sin-nombre'}</strong>
                {channel.fallback && <span className="template-badge">Por defecto</span>}
                {channel.postPermission === 'moderators' && (
                  <span className="template-badge">
                    <Shield size={12} aria-hidden="true" />
                    Solo administradores
                  </span>
                )}
                {channel.channelType === 'forum' && <span className="template-badge">Foro</span>}
                {channel.kind === 'private' && <span className="template-badge">Privado</span>}
              </div>
              <p>{channel.description || 'Sin descripción.'}</p>
              {channel.status === 'skip' ? (
                <span className="template-skip-text">
                  {channel.skipReason === 'exists'
                    ? 'Ya existe en el espacio: se omite.'
                    : channel.skipReason === 'duplicate'
                      ? 'Nombre repetido en la plantilla: se omite.'
                      : 'Nombre no válido: se omite.'}
                </span>
              ) : (
                <span className="template-channel-meta">
                  {channel.guide.trim()
                    ? `Guía corta · ${channel.pinnedCount} fijados`
                    : `${channel.pinnedCount} fijados`}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      {(preview.notes.length > 0 || preview.lists.length > 0) && (
        <div className="template-preview-section">
          <h4>Contenido inicial</h4>
          <ul className="template-content-list">
            {preview.notes.map((note) => (
              <li key={note.key} className={note.available ? undefined : 'is-skipped'}>
                <FileText size={13} aria-hidden="true" />
                <span>
                  Nota «{note.title}» en #{normalizeChannelName(note.channel)}
                  {note.available ? '' : ' (canal omitido: no se crea)'}
                </span>
              </li>
            ))}
            {preview.lists.map((list) => (
              <li key={list.key} className={list.available ? undefined : 'is-skipped'}>
                <ListChecks size={13} aria-hidden="true" />
                <span>
                  Lista «{list.title}» en #{normalizeChannelName(list.channel)}
                  {list.available ? '' : ' (canal omitido: no se crea)'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.skippedReasons.length > 0 && (
        <div className="template-preview-skipped" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <div>
            <strong>Aviso: no se duplican canales</strong>
            <ul>
              {preview.skippedReasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {existingCount > 0 && preview.skipped.length === 0 && (
        <p className="template-preview-note">
          Se comparó con los {existingCount} canales actuales del espacio; no hay choques de nombre.
        </p>
      )}
    </div>
  )
}
