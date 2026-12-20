import type { BootstrapResponse, ChannelSummary, User, WorkspaceMember } from '@nexo/shared'
import { Check, LogOut, UserMinus, UserPlus, Users, X } from 'lucide-react'
import { type FormEvent, useEffect, useMemo, useState } from 'react'
import { ApiError, api } from '../api'
import { canManageGroupMember, GROUP_DM_COLORS, groupColorFor, groupNamePreview } from '../lib/dm'
import { cn } from '../lib/format'
import { isDndActive } from '../lib/notifications'
import { Avatar } from './Avatar'
import { StatusChip } from './StatusChip'

export interface GroupConfirmRequest {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
  onConfirm: () => Promise<void>
}

interface GroupPanelProps {
  boot: BootstrapResponse
  me: User
  onlineIds: Set<string>
  channel: ChannelSummary
  inCallIds?: Set<string>
  onClose: () => void
  onAddMembers: () => void
  onChanged: () => Promise<void> | void
  onLeft: () => Promise<void> | void
  onConfirm: (request: GroupConfirmRequest) => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

function memberSubtitle(member: WorkspaceMember): string {
  if (member.isAgent) return member.agent?.description || 'Agente de Nexo'
  return member.title || 'Miembro del grupo'
}

export function GroupPanel({
  boot,
  me,
  onlineIds,
  channel,
  inCallIds,
  onClose,
  onAddMembers,
  onChanged,
  onLeft,
  onConfirm,
  onToast,
}: GroupPanelProps) {
  const [name, setName] = useState(channel.dmName ?? '')
  const [savingName, setSavingName] = useState(false)
  const [savingColor, setSavingColor] = useState<string | null>(null)

  useEffect(() => {
    setName(channel.dmName ?? '')
  }, [channel.dmName])

  const myRole = boot.members.find((member) => member.id === me.id)?.role ?? 'member'
  const members = useMemo(() => {
    const ids = new Set(channel.memberIds)
    return boot.members
      .filter((member) => ids.has(member.id))
      .sort((left, right) => {
        if (left.id === channel.dmOwnerId) return -1
        if (right.id === channel.dmOwnerId) return 1
        return left.name.localeCompare(right.name, 'es')
      })
  }, [boot.members, channel.memberIds, channel.dmOwnerId])

  const onlineCount = members.filter((member) => onlineIds.has(member.id)).length
  const addableCount = boot.members.length - members.length
  const activeColor = (channel.dmColor ?? groupColorFor(channel.name)).toLowerCase()
  const generatedName = groupNamePreview(
    members.filter((member) => member.id !== me.id).map((member) => member.name),
  )
  const nameUnchanged = name.trim() === (channel.dmName ?? '')

  const saveName = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (savingName || nameUnchanged) return
    setSavingName(true)
    try {
      await api.updateGroupDm(channel.id, { name: name.trim() })
      await onChanged()
      onToast(
        name.trim() ? 'Nombre del grupo actualizado.' : `El grupo se llama ahora ${generatedName}.`,
        'success',
      )
    } catch (error) {
      onToast(
        error instanceof ApiError ? error.message : 'No se pudo cambiar el nombre del grupo.',
        'error',
      )
    } finally {
      setSavingName(false)
    }
  }

  const pickColor = async (color: string) => {
    if (savingColor) return
    setSavingColor(color)
    try {
      await api.updateGroupDm(channel.id, { color })
      await onChanged()
    } catch (error) {
      onToast(
        error instanceof ApiError ? error.message : 'No se pudo cambiar el color del grupo.',
        'error',
      )
    } finally {
      setSavingColor(null)
    }
  }

  const removeMember = (member: WorkspaceMember) => {
    onConfirm({
      title: `Quitar a ${member.name} del grupo`,
      body: `${member.name} dejará de ver esta conversación y sus mensajes.`,
      confirmLabel: 'Quitar',
      danger: true,
      onConfirm: async () => {
        try {
          await api.removeChannelMember(channel.id, member.id)
          await onChanged()
          onToast(`${member.name} ya no está en el grupo.`, 'success')
        } catch (error) {
          onToast(
            error instanceof ApiError ? error.message : 'No se pudo quitar a la persona.',
            'error',
          )
          throw error
        }
      },
    })
  }

  const leaveGroup = () => {
    const alone = members.length <= 1
    onConfirm({
      title: `Salir de ${channel.name}`,
      body: alone
        ? 'Eres la última persona del grupo. Al salir, la conversación y sus mensajes se eliminarán.'
        : 'Dejarás de ver esta conversación y sus mensajes. El grupo seguirá para el resto de personas.',
      confirmLabel: 'Salir del grupo',
      danger: true,
      onConfirm: async () => {
        try {
          await api.removeChannelMember(channel.id, me.id)
          await onLeft()
          onToast(`Saliste de ${channel.name}.`, 'success')
        } catch (error) {
          onToast(
            error instanceof ApiError ? error.message : 'No se pudo salir del grupo.',
            'error',
          )
          throw error
        }
      },
    })
  }

