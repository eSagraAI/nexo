import {
  AVATAR_MAX_BYTES,
  STATUS_TEXT_MAX_LENGTH,
  USER_BIO_MAX_LENGTH,
  type User,
  type WorkspaceSummary,
} from '@nexo/shared'
import { AlertCircle, Camera, LoaderCircle, Trash2 } from 'lucide-react'
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api'
import { cn, formatBytes } from '../lib/format'
import { activeStatus } from '../lib/status'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import '../styles/profile.css'

const STATUS_PRESETS = ['', '🎯', '☕', '🌿', '🚀', '💡', '📚', '🌙']
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

type ExpiryMode = 'never' | '30m' | '1h' | '4h' | '24h' | '7d' | 'custom'

const EXPIRY_OPTIONS: Array<{ value: ExpiryMode; label: string; hours?: number }> = [
  { value: 'never', label: 'No caducar' },
  { value: '30m', label: '30 minutos', hours: 0.5 },
  { value: '1h', label: '1 hora', hours: 1 },
  { value: '4h', label: '4 horas', hours: 4 },
  { value: '24h', label: 'Hasta mañana (24 h)', hours: 24 },
  { value: '7d', label: 'Una semana', hours: 24 * 7 },
  { value: 'custom', label: 'Fecha personalizada…' },
]

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function toLocalInput(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function initialExpiry(me: User): { mode: ExpiryMode; custom: string } {
  if (me.statusExpiresAt && new Date(me.statusExpiresAt).getTime() > Date.now()) {
    return { mode: 'custom', custom: toLocalInput(me.statusExpiresAt) }
  }
  return { mode: 'never', custom: '' }
}

export default function ProfileModal({
  me,
  onClose,
  onSaved,
  onToast,
}: {
  me: User
  onClose: () => void
  onSaved: (user: User, workspaces: WorkspaceSummary[]) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}) {
  const initial = initialExpiry(me)
  const [name, setName] = useState(me.name)
  const [title, setTitle] = useState(me.title)
  const [bio, setBio] = useState(me.bio ?? '')
  const [statusEmoji, setStatusEmoji] = useState(me.statusEmoji)
  const [statusText, setStatusText] = useState(me.statusText)
  const [expiryMode, setExpiryMode] = useState<ExpiryMode>(initial.mode)
  const [customExpiry, setCustomExpiry] = useState(initial.custom)
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null)
  const [removeAvatar, setRemoveAvatar] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    return () => {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview)
    }
  }, [avatarPreview])

  const previewSrc = avatarPreview ?? (removeAvatar ? null : me.avatarUrl)

  const onPickAvatar = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setError('Usa una imagen PNG, JPG, GIF o WebP.')
      return
    }
    if (file.size === 0) {
      setError('La imagen está vacía.')
      return
    }
    if (file.size > AVATAR_MAX_BYTES) {
      setError(`La foto supera el límite de ${formatBytes(AVATAR_MAX_BYTES)}.`)
      return
    }
    setError(null)
    setRemoveAvatar(false)
    setAvatarFile(file)
    setAvatarPreview(URL.createObjectURL(file))
  }

  const clearAvatar = () => {
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (avatarFile) {
      setAvatarFile(null)
      setAvatarPreview(null)
      if (!me.avatarUrl) return
    }
    if (me.avatarUrl) setRemoveAvatar(true)
  }

  const resolveExpiry = (): string | null | 'invalid' => {
    if (!statusEmoji.trim() && !statusText.trim()) return null
    const option = EXPIRY_OPTIONS.find((item) => item.value === expiryMode)
    if (!option || option.value === 'never') return null
    if (option.hours) return new Date(Date.now() + option.hours * 60 * 60 * 1000).toISOString()
    if (!customExpiry) return null
    const date = new Date(customExpiry)
    if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) return 'invalid'
    return date.toISOString()
  }

  const previewExpiry = (() => {
    if (!statusEmoji.trim() && !statusText.trim()) return null
    const option = EXPIRY_OPTIONS.find((item) => item.value === expiryMode)
    if (!option || option.value === 'never') return null
    if (option.hours) return new Date(Date.now() + option.hours * 60 * 60 * 1000).toISOString()
    if (!customExpiry) return null
    const date = new Date(customExpiry)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  })()
  const previewStatus = activeStatus(
    {
      statusEmoji: statusEmoji.trim(),
      statusText: statusText.trim(),
      statusExpiresAt: previewExpiry,
    },
    Date.now(),
  )

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    if (!name.trim()) {
      setError('Escribe tu nombre.')
      return
    }
    const statusExpiresAt = resolveExpiry()
    if (statusExpiresAt === 'invalid') {
      setError('Elige una fecha futura para la caducidad del estado.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const result = await api.updateProfile({
        name: name.trim(),
        title: title.trim(),
        bio: bio.trim(),
        statusEmoji: statusEmoji.trim(),
        statusText: statusText.trim(),
        statusExpiresAt,
      })
      let user = result.user
      let workspaces = result.workspaces
      if (avatarFile) {
        const uploaded = await api.uploadAvatar(avatarFile)
        user = uploaded.user
        workspaces = uploaded.workspaces
      } else if (removeAvatar && me.avatarUrl) {
        const removed = await api.deleteAvatar()
        user = removed.user
        workspaces = removed.workspaces
      }
      onSaved(user, workspaces)
      onToast('Perfil actualizado.', 'success')
      onClose()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="Tu perfil y estado"
      subtitle="Así te verán las demás personas en Nexo."
      size="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button type="submit" form="profile-form" className="btn-primary" disabled={submitting}>
            {submitting && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
            Guardar cambios
          </button>
        </>
      }
    >
      <div className="profile-preview profile-preview-rich">
        <Avatar name={name || me.name} color={me.avatarColor} src={previewSrc} size={64} />
        <div className="profile-preview-text">
          <strong>{name || 'Tu nombre'}</strong>
          <span>{title || 'Sin cargo'}</span>
          {previewStatus.active && (
            <em className="profile-status-preview" title={previewStatus.label}>
              {previewStatus.label}
            </em>
          )}
        </div>
        <span className="profile-email">{me.email}</span>
      </div>

      <form id="profile-form" className="form-stack" onSubmit={submit}>
        <div className="profile-photo-row">
          <div className="profile-photo-actions">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="visually-hidden"
              onChange={onPickAvatar}
              aria-label="Elegir foto de perfil"
              tabIndex={-1}
            />
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={submitting}
            >
              <Camera size={14} aria-hidden="true" />
              Cambiar foto
            </button>
            {(previewSrc || avatarFile) && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={clearAvatar}
                disabled={submitting}
              >
                <Trash2 size={14} aria-hidden="true" />
                Quitar foto
              </button>
            )}
          </div>
          <small>PNG, JPG, GIF o WebP. Máximo {formatBytes(AVATAR_MAX_BYTES)}.</small>
        </div>

        <div className="form-grid">
          <label className="field">
            <span>Nombre visible</span>
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={60}
              required
            />
          </label>
          <label className="field">
            <span>Cargo o rol (opcional)</span>
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Diseño, producto, desarrollo…"
              maxLength={80}
            />
          </label>
        </div>

        <label className="field">
          <span>Biografía corta</span>
          <textarea
            value={bio}
            onChange={(event) => setBio(event.target.value)}
            placeholder="Cuenta en una línea a qué te dedicas o qué te gusta."
            rows={2}
            maxLength={USER_BIO_MAX_LENGTH}
          />
          <small className="profile-count">
            {bio.length}/{USER_BIO_MAX_LENGTH}
          </small>
        </label>

        <div className="field">
          <span>Estado</span>
          <div className="status-row">
            <input
              type="text"
              className="status-emoji-input"
              value={statusEmoji}
              onChange={(event) => setStatusEmoji(event.target.value)}
              aria-label="Emoji de estado"
              maxLength={8}
              placeholder="🙂"
            />
            <input
              type="text"
              value={statusText}
              onChange={(event) => setStatusText(event.target.value)}
              placeholder="En qué andas ahora…"
              aria-label="Texto de estado"
              maxLength={STATUS_TEXT_MAX_LENGTH}
            />
          </div>
          <div className="status-presets">
            {STATUS_PRESETS.map((emoji) => (
              <button
                key={emoji || 'none'}
                type="button"
                className={cn('status-preset', statusEmoji === emoji && 'is-selected')}
                onClick={() => setStatusEmoji(emoji)}
                aria-label={emoji ? `Usar ${emoji}` : 'Quitar emoji'}
              >
                {emoji || '—'}
              </button>
            ))}
          </div>
          <div className="status-expiry-row">
            <label className="field">
              <span>Caducidad del estado</span>
              <select
                value={expiryMode}
                onChange={(event) => setExpiryMode(event.target.value as ExpiryMode)}
              >
                {EXPIRY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {expiryMode === 'custom' && (
              <label className="field">
                <span>Hasta</span>
                <input
                  type="datetime-local"
                  value={customExpiry}
                  onChange={(event) => setCustomExpiry(event.target.value)}
                  min={toLocalInput(new Date().toISOString())}
                />
              </label>
            )}
          </div>
          <small>
            Se verá junto a tu nombre en la barra lateral, en Personas y en tus mensajes. Si caduca,
            desaparece solo.
          </small>
        </div>

        {error && (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </Modal>
  )
}
