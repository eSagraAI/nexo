import {
  CHANNEL_PERMISSIONS,
  type ChannelPermissionKey,
  type ChannelPermissionRule,
  type ChannelSummary,
  type WorkspaceMember,
  type WorkspaceRoleInfo,
} from '@nexo/shared'
import { AlertCircle, Check, Globe, LoaderCircle, Lock, ShieldCheck, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { ApiError, api } from '../api'
import { cn } from '../lib/format'
import {
  channelAccessText,
  channelPermissionAudience,
  enabledPermissionOverrides,
  toggleId,
} from '../lib/permissions'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import '../styles/permissions.css'

interface ChannelPermissionsModalProps {
  workspaceId: string
  channel: ChannelSummary
  roles: WorkspaceRoleInfo[]
  members: WorkspaceMember[]
  currentUserId: string
  onClose: () => void
  onSaved: (channel: ChannelSummary) => void | Promise<void>
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
}

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudieron guardar los permisos. Inténtalo de nuevo.'
}

export default function ChannelPermissionsModal({
  workspaceId,
  channel,
  roles,
  members,
  currentUserId,
  onClose,
  onSaved,
  onToast,
}: ChannelPermissionsModalProps) {
  const [kind, setKind] = useState<'public' | 'private'>(
    channel.kind === 'private' ? 'private' : 'public',
  )
  const [accessRoleIds, setAccessRoleIds] = useState<string[]>(channel.accessRoleIds ?? [])
  const [accessUserIds, setAccessUserIds] = useState<string[]>(channel.accessUserIds ?? [])
  const [overrides, setOverrides] = useState<
    Partial<Record<ChannelPermissionKey, ChannelPermissionRule | undefined>>
  >(() => ({ ...(channel.permissionOverrides ?? {}) }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const activeMembers = useMemo(
    () =>
      members.filter(
        (member) =>
          !(
            'suspendedAt' in member &&
            Boolean((member as { suspendedAt?: string | null }).suspendedAt)
          ),
      ),
    [members],
  )

  const selectKind = (next: 'public' | 'private') => {
    if (next === kind) return
    setKind(next)
    setError(null)
    if (next === 'private' && accessRoleIds.length === 0 && accessUserIds.length === 0) {
      setAccessUserIds([...new Set([currentUserId, ...channel.memberIds])])
    }
  }

  const setInherited = (key: ChannelPermissionKey) => {
    setOverrides((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  const setCustom = (key: ChannelPermissionKey) => {
    setOverrides((current) => {
      if (current[key]) return current
      return { ...current, [key]: { roleIds: [], userIds: [] } }
    })
  }

  const toggleRule = (key: ChannelPermissionKey, field: 'roleIds' | 'userIds', id: string) => {
    setOverrides((current) => {
      const rule = current[key] ?? { roleIds: [], userIds: [] }
      return {
        ...current,
        [key]: { ...rule, [field]: toggleId(rule[field], id) },
      }
    })
  }

  const save = async () => {
    if (saving) return
    if (kind === 'private' && accessRoleIds.length === 0 && accessUserIds.length === 0) {
      setError('Elige al menos una persona o un rol con acceso al canal privado.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const updated = await api.updateChannelPermissions(channel.id, {
        kind,
        accessRoleIds: kind === 'private' ? accessRoleIds : [],
        accessUserIds: kind === 'private' ? accessUserIds : [],
        permissionOverrides: enabledPermissionOverrides(overrides),
      })
      onToast(`Permisos de #${channel.name} guardados.`, 'success')
      await onSaved(updated)
      onClose()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={`Permisos de #${channel.name}`}
      subtitle="Decide quién entra y qué puede hacer. Lo que no personalices se hereda del espacio."
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => void save()}
            disabled={saving}
          >
            {saving ? (
              <LoaderCircle size={15} className="spin" aria-hidden="true" />
            ) : (
              <Check size={15} aria-hidden="true" />
            )}
            Guardar permisos
          </button>
        </>
      }
    >
      <div className="perm-panel" data-workspace={workspaceId}>
        {error && (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <section className="perm-card" aria-labelledby="perm-visibility-title">
          <div className="perm-card-head">
            <span className="perm-card-icon" aria-hidden="true">
              {kind === 'private' ? <Lock size={18} /> : <Globe size={18} />}
            </span>
            <div>
              <h3 id="perm-visibility-title">Quién entra al canal</h3>
              <p>
                Un canal público se puede descubrir y unir. Uno privado solo existe para las
                personas y los roles permitidos.
              </p>
            </div>
          </div>

          <div className="perm-choice-grid">
            <button
              type="button"
              className={cn('perm-choice', kind === 'public' && 'is-selected')}
              aria-pressed={kind === 'public'}
              onClick={() => selectKind('public')}
            >
              <span className="perm-choice-top">
                <Globe size={17} aria-hidden="true" />
                <strong>Público</strong>
                {kind === 'public' && (
                  <span className="perm-check" aria-hidden="true">
                    <Check size={12} />
                  </span>
                )}
              </span>
              <small>Cualquier persona del espacio puede encontrarlo y unirse.</small>
            </button>
            <button
              type="button"
              className={cn('perm-choice', kind === 'private' && 'is-selected')}
              aria-pressed={kind === 'private'}
              onClick={() => selectKind('private')}
            >
              <span className="perm-choice-top">
                <Lock size={17} aria-hidden="true" />
                <strong>Privado</strong>
                {kind === 'private' && (
                  <span className="perm-check" aria-hidden="true">
                    <Check size={12} />
                  </span>
                )}
              </span>
              <small>Solo entra quien esté en la lista de personas o tenga un rol permitido.</small>
            </button>
          </div>

          {kind === 'private' && (
            <div className="perm-subcard">
              <div className="perm-subcard-head">
                <div>
                  <h4>Personas y roles permitidos</h4>
                  <p>Los cambios se aplican al guardar y se sincronizan con los roles.</p>
                </div>
                <span className="perm-summary-pill">
                  {accessRoleIds.length + accessUserIds.length === 0
                    ? 'Sin acceso'
                    : `${accessRoleIds.length + accessUserIds.length} seleccionados`}
                </span>
              </div>

              <div className="perm-audience-group">
                <span className="perm-audience-label">Roles con acceso</span>
                <div className="perm-chip-grid">
                  {roles.map((role) => {
                    const pressed = accessRoleIds.includes(role.id)
                    return (
                      <button
                        key={role.id}
                        type="button"
                        className={cn('perm-chip', pressed && 'is-selected')}
                        aria-pressed={pressed}
                        onClick={() => setAccessRoleIds((current) => toggleId(current, role.id))}
                      >
                        <span
                          className="perm-dot"
                          style={{ background: role.color }}
                          aria-hidden="true"
                        />
                        <span>{role.name}</span>
                        {role.builtin && <em>Base</em>}
                        {pressed && <Check size={13} aria-hidden="true" />}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="perm-audience-group">
                <span className="perm-audience-label">Personas con acceso</span>
                <div className="perm-chip-grid">
                  {activeMembers.map((member) => {
                    const pressed = accessUserIds.includes(member.id)
                    return (
                      <button
                        key={member.id}
                        type="button"
                        className={cn('perm-chip', pressed && 'is-selected')}
                        aria-pressed={pressed}
                        onClick={() => setAccessUserIds((current) => toggleId(current, member.id))}
                      >
                        <Avatar
                          name={member.name}
                          color={member.avatarColor}
                          src={member.avatarUrl}
                          size={20}
                          agent={member.isAgent}
                        />
                        <span>{member.name}</span>
                        {member.isAgent && <em>Agente</em>}
                        {pressed && <Check size={13} aria-hidden="true" />}
                      </button>
                    )
                  })}
                </div>
              </div>

              <p className="perm-effective">
                <Users size={14} aria-hidden="true" />
                <span>
                  Acceso actual:{' '}
                  <strong>
                    {channelAccessText(accessRoleIds, accessUserIds, roles, activeMembers)}
                  </strong>
                </span>
              </p>
              <p className="perm-hint">
                El propietario del espacio no entra automáticamente en canales privados ajenos.
                Añádelo aquí o con un rol permitido si debe participar.
              </p>
            </div>
          )}
        </section>

        <section className="perm-card" aria-labelledby="perm-rules-title">
          <div className="perm-card-head">
            <span className="perm-card-icon" aria-hidden="true">
              <ShieldCheck size={18} />
            </span>
            <div>
              <h3 id="perm-rules-title">Permisos del canal</h3>
              <p>
                Cada permiso hereda el valor del espacio por defecto. Si lo personalizas, la regla
                del canal sustituye a la herencia.
              </p>
            </div>
          </div>

          <div className="perm-rule-list">
            {CHANNEL_PERMISSIONS.map((definition) => {
              const rule = overrides[definition.key]
              const custom = Boolean(rule)
              const audience = channelPermissionAudience(definition.key, rule, roles, activeMembers)
              return (
                <article
                  key={definition.key}
                  className={cn('perm-rule-card', custom && 'is-custom')}
                >
                  <div className="perm-rule-head">
                    <div>
                      <strong>{definition.label}</strong>
                      <span>{definition.description}</span>
                    </div>
                    <span className={cn('perm-status', custom && 'is-custom')}>
                      {custom ? 'Personalizado' : 'Heredado'}
                    </span>
                  </div>

                  <fieldset className="perm-mode-row" aria-label={`Modo de ${definition.label}`}>
                    <button
                      type="button"
                      className={cn('perm-mode-btn', !custom && 'is-selected')}
                      aria-pressed={!custom}
                      onClick={() => setInherited(definition.key)}
                    >
                      Heredar del espacio
                    </button>
                    <button
                      type="button"
                      className={cn('perm-mode-btn', custom && 'is-selected')}
                      aria-pressed={custom}
                      onClick={() => setCustom(definition.key)}
                    >
                      Personalizar
                    </button>
                  </fieldset>

                  <p className="perm-effective">
                    <span>
                      {custom ? 'Ahora pueden: ' : 'Hereda: '}
                      <strong>{audience.text}</strong>
                    </span>
                  </p>

                  {rule && (
                    <div className="perm-rule-editor">
                      <div className="perm-audience-group">
                        <span className="perm-audience-label">Roles permitidos</span>
                        <div className="perm-chip-grid">
                          {roles.map((role) => {
                            const pressed = rule.roleIds.includes(role.id)
                            return (
                              <button
                                key={role.id}
                                type="button"
                                className={cn('perm-chip perm-chip-sm', pressed && 'is-selected')}
                                aria-pressed={pressed}
                                onClick={() => toggleRule(definition.key, 'roleIds', role.id)}
                              >
                                <span
                                  className="perm-dot"
                                  style={{ background: role.color }}
                                  aria-hidden="true"
                                />
                                <span>{role.name}</span>
                                {role.builtin && <em>Base</em>}
                                {pressed && <Check size={12} aria-hidden="true" />}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      <div className="perm-audience-group">
                        <span className="perm-audience-label">Personas permitidas</span>
                        <div className="perm-chip-grid">
                          {activeMembers.map((member) => {
                            const pressed = rule.userIds.includes(member.id)
                            return (
                              <button
                                key={member.id}
                                type="button"
                                className={cn('perm-chip perm-chip-sm', pressed && 'is-selected')}
                                aria-pressed={pressed}
                                onClick={() => toggleRule(definition.key, 'userIds', member.id)}
                              >
                                <Avatar
                                  name={member.name}
                                  color={member.avatarColor}
                                  src={member.avatarUrl}
                                  size={18}
                                  agent={member.isAgent}
                                />
                                <span>{member.name}</span>
                                {member.isAgent && <em>Agente</em>}
                                {pressed && <Check size={12} aria-hidden="true" />}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      {rule.roleIds.length === 0 && rule.userIds.length === 0 && (
                        <p className="perm-warning">
                          <AlertCircle size={14} aria-hidden="true" />
                          Sin roles ni personas: solo el propietario podrá usar este permiso.
                        </p>
                      )}
                    </div>
                  )}
                </article>
              )
            })}
          </div>

          <p className="perm-hint">
            El propietario del espacio siempre conserva todos los permisos. Los administradores
            pueden quedar fuera de una regla personalizada si no están en la lista.
          </p>
        </section>
      </div>
    </Modal>
  )
}
