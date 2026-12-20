import type { ChannelSummary, InviteInfo, WorkspaceInfo, WorkspaceMember } from '@nexo/shared'
import {
  AlertCircle,
  ArrowRight,
  Check,
  Compass,
  Copy,
  Hash,
  Link2,
  LoaderCircle,
  Plus,
  UserPlus,
  Users,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import { inviteUrl } from '../lib/public-url'
import { Avatar } from './Avatar'
import { Modal } from './Modal'

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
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
  const link = inviteUrl(workspace.inviteCode)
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
  const isDm = channel.kind === 'dm'
  const label = isDm ? channel.name : `#${channel.name}`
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
      onToast(`${member.name} se unió a ${label}.`, 'success')
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setAddingId(null)
    }
  }

  return (
    <Modal
      title={`Añadir personas a ${label}`}
      subtitle={
        isDm
          ? 'Elige a quién quieres añadir al grupo.'
          : 'Elige a quién quieres dentro de este canal.'
      }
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
          <p>No quedan personas por añadir {isDm ? 'a este grupo' : 'a este canal'}.</p>
        </div>
      ) : (
        <div className="add-list">
          {candidates.map((member) => (
            <div className="add-row" key={member.id}>
              <Avatar
                name={member.name}
                color={member.avatarColor}
                src={member.avatarUrl}
                size={34}
                agent={member.isAgent}
              />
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