  return (
    <aside className="panel group-panel" aria-label="Detalles del grupo">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2>Grupo</h2>
          <p title={channel.name}>
            {channel.memberCount} {channel.memberCount === 1 ? 'persona' : 'personas'}
            {onlineCount > 0 ? ` · ${onlineCount} en línea` : ''}
          </p>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar grupo">
          <X size={18} />
        </button>
      </header>

      <div className="panel-scroll">
        <section className="group-card" aria-label="Resumen del grupo">
          <Avatar name={channel.name} color={activeColor} size={54} />
          <div className="group-card-body">
            <strong title={channel.name}>{channel.name}</strong>
            <span>
              Grupo privado · {channel.memberCount}{' '}
              {channel.memberCount === 1 ? 'persona' : 'personas'}
            </span>
          </div>
        </section>

        <section className="group-section" aria-label="Nombre y color del grupo">
          <h3>Nombre del grupo</h3>
          <form className="group-name-form" onSubmit={saveName}>
            <label className="visually-hidden" htmlFor="group-name-input">
              Nombre del grupo
            </label>
            <input
              id="group-name-input"
              type="text"
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
              placeholder={generatedName}
              autoComplete="off"
            />
            <button
              type="submit"
              className="btn-secondary btn-sm"
              disabled={savingName || nameUnchanged}
            >
              Guardar
            </button>
          </form>
          <p className="group-hint">
            Déjalo vacío para usar el nombre generado con las personas del grupo.
          </p>
          <fieldset className="group-colors">
            <legend className="visually-hidden">Color del grupo</legend>
            {GROUP_DM_COLORS.map((color, index) => {
              const selected = activeColor === color.toLowerCase()
              return (
                <button
                  key={color}
                  type="button"
                  className={cn('group-color', selected && 'is-active')}
                  style={{ background: color }}
                  onClick={() => void pickColor(color)}
                  aria-label={`Color ${index + 1} del grupo`}
                  aria-pressed={selected}
                  title="Cambiar color del grupo"
                  disabled={savingColor !== null}
                >
                  {selected && <Check size={13} aria-hidden="true" />}
                </button>
              )
            })}
          </fieldset>
        </section>

        <section className="group-section" aria-label="Personas del grupo">
          <div className="members-section-head">
            <span>
              En el grupo ({members.length})
              {members.length > 1 && channel.dmOwnerId === me.id ? ' · Tú administras' : ''}
            </span>
            <button type="button" className="btn-ghost btn-sm" onClick={onAddMembers}>
              <UserPlus size={14} aria-hidden="true" />
              Añadir
            </button>
          </div>
          {members.length <= 1 && (
            <div className="group-empty">
              <Users size={20} aria-hidden="true" />
              <p>Estás solo en este grupo. Añade a alguien para conversar.</p>
            </div>
          )}
          <div className="member-list">
            {members.map((member) => {
              const online = onlineIds.has(member.id)
              const canRemove =
                member.id !== me.id &&
                canManageGroupMember({
                  meId: me.id,
                  targetId: member.id,
                  myWorkspaceRole: myRole,
                  dmOwnerId: channel.dmOwnerId,
                })
              return (
                <div className="member-row" key={member.id}>
                  <Avatar
                    name={member.name}
                    color={member.avatarColor}
                    src={member.avatarUrl}
                    size={34}
                    presence={online ? 'online' : 'offline'}
                    agent={member.isAgent}
                  />
                  <div className="member-body">
                    <div className="member-name-line">
                      <strong>{member.name}</strong>
                      {!member.isAgent && <StatusChip user={member} variant="inline" />}
                      {member.id === me.id && <em>tú</em>}
                      {member.id === channel.dmOwnerId && (
                        <span className="member-chip">Creador</span>
                      )}
                      {member.isAgent && <span className="member-chip is-agent">Agente</span>}
                      {inCallIds?.has(member.id) && (
                        <span className="member-chip is-call">En llamada</span>
                      )}
                      {!member.isAgent && isDndActive(member.dndUntil) && (
                        <span className="member-chip is-dnd">No molestar</span>
                      )}
                    </div>
                    <span className="member-sub">{memberSubtitle(member)}</span>
                  </div>
                  {canRemove && (
                    <button
                      type="button"
                      className="member-dm group-remove"
                      onClick={() => removeMember(member)}
                      aria-label={`Quitar a ${member.name} del grupo`}
                      title="Quitar del grupo"
                    >
                      <UserMinus size={15} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          {addableCount === 0 && (
            <p className="group-hint">Todo el espacio ya está en este grupo.</p>
          )}
        </section>

        <section className="group-section group-danger" aria-label="Salir del grupo">
          <h3>Salir del grupo</h3>
          <p className="group-hint">
            Dejarás de ver esta conversación. Si eras quien la creó y quedan más personas, otra
            pasará a administrarla.
          </p>
          <button type="button" className="btn-danger btn-sm" onClick={leaveGroup}>
            <LogOut size={14} aria-hidden="true" />
            Salir del grupo
          </button>
        </section>
      </div>
    </aside>
  )
}

export default GroupPanel
