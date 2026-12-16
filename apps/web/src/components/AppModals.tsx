import type {
  ChannelSummary,
  InviteInfo,
  User,
  WorkspaceInfo,
  WorkspaceMember,
  WorkspaceSummary,
} from '@nexo/shared'
import {
  AlertCircle,
  ArrowRight,
  Check,
  Compass,
  Copy,
  Globe,
  Hash,
  Link2,
  LoaderCircle,
  Lock,
  MessageSquare,
  MessagesSquare,
  Plus,
  UserPlus,
  Users,
} from 'lucide-react'
import { type FormEvent, useMemo, useState } from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import { Avatar } from './Avatar'
import { Modal } from './Modal'

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

export function CreateChannelModal({
  workspaceId,
  onClose,
  onCreated,
}: {
  workspaceId: string
  onClose: () => void
  onCreated: (channel: ChannelSummary) => void | Promise<void>
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [kind, setKind] = useState<'public' | 'private'>('public')
  const [channelType, setChannelType] = useState<'chat' | 'forum'>('chat')
  const [postPermission, setPostPermission] = useState<'everyone' | 'moderators'>('everyone')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    setError(null)
    setSubmitting(true)
    try {
      const channel = await api.createChannel(workspaceId, {
        name,
        description: description || undefined,
        kind,
        channelType,
        postPermission: channelType === 'forum' ? postPermission : undefined,
      })
      await onCreated(channel)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title={channelType === 'forum' ? 'Crear un foro' : 'Crear un canal'}
      subtitle={
        channelType === 'forum'
          ? 'Un espacio para preguntas, respuestas y conocimiento compartido.'
          : 'Un lugar con nombre propio para un tema, proyecto o equipo.'
      }
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="create-channel-form"
            className="btn-primary"
            disabled={submitting}
          >
            {submitting ? (
              <LoaderCircle size={16} className="spin" aria-hidden="true" />
            ) : (
              <Plus size={16} aria-hidden="true" />
            )}
            {channelType === 'forum' ? 'Crear foro' : 'Crear canal'}
          </button>
        </>
      }
    >
      <form id="create-channel-form" className="form-stack" onSubmit={submit}>
        <label className="field">
          <span>Nombre</span>
          <div className="input-prefix">
            <Hash size={16} aria-hidden="true" />
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="nuevas-ideas"
              maxLength={60}
              required
            />
          </div>
          <small>Sin espacios: los huecos se convertirán en guiones.</small>
        </label>

        <label className="field">
          <span>Descripción (opcional)</span>
          <input
            type="text"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={
              channelType === 'forum' ? '¿Sobre qué se pregunta aquí?' : '¿De qué se habla aquí?'
            }
            maxLength={160}
          />
        </label>

        <fieldset className="field">
          <legend>Tipo de canal</legend>
          <div className="kind-options" role="radiogroup" aria-label="Tipo de canal">
            <label className={cn('kind-option', channelType === 'chat' && 'is-selected')}>
              <input
                type="radio"
                name="channel-type"
                value="chat"
                checked={channelType === 'chat'}
                onChange={() => setChannelType('chat')}
                className="visually-hidden"
              />
              <span className="kind-icon">
                <MessageSquare size={18} aria-hidden="true" />
              </span>
              <span>
                <strong>Canal de chat</strong>
                <em>Mensajes en tiempo real, como hasta ahora.</em>
              </span>
              {channelType === 'chat' && (
                <Check size={16} className="kind-check" aria-hidden="true" />
              )}
            </label>
            <label className={cn('kind-option', channelType === 'forum' && 'is-selected')}>
              <input
                type="radio"
                name="channel-type"
                value="forum"
                checked={channelType === 'forum'}
                onChange={() => setChannelType('forum')}
                className="visually-hidden"
              />
              <span className="kind-icon">
                <MessagesSquare size={18} aria-hidden="true" />
              </span>
              <span>
                <strong>Foro</strong>
                <em>Temas con título, etiquetas, respuestas y solución.</em>
              </span>
              {channelType === 'forum' && (
                <Check size={16} className="kind-check" aria-hidden="true" />
              )}
            </label>
          </div>
        </fieldset>

        {channelType === 'forum' && (
          <fieldset className="field">
            <legend>Quién puede publicar</legend>
            <div className="kind-options" role="radiogroup" aria-label="Permisos de publicación">
              <label className={cn('kind-option', postPermission === 'everyone' && 'is-selected')}>
                <input
                  type="radio"
                  name="forum-post-permission"
                  value="everyone"
                  checked={postPermission === 'everyone'}
                  onChange={() => setPostPermission('everyone')}
                  className="visually-hidden"
                />
                <span className="kind-icon">
                  <Users size={18} aria-hidden="true" />
                </span>
                <span>
                  <strong>Cualquier miembro</strong>
                  <em>Todas las personas del foro pueden crear temas y responder.</em>
                </span>
                {postPermission === 'everyone' && (
                  <Check size={16} className="kind-check" aria-hidden="true" />
                )}
              </label>
              <label
                className={cn('kind-option', postPermission === 'moderators' && 'is-selected')}
              >
                <input
                  type="radio"
                  name="forum-post-permission"
                  value="moderators"
                  checked={postPermission === 'moderators'}
                  onChange={() => setPostPermission('moderators')}
                  className="visually-hidden"
                />
                <span className="kind-icon">
                  <Lock size={18} aria-hidden="true" />
                </span>
                <span>
                  <strong>Solo moderadores</strong>
                  <em>El resto de miembros puede leer, sin publicar.</em>
                </span>
                {postPermission === 'moderators' && (
                  <Check size={16} className="kind-check" aria-hidden="true" />
                )}
              </label>
            </div>
          </fieldset>
        )}

        <fieldset className="field">
          <legend>Quién puede entrar</legend>
          <div className="kind-options" role="radiogroup" aria-label="Visibilidad del canal">
            <label className={cn('kind-option', kind === 'public' && 'is-selected')}>
              <input
                type="radio"
                name="channel-kind"
                value="public"
                checked={kind === 'public'}
                onChange={() => setKind('public')}
                className="visually-hidden"
              />
              <span className="kind-icon">
                <Globe size={18} aria-hidden="true" />
              </span>
              <span>
                <strong>Público</strong>
                <em>Cualquier persona del espacio puede verlo y unirse.</em>
              </span>
              {kind === 'public' && <Check size={16} className="kind-check" aria-hidden="true" />}
            </label>
            <label className={cn('kind-option', kind === 'private' && 'is-selected')}>
              <input
                type="radio"
                name="channel-kind"
                value="private"
                checked={kind === 'private'}
                onChange={() => setKind('private')}
                className="visually-hidden"
              />
              <span className="kind-icon">
                <Lock size={18} aria-hidden="true" />
              </span>
              <span>
                <strong>Privado</strong>
                <em>Solo entra quien tú añadas. Ideal para borradores y temas delicados.</em>
              </span>
              {kind === 'private' && <Check size={16} className="kind-check" aria-hidden="true" />}
            </label>
          </div>
        </fieldset>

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

export function InviteModal({
  workspace,
  onClose,
  onToast,
}: {
  workspace: WorkspaceInfo
  onClose: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}) {
  const link = `${window.location.origin}/invite/${workspace.inviteCode}`
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      onToast('Enlace de invitación copiado.', 'success')
      window.setTimeout(() => setCopied(false), 2200)
    } catch {
      onToast('No se pudo copiar. Selecciona el enlace y cópialo a mano.', 'error')
    }
  }

  return (
    <Modal
      title="Invitar a alguien"
      subtitle={`Trae a más personas a ${workspace.name}. Sin correos ni servicios externos.`}
      onClose={onClose}
      footer={
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cerrar
        </button>
      }
    >
      <div className="invite-modal-body">
        <label className="field">
          <span>Enlace de invitación</span>
          <div className="invite-link-row">
            <div className="invite-link-box">
              <Link2 size={16} aria-hidden="true" />
              <span>{link}</span>
            </div>
            <button type="button" className="btn-primary" onClick={() => void copy()}>
              {copied ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        </label>

        <div className="invite-code-row">
          <span>Código manual</span>
          <code>{workspace.inviteCode}</code>
        </div>

        <ol className="invite-steps">
          <li>
            <span>1</span>
            <p>Comparte el enlace con la persona que quieras invitar.</p>
          </li>
          <li>
            <span>2</span>
            <p>Al abrirlo podrá crear su cuenta y entrar directamente en el espacio.</p>
          </li>
          <li>
            <span>3</span>
            <p>La verás en Personas y podréis hablar por canales o mensajes directos.</p>
          </li>
        </ol>

        <p className="hint-box">
          <Users size={15} aria-hidden="true" />
          El enlace funciona en este ordenador. Si abres Nexo a tu red local, también servirá para
          otros dispositivos de casa.
        </p>
      </div>
    </Modal>
  )
}

const STATUS_PRESETS = ['', '🎯', '☕', '🌿', '🚀', '💡', '📚', '🌙']

export function ProfileModal({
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
  const [name, setName] = useState(me.name)
  const [title, setTitle] = useState(me.title)
  const [statusEmoji, setStatusEmoji] = useState(me.statusEmoji)
  const [statusText, setStatusText] = useState(me.statusText)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    if (!name.trim()) {
      setError('Escribe tu nombre.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const result = await api.updateProfile({ name, title, statusEmoji, statusText })
      onSaved(result.user, result.workspaces)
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
      title="Tu perfil"
      subtitle="Así te verán las demás personas en Nexo."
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
      <div className="profile-preview">
        <Avatar name={name || me.name} color={me.avatarColor} size={54} />
        <div>
          <strong>{name || 'Tu nombre'}</strong>
          <span>{title || 'Sin cargo'}</span>
          {(statusEmoji || statusText) && (
            <em>
              {statusEmoji} {statusText}
            </em>
          )}
        </div>
        <span className="profile-email">{me.email}</span>
      </div>

      <form id="profile-form" className="form-stack" onSubmit={submit}>
        <div className="form-grid">
          <label className="field">
            <span>Nombre</span>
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
              maxLength={60}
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
          <small>Aparecerá junto a tu nombre en la barra lateral y en tus mensajes directos.</small>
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

export function CreateWorkspaceModal({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (workspaceId: string) => void | Promise<void>
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const result = await api.createWorkspace({ name, description: description || undefined })
      await onCreated(result.workspaceId)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="Crear otro espacio"
      subtitle="Cada espacio tiene sus propios canales y personas. Tú decides cuándo cambias."
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={submitting}>
            Cancelar
          </button>
          <button
            type="submit"
            form="create-workspace-form"
            className="btn-primary"
            disabled={submitting}
          >
            {submitting ? (
              <LoaderCircle size={16} className="spin" aria-hidden="true" />
            ) : (
              <Plus size={16} aria-hidden="true" />
            )}
            Crear espacio
          </button>
        </>
      }
    >
      <form id="create-workspace-form" className="form-stack" onSubmit={submit}>
        <label className="field">
          <span>Nombre del espacio</span>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Laboratorio de ideas"
            maxLength={60}
            required
          />
        </label>
        <label className="field">
          <span>Descripción (opcional)</span>
          <input
            type="text"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="¿Para qué es este espacio?"
            maxLength={160}
          />
        </label>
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

export function ExploreModal({
  discover,
  onClose,
  onJoined,
  onToast,
}: {
  discover: ChannelSummary[]
  onClose: () => void
  onJoined: (channel: ChannelSummary) => void | Promise<void>
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}) {
  const [joiningId, setJoiningId] = useState<string | null>(null)

  const join = async (channel: ChannelSummary) => {
    if (joiningId) return
    setJoiningId(channel.id)
    try {
      const joined = await api.joinChannel(channel.id)
      await onJoined(joined)
      onToast(`Te uniste a #${joined.name}.`, 'success')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setJoiningId(null)
    }
  }

  return (
    <Modal
      title="Explorar canales"
      subtitle="Canales públicos del espacio a los que aún no te has unido."
      onClose={onClose}
      footer={
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cerrar
        </button>
      }
    >
      {discover.length === 0 ? (
        <div className="modal-empty">
          <span>
            <Compass size={24} aria-hidden="true" />
          </span>
          <h3>Ya conoces todos los canales</h3>
          <p>No hay canales públicos nuevos por ahora. Puedes crear el tuyo cuando quieras.</p>
        </div>
      ) : (
        <div className="explore-list">
          {discover.map((channel) => (
            <div className="explore-row" key={channel.id}>
              <span className="explore-icon">
                <Hash size={18} aria-hidden="true" />
              </span>
              <div className="explore-body">
                <strong>#{channel.name}</strong>
                <p>{channel.description || 'Sin descripción.'}</p>
                <span>
                  {channel.memberCount} {channel.memberCount === 1 ? 'miembro' : 'miembros'}
                </span>
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void join(channel)}
                disabled={joiningId !== null}
              >
                {joiningId === channel.id ? (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                ) : (
                  <Plus size={14} aria-hidden="true" />
                )}
                Unirme
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

export function AddMembersModal({
  channel,
  members,
  onClose,
  onAdded,
  onToast,
}: {
  channel: ChannelSummary
  members: WorkspaceMember[]
  onClose: () => void
  onAdded: (channel: ChannelSummary) => void | Promise<void>
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}) {
  const [added, setAdded] = useState<Set<string>>(new Set())
  const [addingId, setAddingId] = useState<string | null>(null)
  const candidates = useMemo(
    () =>
      members.filter((member) => !channel.memberIds.includes(member.id) && !added.has(member.id)),
    [members, channel.memberIds, added],
  )

  const add = async (member: WorkspaceMember) => {
    if (addingId) return
    setAddingId(member.id)
    try {
      const updated = await api.addChannelMember(channel.id, member.id)
      setAdded((current) => new Set(current).add(member.id))
      await onAdded(updated)
      onToast(`${member.name} se unió a #${channel.name}.`, 'success')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setAddingId(null)
    }
  }

  return (
    <Modal
      title={`Añadir personas a #${channel.name}`}
      subtitle="Elige a quién quieres dentro de este canal."
      onClose={onClose}
      footer={
        <button type="button" className="btn-ghost" onClick={onClose}>
          Listo
        </button>
      }
    >
      {candidates.length === 0 ? (
        <div className="modal-empty">
          <span>
            <Users size={24} aria-hidden="true" />
          </span>
          <h3>Todo el espacio ya está aquí</h3>
          <p>No quedan personas por añadir a este canal.</p>
        </div>
      ) : (
        <div className="add-list">
          {candidates.map((member) => (
            <div className="add-row" key={member.id}>
              <Avatar name={member.name} color={member.avatarColor} size={34} />
              <div className="add-body">
                <strong>{member.name}</strong>
                <span>{member.title || member.email}</span>
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void add(member)}
                disabled={addingId !== null}
              >
                {addingId === member.id ? (
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                ) : (
                  <UserPlus size={14} aria-hidden="true" />
                )}
                Añadir
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

export function JoinInviteModal({
  info,
  alreadyMember,
  busy,
  onClose,
  onAccept,
  onOpenExisting,
}: {
  info: InviteInfo
  alreadyMember: boolean
  busy: boolean
  onClose: () => void
  onAccept: () => void
  onOpenExisting: () => void
}) {
  return (
    <Modal
      title={alreadyMember ? 'Ya estás dentro' : 'Te invitaron a un espacio'}
      subtitle={info.workspaceName}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            Ahora no
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={alreadyMember ? onOpenExisting : onAccept}
            disabled={busy}
          >
            {busy ? (
              <LoaderCircle size={16} className="spin" aria-hidden="true" />
            ) : (
              <ArrowRight size={16} aria-hidden="true" />
            )}
            {alreadyMember ? 'Abrir el espacio' : 'Unirme al espacio'}
          </button>
        </>
      }
    >
      <div className="invite-join-body">
        <span className="invite-join-mark">
          <Users size={24} aria-hidden="true" />
        </span>
        <p>
          {info.description ||
            'Un espacio tranquilo para conversar, compartir ideas y avanzar juntos.'}
        </p>
        <span className="invite-join-meta">
          {info.memberCount} {info.memberCount === 1 ? 'persona' : 'personas'} dentro
        </span>
      </div>
    </Modal>
  )
}

const SHORTCUT_GROUPS: Array<{
  title: string
  items: Array<{ keys: string[]; label: string }>
}> = [
  {
    title: 'Navegación',
    items: [
      { keys: ['Ctrl', 'K'], label: 'Abrir la paleta de comandos' },
      { keys: ['Ctrl', 'Shift', 'F'], label: 'Abrir la búsqueda global' },
      { keys: ['Alt', '↑'], label: 'Canal anterior' },
      { keys: ['Alt', '↓'], label: 'Canal siguiente' },
      { keys: ['Alt', 'Shift', 'A'], label: 'Abrir la bandeja de actividad' },
      { keys: ['Alt', 'Shift', 'S'], label: 'Abrir tus mensajes guardados' },
      { keys: ['Esc'], label: 'Cerrar panel, modal o paleta' },
    ],
  },
  {
    title: 'Apariencia',
    items: [
      { keys: ['Ctrl', 'Shift', 'L'], label: 'Cambiar entre tema claro y oscuro' },
      { keys: ['Ctrl', 'Shift', 'D'], label: 'Cambiar la densidad de los mensajes' },
      { keys: ['?'], label: 'Mostrar esta ayuda' },
    ],
  },
  {
    title: 'Al escribir',
    items: [
      { keys: ['Enter'], label: 'Enviar el mensaje' },
      { keys: ['Shift', 'Enter'], label: 'Añadir una línea nueva' },
      { keys: ['@'], label: 'Mencionar a alguien del espacio' },
    ],
  },
]

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="Atajos de teclado"
      subtitle="Todo lo importante, a una combinación de distancia."
      onClose={onClose}
      footer={
        <button type="button" className="btn-primary" onClick={onClose}>
          Entendido
        </button>
      }
    >
      <div className="shortcuts-grid">
        {SHORTCUT_GROUPS.map((group) => (
          <section className="shortcut-group" key={group.title}>
            <h3>{group.title}</h3>
            <ul>
              {group.items.map((item) => (
                <li key={item.label}>
                  <span>{item.label}</span>
                  <span className="shortcut-keys">
                    {item.keys.map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className="hint-box">
        En macOS usa <kbd>⌘</kbd> en lugar de <kbd>Ctrl</kbd>. Los atajos no se activan mientras
        escribes en el compositor.
      </p>
    </Modal>
  )
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger = false,
  busy = false,
  onCancel,
  onConfirm,
}: {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Modal
      title={title}
      size="sm"
      onClose={busy ? () => undefined : onCancel}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onCancel} disabled={busy}>
            Cancelar
          </button>
          <button
            type="button"
            className={danger ? 'btn-danger' : 'btn-primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="confirm-body">{body}</p>
    </Modal>
  )
}
