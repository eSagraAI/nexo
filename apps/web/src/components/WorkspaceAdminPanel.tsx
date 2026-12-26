import {
  type AdminMember,
  type AdminOverviewResponse,
  type BackupStatusResponse,
  CHANNEL_PERMISSIONS,
  type ChannelSummary,
  CUSTOM_EMOJI_MAX_BYTES,
  CUSTOM_EMOJI_MAX_PER_WORKSPACE,
  type CustomEmoji,
  INVITE_MAX_USES_LIMIT,
  type InviteStatus,
  type User,
  WORKSPACE_ICON_MAX_BYTES,
  WORKSPACE_PERMISSIONS,
  type WorkspaceInvite,
  type WorkspacePermissionKey,
  type WorkspaceRole,
  type WorkspaceRoleInfo,
} from '@nexo/shared'
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  Check,
  Copy,
  DatabaseBackup,
  Download,
  FileUp,
  Hash,
  History,
  Link2,
  LoaderCircle,
  Lock,
  MessagesSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Smile,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import {
  type ChangeEvent,
  type FormEvent,
  lazy,
  type KeyboardEvent as ReactKeyboardEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ApiError, api } from '../api'
import { cn, formatBytes, normalizeText } from '../lib/format'
import {
  channelAccessText,
  channelPermissionAudience,
  customRolesForMember,
  rolePermissionsText,
} from '../lib/permissions'
import { inviteUrl } from '../lib/public-url'
import { formatFullDate, formatRelativeShort } from '../lib/time'
import { Avatar } from './Avatar'
import ChannelPermissionsModal from './ChannelPermissionsModal'
import { Modal } from './Modal'
import { StatusChip } from './StatusChip'
import { WorkspaceMark } from './WorkspaceMark'
import '../styles/admin.css'

const SourceImportPanel = lazy(() => import('./SourceImportPanel'))

export type AdminTab =
  | 'general'
  | 'members'
  | 'roles'
  | 'invites'
  | 'channels'
  | 'emojis'
  | 'backups'
  | 'import'
  | 'audit'

const TABS: Array<{ id: AdminTab; label: string; icon: typeof Settings }> = [
  { id: 'general', label: 'Ajustes', icon: Settings },
  { id: 'members', label: 'Miembros', icon: Users },
  { id: 'roles', label: 'Roles y permisos', icon: ShieldCheck },
  { id: 'invites', label: 'Invitaciones', icon: Link2 },
  { id: 'channels', label: 'Canales', icon: Hash },
  { id: 'emojis', label: 'Emojis', icon: Smile },
  { id: 'backups', label: 'Copias', icon: DatabaseBackup },
  { id: 'import', label: 'Importar', icon: FileUp },
  { id: 'audit', label: 'Auditoría', icon: History },
]

const ROLE_COLOR_PRESETS = [
  '#2f8f7a',
  '#3f8ea6',
  '#c26a3d',
  '#8a5bb8',
  '#b8862d',
  '#c24b5a',
] as const

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  member: 'Miembro',
}

const INVITE_STATUS_LABELS: Record<InviteStatus, string> = {
  active: 'Activa',
  revoked: 'Revocada',
  expired: 'Caducada',
  used_up: 'Agotada',
}

const AUDIT_TYPE_LABELS: Record<string, string> = {
  'workspace.created': 'Espacio',
  'workspace.name': 'Ajustes',
  'workspace.description': 'Ajustes',
  'workspace.color': 'Ajustes',
  'workspace.channel_policy': 'Ajustes',
  'workspace.icon': 'Ajustes',
  'invite.created': 'Invitación',
  'invite.revoked': 'Invitación',
  'invite.accepted': 'Invitación',
  'member.role': 'Miembro',
  'member.roles': 'Roles',
  'member.ownership_transferred': 'Miembro',
  'member.suspended': 'Miembro',
  'member.reactivated': 'Miembro',
  'member.removed': 'Miembro',
  'role.created': 'Roles',
  'role.updated': 'Roles',
  'role.deleted': 'Roles',
  'channel.created': 'Canal',
  'channel.archived': 'Canal',
  'channel.unarchived': 'Canal',
  'channel.permissions': 'Canal',
  'emoji.created': 'Emoji',
  'emoji.deleted': 'Emoji',
  'backup.created': 'Copias',
  'backup.failed': 'Copias',
  'workspace.exported': 'Exportación',
  'workspace.imported': 'Importación',
}

const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError
    ? caught.message
    : 'No se pudo completar la acción. Inténtalo de nuevo.'
}

function safeHex(value: string, fallback = '#2f8f7a'): string {
  return /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim().toLowerCase() : fallback
}

interface TabProps {
  workspaceId: string
  overview: AdminOverviewResponse
  me: User
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
  onDataChanged: () => Promise<void>
  onEditChannelPermissions: (channel: ChannelSummary) => void
}

function actorBaseRole(overview: AdminOverviewResponse, userId: string): WorkspaceRole {
  return overview.members.find((member) => member.id === userId)?.role ?? 'member'
}

function canSeeAdminTab(tab: AdminTab, overview: AdminOverviewResponse, userId: string): boolean {
  const role = actorBaseRole(overview, userId)
  if (role === 'owner' || role === 'admin') return true
  const permissions = overview.myPermissions
  if (tab === 'members') {
    return permissions.includes('manageMembers') || permissions.includes('removeMembers')
  }
  if (tab === 'invites') return permissions.includes('createInvites')
  if (tab === 'channels') return permissions.includes('manageChannels')
  if (tab === 'audit') return permissions.includes('viewAudit')
  return false
}

function activePeople(overview: AdminOverviewResponse): AdminMember[] {
  return overview.members.filter((member) => !member.suspendedAt)
}

function GeneralTab({ workspaceId, overview, onToast, onDataChanged }: TabProps) {
  const workspace = overview.workspace
  const [name, setName] = useState(workspace.name)
  const [description, setDescription] = useState(workspace.description)
  const [color, setColor] = useState(workspace.color)
  const [allowCreation, setAllowCreation] = useState(workspace.allowMemberChannelCreation)
  const [saving, setSaving] = useState(false)
  const [iconBusy, setIconBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const iconInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setName(workspace.name)
    setDescription(workspace.description)
    setColor(workspace.color)
    setAllowCreation(workspace.allowMemberChannelCreation)
  }, [workspace.name, workspace.description, workspace.color, workspace.allowMemberChannelCreation])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return
    if (name.trim().length < 2) {
      setError('El nombre debe tener al menos 2 caracteres.')
      return
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(color.trim())) {
      setError('Usa un color con formato #RRGGBB.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await api.updateWorkspace(workspaceId, {
        name: name.trim(),
        description: description.trim(),
        color: color.trim().toLowerCase(),
        allowMemberChannelCreation: allowCreation,
      })
      onToast('Ajustes del espacio guardados.', 'success')
      await onDataChanged()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  const uploadIcon = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || iconBusy) return
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      onToast('Usa una imagen PNG, JPG, GIF o WebP.', 'error')
      return
    }
    if (file.size > WORKSPACE_ICON_MAX_BYTES) {
      onToast(`El icono supera el límite de ${formatBytes(WORKSPACE_ICON_MAX_BYTES)}.`, 'error')
      return
    }
    setIconBusy(true)
    try {
      await api.uploadWorkspaceIcon(workspaceId, file)
      onToast('Icono del espacio actualizado.', 'success')
      await onDataChanged()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setIconBusy(false)
    }
  }

  const removeIcon = async () => {
    if (iconBusy) return
    setIconBusy(true)
    try {
      await api.deleteWorkspaceIcon(workspaceId)
      onToast('Icono eliminado.', 'success')
      await onDataChanged()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setIconBusy(false)
    }
  }

  return (
    <div className="admin-section">
      <div className="admin-ws-identity">
        <WorkspaceMark
          workspace={{
            name: name || workspace.name,
            color: safeHex(color),
            iconUrl: workspace.iconUrl,
          }}
          size={64}
          className="admin-ws-preview"
        />
        <div className="admin-ws-identity-body">
          <strong>{name || workspace.name}</strong>
          <span>{description || 'Sin descripción.'}</span>
          <div className="admin-ws-icon-actions">
            <input
              ref={iconInputRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="visually-hidden"
              onChange={(event) => void uploadIcon(event)}
              aria-label="Elegir icono del espacio"
              tabIndex={-1}
            />
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => iconInputRef.current?.click()}
              disabled={iconBusy}
            >
              {iconBusy ? (
                <LoaderCircle size={14} className="spin" aria-hidden="true" />
              ) : (
                <Upload size={14} aria-hidden="true" />
              )}
              Subir icono
            </button>
            {workspace.iconUrl && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => void removeIcon()}
                disabled={iconBusy}
              >
                <Trash2 size={14} aria-hidden="true" />
                Quitar icono
              </button>
            )}
          </div>
          <small>PNG, JPG, GIF o WebP. Máximo {formatBytes(WORKSPACE_ICON_MAX_BYTES)}.</small>
        </div>
      </div>

      <form className="form-stack" onSubmit={submit}>
        <label className="field">
          <span>Nombre del espacio</span>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            required
          />
        </label>
        <label className="field">
          <span>Descripción</span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={2}
            maxLength={160}
            placeholder="¿Para qué es este espacio?"
          />
        </label>
        <div className="admin-color-field">
          <label className="field">
            <span>Color del espacio</span>
            <div className="admin-color-row">
              <input
                type="color"
                value={safeHex(color)}
                onChange={(event) => setColor(event.target.value)}
                aria-label="Elegir color del espacio"
              />
              <input
                type="text"
                value={color}
                onChange={(event) => setColor(event.target.value)}
                maxLength={7}
                placeholder="#2f8f7a"
                aria-label="Código de color hexadecimal"
              />
            </div>
          </label>
        </div>

        <label className="admin-toggle">
          <input
            type="checkbox"
            checked={allowCreation}
            onChange={(event) => setAllowCreation(event.target.checked)}
          />
          <span>
            <strong>Cualquier miembro puede crear canales</strong>
            <em>
              Si lo desactivas, solo el propietario y los administradores podrán crear canales y
              foros.
            </em>
          </span>
        </label>

        <p className="admin-hint">
          Todos los cambios de ajustes, icono y política de canales quedan registrados en la
          auditoría.
        </p>

        {error && (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="admin-form-actions">
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <LoaderCircle size={15} className="spin" aria-hidden="true" />}
            Guardar ajustes
          </button>
        </div>
      </form>
    </div>
  )
}

interface RoleEditorModalProps {
  workspaceId: string
  role: WorkspaceRoleInfo | null
  onClose: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
  onSaved: () => Promise<void>
}

function RoleEditorModal({ workspaceId, role, onClose, onToast, onSaved }: RoleEditorModalProps) {
  const builtin = Boolean(role?.builtin)
  const [name, setName] = useState(role?.name ?? '')
  const [color, setColor] = useState(role?.color ?? ROLE_COLOR_PRESETS[2])
  const [permissions, setPermissions] = useState<WorkspacePermissionKey[]>(role?.permissions ?? [])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const togglePermission = (key: WorkspacePermissionKey) => {
    setPermissions((current) =>
      current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key],
    )
  }

  const save = async () => {
    if (saving) return
    const trimmed = name.trim()
    if (!builtin && trimmed.length < 2) {
      setError('El nombre del rol debe tener al menos 2 caracteres.')
      return
    }
    if (!builtin && !/^#[0-9a-fA-F]{6}$/.test(color.trim())) {
      setError('Usa un color con formato #RRGGBB.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      if (role) {
        await api.updateRole(
          workspaceId,
          role.id,
          builtin ? { permissions } : { name: trimmed, color: safeHex(color), permissions },
        )
        onToast(`Rol «${trimmed}» actualizado.`, 'success')
      } else {
        await api.createRole(workspaceId, {
          name: trimmed,
          color: safeHex(color),
          permissions,
        })
        onToast(`Rol «${trimmed}» creado.`, 'success')
      }
      await onSaved()
      onClose()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={role ? (builtin ? `Permisos de ${role.name}` : 'Editar rol') : 'Nuevo rol'}
      subtitle={
        builtin
          ? 'Los roles base conservan su nombre y su color. Puedes ajustar sus permisos.'
          : 'Ponle un nombre, un color y elige qué puede hacer este rol.'
      }
      size="md"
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
            {saving && <LoaderCircle size={15} className="spin" aria-hidden="true" />}
            {role ? 'Guardar rol' : 'Crear rol'}
          </button>
        </>
      }
    >
      <div className="perm-panel admin-permissions">
        {error && (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {!builtin && (
          <div className="admin-role-form-grid">
            <label className="field">
              <span>Nombre del rol</span>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={40}
                placeholder="Por ejemplo, Moderador"
              />
            </label>
            <div className="field">
              <span>Color del rol</span>
              <div className="admin-color-row">
                <input
                  type="color"
                  value={safeHex(color)}
                  onChange={(event) => setColor(event.target.value)}
                  aria-label="Elegir color del rol"
                />
                <input
                  type="text"
                  value={color}
                  onChange={(event) => setColor(event.target.value)}
                  maxLength={7}
                  placeholder="#3f8ea6"
                  aria-label="Código de color del rol"
                />
              </div>
            </div>
            <div className="admin-role-swatches">
              {ROLE_COLOR_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={cn('admin-role-swatch', safeHex(color) === preset && 'is-selected')}
                  style={{ background: preset }}
                  aria-label={`Usar color ${preset}`}
                  aria-pressed={safeHex(color) === preset}
                  onClick={() => setColor(preset)}
                />
              ))}
            </div>
          </div>
        )}

        <div>
          <span className="perm-audience-label">Permisos del espacio</span>
          <div className="admin-check-list">
            {WORKSPACE_PERMISSIONS.map((permission) => {
              const checked = permissions.includes(permission.key)
              return (
                <label
                  key={permission.key}
                  className={cn('admin-check-card', checked && 'is-selected')}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => togglePermission(permission.key)}
                  />
                  <span className="admin-check-copy">
                    <strong>{permission.label}</strong>
                    <span>{permission.description}</span>
                  </span>
                </label>
              )
            })}
          </div>
        </div>

        <p className="perm-hint">
          Los cambios afectan a todas las personas que tienen este rol, incluidos los agentes. El
          propietario siempre conserva todos los permisos.
        </p>
      </div>
    </Modal>
  )
}

interface MemberRolesModalProps {
  workspaceId: string
  member: AdminMember
  roles: WorkspaceRoleInfo[]
  onClose: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
  onSaved: () => Promise<void>
}

function MemberRolesModal({
  workspaceId,
  member,
  roles,
  onClose,
  onToast,
  onSaved,
}: MemberRolesModalProps) {
  const customRoles = roles.filter((role) => !role.builtin)
  const [selected, setSelected] = useState<string[]>(() =>
    customRolesForMember(roles, member.roleIds).map((role) => role.id),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const toggle = (roleId: string) => {
    setSelected((current) =>
      current.includes(roleId) ? current.filter((entry) => entry !== roleId) : [...current, roleId],
    )
  }

  const save = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await api.setMemberRoles(workspaceId, member.id, selected)
      onToast(`Roles de ${member.name} actualizados.`, 'success')
      await onSaved()
      onClose()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={`Roles propios de ${member.name}`}
      subtitle="El rol base se cambia en la fila de la persona. Aquí puedes asignar varios roles propios a la vez."
      size="md"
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
            {saving && <LoaderCircle size={15} className="spin" aria-hidden="true" />}
            Guardar roles
          </button>
        </>
      }
    >
      <div className="perm-panel admin-permissions">
        {error && (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        {customRoles.length === 0 ? (
          <p className="admin-empty">
            Todavía no hay roles propios. Créalos en la pestaña «Roles y permisos» y vuelve aquí
            para asignarlos.
          </p>
        ) : (
          <div className="admin-check-list">
            {customRoles.map((role) => {
              const checked = selected.includes(role.id)
              return (
                <label key={role.id} className={cn('admin-check-card', checked && 'is-selected')}>
                  <input type="checkbox" checked={checked} onChange={() => toggle(role.id)} />
                  <span
                    className="perm-dot perm-dot-lg"
                    style={{ background: role.color }}
                    aria-hidden="true"
                  />
                  <span className="admin-check-copy">
                    <strong>{role.name}</strong>
                    <span>{rolePermissionsText(role.permissions)}</span>
                  </span>
                </label>
              )
            })}
          </div>
        )}
        <p className="perm-hint">
          Los permisos efectivos de una persona son la unión de su rol base (
          {ROLE_LABELS[member.role]}) y de los roles propios que marques aquí.
        </p>
      </div>
    </Modal>
  )
}

function RolesPermissionsTab({
  workspaceId,
  overview,
  me,
  onToast,
  onDataChanged,
  onEditChannelPermissions,
}: TabProps) {
  const [editor, setEditor] = useState<{ role: WorkspaceRoleInfo | null } | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const people = activePeople(overview)
  const canEdit = ['owner', 'admin'].includes(actorBaseRole(overview, me.id))

  const removeRole = async (role: WorkspaceRoleInfo) => {
    if (deletingId) return
    const confirmed = window.confirm(
      `¿Eliminar el rol «${role.name}»? Se quitará de las personas y de los canales que lo usaban.`,
    )
    if (!confirmed) return
    setDeletingId(role.id)
    try {
      await api.deleteRole(workspaceId, role.id)
      onToast(`Rol «${role.name}» eliminado.`, 'success')
      await onDataChanged()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="admin-section admin-permissions">
      <div className="admin-section-head">
        <div>
          <h3>Roles y permisos</h3>
          <p>
            Organiza qué puede hacer cada persona en el espacio y ajusta cada canal sin perder de
            vista lo que hereda.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => setEditor({ role: null })}
          >
            <Plus size={14} aria-hidden="true" />
            Nuevo rol
          </button>
        )}
      </div>

      <div className="admin-guide-grid">
        <article className="admin-guide-card">
          <span className="admin-guide-step">1</span>
          <strong>Elige un rol</strong>
          <p>
            Cada rol reúne permisos del espacio. Una persona puede tener su rol base y varios roles
            propios.
          </p>
        </article>
        <article className="admin-guide-card">
          <span className="admin-guide-step">2</span>
          <strong>Ajusta cada canal</strong>
          <p>
            Los permisos del canal heredan del espacio. Si personalizas uno, esa regla sustituye a
            la herencia.
          </p>
        </article>
        <article className="admin-guide-card">
          <span className="admin-guide-step">3</span>
          <strong>Decide quién entra</strong>
          <p>
            En canales privados solo participan las personas y los roles permitidos. El propietario
            no entra solo.
          </p>
        </article>
      </div>

      <div className="admin-subsection">
        <div className="admin-subsection-head">
          <h4>Roles del espacio</h4>
          <p>
            {overview.roles.length} roles · {overview.members.length} personas
          </p>
        </div>
        <div className="admin-role-grid">
          {overview.roles.map((role) => {
            const ownerRole = role.builtinKey === 'owner'
            const memberCount = overview.members.filter((member) =>
              member.roleIds?.includes(role.id),
            ).length
            const granted = ownerRole
              ? WORKSPACE_PERMISSIONS.map((item) => item.key)
              : role.permissions
            return (
              <article key={role.id} className="admin-role-card">
                <div className="admin-role-card-head">
                  <div className="admin-role-title">
                    <span
                      className="perm-dot perm-dot-lg"
                      style={{ background: role.color }}
                      aria-hidden="true"
                    />
                    <strong>{role.name}</strong>
                    {role.builtinKey && (
                      <span className="admin-tag">Base · {ROLE_LABELS[role.builtinKey]}</span>
                    )}
                    {!role.builtin && <span className="admin-tag">Propio</span>}
                  </div>
                  <span className="admin-role-count">
                    {memberCount} {memberCount === 1 ? 'persona' : 'personas'}
                  </span>
                </div>
                {ownerRole ? (
                  <p className="admin-role-desc">
                    El propietario siempre puede hacer todo y no se puede editar.
                  </p>
                ) : (
                  <p className="admin-role-desc">
                    {role.builtinKey === 'admin'
                      ? 'Rol base de administración. Puedes ajustar qué permisos conserva.'
                      : role.builtinKey === 'member'
                        ? 'Rol base de cualquier persona del espacio. Puedes ajustar sus permisos.'
                        : 'Rol propio: solo tiene los permisos que marques.'}
                  </p>
                )}
                <ul className="admin-role-perms">
                  {WORKSPACE_PERMISSIONS.map((permission) => {
                    const allowed = granted.includes(permission.key)
                    return (
                      <li key={permission.key} className={cn(allowed && 'is-granted')}>
                        {allowed ? (
                          <Check size={13} aria-hidden="true" />
                        ) : (
                          <X size={13} aria-hidden="true" />
                        )}
                        <span>{permission.label}</span>
                      </li>
                    )
                  })}
                </ul>
                {canEdit && !ownerRole && (
                  <div className="admin-role-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => setEditor({ role })}
                    >
                      <Pencil size={13} aria-hidden="true" />
                      {role.builtin ? 'Editar permisos' : 'Editar'}
                    </button>
                    {!role.builtin && (
                      <button
                        type="button"
                        className="btn-ghost btn-sm is-danger-text"
                        onClick={() => void removeRole(role)}
                        disabled={deletingId !== null}
                      >
                        {deletingId === role.id ? (
                          <LoaderCircle size={13} className="spin" aria-hidden="true" />
                        ) : (
                          <Trash2 size={13} aria-hidden="true" />
                        )}
                        Eliminar
                      </button>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      </div>

      <div className="admin-subsection">
        <div className="admin-subsection-head">
          <h4>Permisos por canal</h4>
          <p>Revisa de un vistazo qué hereda cada canal y qué reglas tiene personalizadas.</p>
        </div>
        <div className="admin-channel-perm-grid">
          {overview.channels.length === 0 && (
            <p className="admin-empty">Este espacio todavía no tiene canales.</p>
          )}
          {overview.channels.map((channel) => {
            const archived = Boolean(channel.archived)
            return (
              <article key={channel.id} className="admin-channel-perm-card">
                <div className="admin-channel-perm-head">
                  <div className="admin-channel-perm-title">
                    <span className="admin-channel-icon" aria-hidden="true">
                      {channel.channelType === 'forum' ? (
                        <MessagesSquare size={16} />
                      ) : channel.kind === 'private' ? (
                        <Lock size={15} />
                      ) : (
                        <Hash size={16} />
                      )}
                    </span>
                    <strong>#{channel.name}</strong>
                    <span
                      className={cn(
                        'admin-badge',
                        channel.kind === 'private' ? 'is-private' : 'is-public',
                      )}
                    >
                      {channel.kind === 'private' ? 'Privado' : 'Público'}
                    </span>
                    {channel.channelType === 'forum' && <span className="admin-tag">Foro</span>}
                    {archived && <span className="admin-badge is-inactive">Archivado</span>}
                  </div>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => onEditChannelPermissions(channel)}
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    Editar permisos
                  </button>
                </div>
                <p className="admin-channel-perm-access">
                  {channel.kind === 'private' ? (
                    <>
                      <Lock size={13} aria-hidden="true" />
                      <span>
                        Entran:{' '}
                        <strong>
                          {channelAccessText(
                            channel.accessRoleIds ?? [],
                            channel.accessUserIds ?? [],
                            overview.roles,
                            people,
                          )}
                        </strong>
                      </span>
                    </>
                  ) : (
                    <>
                      <Users size={13} aria-hidden="true" />
                      <span>Cualquier persona del espacio puede entrar y unirse.</span>
                    </>
                  )}
                </p>
                <div className="admin-channel-perm-list">
                  {CHANNEL_PERMISSIONS.map((definition) => {
                    const rule = channel.permissionOverrides?.[definition.key]
                    const audience = channelPermissionAudience(
                      definition.key,
                      rule,
                      overview.roles,
                      people,
                    )
                    return (
                      <div
                        key={definition.key}
                        className={cn('admin-channel-perm-row', rule && 'is-custom')}
                      >
                        <div className="admin-channel-perm-label">
                          <strong>{definition.label}</strong>
                          <span className={cn('perm-status', rule && 'is-custom')}>
                            {rule ? 'Personalizado' : 'Heredado'}
                          </span>
                        </div>
                        <span className="admin-channel-perm-audience">{audience.text}</span>
                      </div>
                    )
                  })}
                </div>
              </article>
            )
          })}
        </div>
        <p className="admin-hint">
          El propietario del espacio siempre conserva todos los permisos de cada canal. Los cambios
          en roles y permisos quedan registrados en la auditoría.
        </p>
      </div>

      {editor && (
        <RoleEditorModal
          workspaceId={workspaceId}
          role={editor.role}
          onClose={() => setEditor(null)}
          onToast={onToast}
          onSaved={onDataChanged}
        />
      )}
    </div>
  )
}

function MembersTab({ workspaceId, overview, me, onToast, onDataChanged }: TabProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [rolesMember, setRolesMember] = useState<AdminMember | null>(null)
  const actorRole = actorBaseRole(overview, me.id)
  const isOwner = actorRole === 'owner'
  const canAssignRoles = actorRole === 'owner' || actorRole === 'admin'
  const canManageMembers = canAssignRoles || overview.myPermissions.includes('manageMembers')
  const canRemoveMembers = canAssignRoles || overview.myPermissions.includes('removeMembers')

  const run = async (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
  ): Promise<void> => {
    if (busyKey) return
    setBusyKey(key)
    try {
      await action()
      onToast(successMessage, 'success')
      await onDataChanged()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const changeRole = (member: AdminMember, select: HTMLSelectElement, role: WorkspaceRole) => {
    if (role === member.role) return
    if (role === 'owner') {
      const ok = window.confirm(
        `¿Transferir la propiedad del espacio a ${member.name}? Tú pasarás a ser administrador.`,
      )
      if (!ok) {
        select.value = member.role
        return
      }
    }
    void run(
      `role-${member.id}`,
      () => api.updateMemberRole(workspaceId, member.id, role),
      role === 'owner'
        ? `Propiedad transferida a ${member.name}.`
        : `Rol de ${member.name} actualizado a ${ROLE_LABELS[role]}.`,
    )
  }

  const toggleSuspend = (member: AdminMember) => {
    const suspending = !member.suspendedAt
    if (
      suspending &&
      !window.confirm(`¿Suspender a ${member.name}? Perderá el acceso al espacio al momento.`)
    ) {
      return
    }
    void run(
      `suspend-${member.id}`,
      () => api.setMemberSuspended(workspaceId, member.id, suspending),
      suspending ? `${member.name} quedó suspendido.` : `${member.name} vuelve a tener acceso.`,
    )
  }

  const removeMember = (member: AdminMember) => {
    if (
      !window.confirm(
        `¿Expulsar a ${member.name} del espacio? Perderá el acceso al momento y saldrá de sus canales.`,
      )
    ) {
      return
    }
    void run(
      `remove-${member.id}`,
      () => api.removeMember(workspaceId, member.id),
      `${member.name} fue expulsado del espacio.`,
    )
  }

  const activeCount = overview.members.filter((member) => !member.suspendedAt).length

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h3>Personas del espacio</h3>
          <p>
            {overview.members.length} en total · {activeCount} con acceso ·{' '}
            {overview.onlineUserIds.length} en línea ahora
          </p>
        </div>
      </div>
      <div className="admin-list">
        {overview.members.map((member) => {
          const isSelf = member.id === me.id
          const suspended = Boolean(member.suspendedAt)
          const protectedTarget =
            member.role === 'owner' || (member.role === 'admin' && actorRole !== 'owner')
          const canSuspendTarget = canManageMembers && !isSelf && !protectedTarget
          const canRemoveTarget = canRemoveMembers && !isSelf && !protectedTarget
          const customRoles = customRolesForMember(overview.roles, member.roleIds)
          const rowBusy = busyKey !== null
          return (
            <div key={member.id} className={cn('admin-member-row', suspended && 'is-suspended')}>
              <Avatar
                name={member.name}
                color={member.avatarColor}
                src={member.avatarUrl}
                size={38}
                presence={suspended ? null : member.online ? 'online' : 'offline'}
                agent={member.isAgent}
              />
              <div className="admin-member-body">
                <div className="admin-member-name">
                  <strong>{member.name}</strong>
                  {isSelf && <em className="admin-tag">Tú</em>}
                  {!member.isAgent && <StatusChip user={member} variant="inline" />}
                  <span className={cn('admin-role-badge', `is-${member.role}`)}>
                    {ROLE_LABELS[member.role]}
                  </span>
                  {customRoles.map((role) => (
                    <span key={role.id} className="admin-custom-role-chip">
                      <span
                        className="perm-dot"
                        style={{ background: role.color }}
                        aria-hidden="true"
                      />
                      {role.name}
                    </span>
                  ))}
                  {member.agent && <span className="admin-tag">Agente</span>}
                  {suspended && <span className="admin-badge is-danger">Suspendido</span>}
                  {!suspended && member.online && (
                    <span className="admin-badge is-online">En línea</span>
                  )}
                </div>
                <span className="admin-member-meta">
                  {member.title || member.agent?.description || member.email}
                  {member.suspendedAt
                    ? ` · Suspendido ${formatRelativeShort(member.suspendedAt)}`
                    : ` · Se unió ${formatRelativeShort(member.joinedAt)}`}
                </span>
              </div>
              <div className="admin-member-actions">
                <label className="admin-inline-field">
                  <span className="visually-hidden">Rol de {member.name}</span>
                  <select
                    value={member.role}
                    disabled={!isOwner || isSelf || rowBusy}
                    title={
                      !isOwner
                        ? 'Solo el propietario puede cambiar roles.'
                        : isSelf
                          ? 'No puedes cambiar tu propio rol.'
                          : `Rol de ${member.name}`
                    }
                    aria-label={`Rol de ${member.name}`}
                    onChange={(event) =>
                      changeRole(member, event.currentTarget, event.target.value as WorkspaceRole)
                    }
                  >
                    <option value="member">Miembro</option>
                    <option value="admin">Administrador</option>
                    <option value="owner">Propietario</option>
                  </select>
                </label>
                {canAssignRoles && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => setRolesMember(member)}
                    disabled={rowBusy}
                    aria-label={`Roles propios de ${member.name}`}
                  >
                    <UserPlus size={14} aria-hidden="true" />
                    Roles
                  </button>
                )}
                {canSuspendTarget && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => toggleSuspend(member)}
                    disabled={rowBusy}
                    aria-label={
                      suspended ? `Reactivar a ${member.name}` : `Suspender a ${member.name}`
                    }
                  >
                    {busyKey === `suspend-${member.id}` ? (
                      <LoaderCircle size={14} className="spin" aria-hidden="true" />
                    ) : suspended ? (
                      <UserCheck size={14} aria-hidden="true" />
                    ) : (
                      <UserMinus size={14} aria-hidden="true" />
                    )}
                    {suspended ? 'Reactivar' : 'Suspender'}
                  </button>
                )}
                {canRemoveTarget && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm is-danger-text"
                    onClick={() => removeMember(member)}
                    disabled={rowBusy}
                    aria-label={`Expulsar a ${member.name}`}
                  >
                    {busyKey === `remove-${member.id}` ? (
                      <LoaderCircle size={14} className="spin" aria-hidden="true" />
                    ) : (
                      <Trash2 size={14} aria-hidden="true" />
                    )}
                    Expulsar
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
      <p className="admin-hint">
        Al suspender o expulsar, la persona pierde el acceso al momento y deja de recibir mensajes.
        El propietario no puede ser suspendido ni expulsado; para cambiar de propietario, transfiere
        la propiedad desde su rol. Usa «Roles» para asignar varios roles propios a una persona: sus
        permisos son la unión de todos ellos.
      </p>
      {rolesMember && (
        <MemberRolesModal
          workspaceId={workspaceId}
          member={rolesMember}
          roles={overview.roles}
          onClose={() => setRolesMember(null)}
          onToast={onToast}
          onSaved={async () => {
            await onDataChanged()
            setRolesMember((current) =>
              current ? (overview.members.find((item) => item.id === current.id) ?? current) : null,
            )
          }}
        />
      )}
    </div>
  )
}

function InvitesTab({ workspaceId, overview, onToast, onDataChanged }: TabProps) {
  const [label, setLabel] = useState('')
  const [expiresChoice, setExpiresChoice] = useState('')
  const [customHours, setCustomHours] = useState('24')
  const [maxUses, setMaxUses] = useState('')
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (creating) return
    let expiresInHours: number | null = null
    if (expiresChoice === 'custom') {
      const value = Number(customHours)
      if (!Number.isFinite(value) || value <= 0 || value > 24 * 365) {
        setError('Indica una caducidad entre 1 y 8760 horas.')
        return
      }
      expiresInHours = value
    } else if (expiresChoice) {
      expiresInHours = Number(expiresChoice)
    }
    let parsedMaxUses: number | null = null
    if (maxUses.trim()) {
      const value = Number(maxUses)
      if (!Number.isInteger(value) || value < 1 || value > INVITE_MAX_USES_LIMIT) {
        setError(`El máximo de usos debe ser un entero entre 1 y ${INVITE_MAX_USES_LIMIT}.`)
        return
      }
      parsedMaxUses = value
    }
    setCreating(true)
    setError(null)
    try {
      await api.createInvite(workspaceId, {
        label: label.trim() || undefined,
        expiresInHours,
        maxUses: parsedMaxUses,
      })
      onToast('Invitación creada.', 'success')
      setLabel('')
      setMaxUses('')
      await onDataChanged()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setCreating(false)
    }
  }

  const copyLink = async (invite: WorkspaceInvite) => {
    const link = inviteUrl(invite.code)
    try {
      await navigator.clipboard.writeText(link)
      onToast('Enlace de invitación copiado.', 'success')
    } catch {
      onToast('No se pudo copiar. Selecciona el enlace y cópialo a mano.', 'error')
    }
  }

  const revoke = async (invite: WorkspaceInvite) => {
    if (busyId) return
    if (!window.confirm('¿Revocar esta invitación? El enlace dejará de funcionar al momento.')) {
      return
    }
    setBusyId(invite.id)
    try {
      await api.revokeInvite(workspaceId, invite.id)
      onToast('Invitación revocada.', 'success')
      await onDataChanged()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h3>Enlaces de invitación</h3>
          <p>Crea enlaces con caducidad y límite de usos, o revócalos cuando quieras.</p>
        </div>
      </div>

      <form className="admin-invite-form" onSubmit={create}>
        <label className="field">
          <span>Etiqueta (opcional)</span>
          <input
            type="text"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Equipo de diseño"
            maxLength={60}
          />
        </label>
        <label className="field">
          <span>Caducidad</span>
          <select value={expiresChoice} onChange={(event) => setExpiresChoice(event.target.value)}>
            <option value="">Sin caducidad</option>
            <option value="1">1 hora</option>
            <option value="24">24 horas</option>
            <option value="168">7 días</option>
            <option value="720">30 días</option>
            <option value="custom">Personalizada…</option>
          </select>
        </label>
        {expiresChoice === 'custom' && (
          <label className="field">
            <span>Horas</span>
            <input
              type="number"
              min={1}
              max={8760}
              step={1}
              value={customHours}
              onChange={(event) => setCustomHours(event.target.value)}
              aria-label="Horas de caducidad"
            />
          </label>
        )}
        <label className="field">
          <span>Máximo de usos</span>
          <input
            type="number"
            min={1}
            max={INVITE_MAX_USES_LIMIT}
            step={1}
            value={maxUses}
            onChange={(event) => setMaxUses(event.target.value)}
            placeholder="Sin límite"
          />
        </label>
        <button type="submit" className="btn-primary admin-invite-submit" disabled={creating}>
          {creating ? (
            <LoaderCircle size={15} className="spin" aria-hidden="true" />
          ) : (
            <Link2 size={15} aria-hidden="true" />
          )}
          Crear invitación
        </button>
      </form>

      {error && (
        <div className="form-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="admin-list">
        {overview.invites.length === 0 && (
          <p className="admin-empty">Todavía no hay invitaciones en este espacio.</p>
        )}
        {overview.invites.map((invite) => {
          const link = inviteUrl(invite.code)
          return (
            <div
              key={invite.id}
              className={cn('admin-invite-row', invite.status !== 'active' && 'is-inactive')}
            >
              <div className="admin-invite-main">
                <div className="admin-invite-title">
                  <strong>{invite.label || 'Invitación'}</strong>
                  <span className={cn('admin-badge', `is-${invite.status}`)}>
                    {INVITE_STATUS_LABELS[invite.status]}
                  </span>
                </div>
                <div className="admin-invite-link">
                  <code>{invite.code}</code>
                  <span className="admin-invite-url" title={link}>
                    {link}
                  </span>
                </div>
                <span className="admin-member-meta">
                  {invite.uses} {invite.uses === 1 ? 'uso' : 'usos'}
                  {invite.maxUses ? ` de ${invite.maxUses}` : ' · sin límite de usos'} ·{' '}
                  {invite.expiresAt
                    ? `Caduca ${formatFullDate(invite.expiresAt)}`
                    : 'Sin caducidad'}{' '}
                  · Creada por {invite.createdByName} {formatRelativeShort(invite.createdAt)}
                  {invite.revokedAt && invite.revokedByName
                    ? ` · Revocada por ${invite.revokedByName}`
                    : ''}
                </span>
              </div>
              <div className="admin-invite-actions">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => void copyLink(invite)}
                  disabled={invite.status !== 'active'}
                  aria-label={`Copiar enlace de la invitación ${invite.label || invite.code}`}
                >
                  <Copy size={14} aria-hidden="true" />
                  Copiar enlace
                </button>
                {invite.status === 'active' && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm is-danger-text"
                    onClick={() => void revoke(invite)}
                    disabled={busyId !== null}
                    aria-label={`Revocar invitación ${invite.label || invite.code}`}
                  >
                    {busyId === invite.id ? (
                      <LoaderCircle size={14} className="spin" aria-hidden="true" />
                    ) : (
                      <X size={14} aria-hidden="true" />
                    )}
                    Revocar
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ChannelsTab({
  workspaceId,
  overview,
  onToast,
  onDataChanged,
  onEditChannelPermissions,
}: TabProps) {
  const [busyId, setBusyId] = useState<string | null>(null)

  const toggleArchive = async (channelId: string, name: string, archived: boolean) => {
    if (busyId) return
    if (
      !archived &&
      !window.confirm(
        `¿Archivar #${name}? El canal quedará en solo lectura hasta que lo desarchives.`,
      )
    ) {
      return
    }
    setBusyId(channelId)
    try {
      if (archived) await api.unarchiveChannel(channelId)
      else await api.archiveChannel(channelId)
      onToast(archived ? `#${name} se desarchivó.` : `#${name} se archivó.`, 'success')
      await onDataChanged()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h3>Canales y foros</h3>
          <p>
            Los canales archivados siguen visibles en solo lectura y se pueden desarchivar cuando
            quieras.{' '}
            {workspaceId
              ? `Política actual: ${overview.workspace.allowMemberChannelCreation ? 'cualquier miembro crea canales' : 'solo administradores crean canales'}.`
              : ''}
          </p>
        </div>
      </div>
      <div className="admin-list">
        {overview.channels.length === 0 && (
          <p className="admin-empty">Este espacio todavía no tiene canales.</p>
        )}
        {overview.channels.map((channel) => {
          const archived = Boolean(channel.archived)
          const canManage = channel.myPermissions?.manageChannel ?? true
          return (
            <div key={channel.id} className={cn('admin-channel-row', archived && 'is-archived')}>
              <span className="admin-channel-icon" aria-hidden="true">
                {archived ? (
                  <Archive size={17} />
                ) : channel.channelType === 'forum' ? (
                  <MessagesSquare size={17} />
                ) : channel.kind === 'private' ? (
                  <Lock size={16} />
                ) : (
                  <Hash size={17} />
                )}
              </span>
              <div className="admin-channel-body">
                <div className="admin-channel-title">
                  <strong>#{channel.name}</strong>
                  <span
                    className={cn(
                      'admin-badge',
                      channel.kind === 'private' ? 'is-private' : 'is-public',
                    )}
                  >
                    {channel.kind === 'private' ? 'Privado' : 'Público'}
                  </span>
                  {channel.channelType === 'forum' && <span className="admin-tag">Foro</span>}
                  {archived && <span className="admin-badge is-inactive">Archivado</span>}
                </div>
                <span className="admin-member-meta">
                  {channel.description || 'Sin descripción.'} · {channel.memberCount}{' '}
                  {channel.memberCount === 1 ? 'miembro' : 'miembros'} · Creado{' '}
                  {formatRelativeShort(channel.createdAt)}
                </span>
              </div>
              <div className="admin-channel-actions">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => onEditChannelPermissions(channel)}
                  disabled={!canManage}
                  title={
                    canManage
                      ? 'Privacidad, acceso y permisos del canal'
                      : 'No puedes gestionar este canal.'
                  }
                  aria-label={`Permisos de #${channel.name}`}
                >
                  <ShieldCheck size={14} aria-hidden="true" />
                  Permisos
                </button>
                <button
                  type="button"
                  className={cn('btn-sm', archived ? 'btn-secondary' : 'btn-ghost')}
                  onClick={() => void toggleArchive(channel.id, channel.name, archived)}
                  disabled={busyId !== null || !canManage}
                  title={canManage ? undefined : 'No puedes gestionar este canal.'}
                  aria-label={
                    archived ? `Desarchivar #${channel.name}` : `Archivar #${channel.name}`
                  }
                >
                  {busyId === channel.id ? (
                    <LoaderCircle size={14} className="spin" aria-hidden="true" />
                  ) : archived ? (
                    <ArchiveRestore size={14} aria-hidden="true" />
                  ) : (
                    <Archive size={14} aria-hidden="true" />
                  )}
                  {archived ? 'Desarchivar' : 'Archivar'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
      <p className="admin-hint">
        Para crear un canal nuevo, vuelve a la barra lateral y usa el botón + de Canales (visible
        según la política del espacio).
      </p>
    </div>
  )
}

function EmojisTab({ workspaceId, overview, onToast, onDataChanged }: TabProps) {
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview)
    }
  }, [preview])

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0]
    event.target.value = ''
    if (!picked) return
    if (!ALLOWED_IMAGE_TYPES.includes(picked.type)) {
      setError('Usa una imagen PNG, JPG, GIF o WebP.')
      return
    }
    if (picked.size === 0) {
      setError('La imagen está vacía.')
      return
    }
    if (picked.size > CUSTOM_EMOJI_MAX_BYTES) {
      setError(`El emoji supera el límite de ${formatBytes(CUSTOM_EMOJI_MAX_BYTES)}.`)
      return
    }
    setError(null)
    setFile(picked)
    setPreview(URL.createObjectURL(picked))
  }

  const resetForm = () => {
    setName('')
    setFile(null)
    setPreview(null)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (creating) return
    if (overview.emojis.length >= CUSTOM_EMOJI_MAX_PER_WORKSPACE) {
      setError(`El espacio llegó al límite de ${CUSTOM_EMOJI_MAX_PER_WORKSPACE} emojis.`)
      return
    }
    if (!name.trim()) {
      setError('Escribe un nombre para el emoji.')
      return
    }
    if (!file) {
      setError('Elige una imagen para el emoji.')
      return
    }
    setCreating(true)
    setError(null)
    try {
      await api.createEmoji(workspaceId, name.trim(), file)
      onToast(
        `Emoji :${name
          .trim()
          .replace(/^:+|:+$/g, '')
          .toLowerCase()
          .replace(/\s+/g, '_')}: añadido.`,
        'success',
      )
      resetForm()
      await onDataChanged()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setCreating(false)
    }
  }

  const remove = async (emoji: CustomEmoji) => {
    if (busyId) return
    if (
      !window.confirm(
        `¿Eliminar :${emoji.name}:? Se quitará de las reacciones existentes y el archivo se borrará del servidor.`,
      )
    ) {
      return
    }
    setBusyId(emoji.id)
    try {
      await api.deleteEmoji(workspaceId, emoji.id)
      onToast(`Emoji :${emoji.name}: eliminado.`, 'success')
      await onDataChanged()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setBusyId(null)
    }
  }

  const copyToken = async (emoji: CustomEmoji) => {
    try {
      await navigator.clipboard.writeText(`:${emoji.name}:`)
      onToast(`Código :${emoji.name}: copiado.`, 'success')
    } catch {
      onToast('No se pudo copiar. Escribe el código a mano.', 'error')
    }
  }

  const filtered = useMemo(() => {
    const needle = normalizeText(query)
    if (!needle) return overview.emojis
    return overview.emojis.filter((emoji) => normalizeText(emoji.name).includes(needle))
  }, [overview.emojis, query])

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h3>Emojis personalizados</h3>
          <p>
            {overview.emojis.length}/{CUSTOM_EMOJI_MAX_PER_WORKSPACE} emojis · se usan como{' '}
            <code>:nombre:</code> en reacciones y mensajes.
          </p>
        </div>
      </div>

      <form className="admin-emoji-form" onSubmit={submit}>
        <label className="field">
          <span>Nombre</span>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="fiesta"
            maxLength={32}
          />
          <small>2 a 32 letras minúsculas, números, _ + o -. Los espacios pasan a _.</small>
        </label>
        <label className="field admin-emoji-file-field">
          <span>Imagen</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            onChange={onPick}
            aria-label="Elegir imagen para el emoji"
          />
          <small>PNG, JPG, GIF o WebP. Máximo {formatBytes(CUSTOM_EMOJI_MAX_BYTES)}.</small>
        </label>
        <div className="admin-emoji-preview-wrap">
          {preview ? (
            <img src={preview} alt="Vista previa del emoji" className="admin-emoji-preview" />
          ) : (
            <span className="admin-emoji-preview is-empty" aria-hidden="true">
              <Smile size={22} />
            </span>
          )}
          <button
            type="submit"
            className="btn-primary"
            disabled={creating || overview.emojis.length >= CUSTOM_EMOJI_MAX_PER_WORKSPACE}
          >
            {creating ? (
              <LoaderCircle size={15} className="spin" aria-hidden="true" />
            ) : (
              <Upload size={15} aria-hidden="true" />
            )}
            Subir emoji
          </button>
        </div>
      </form>

      {error && (
        <div className="form-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="admin-emoji-search">
        <Search size={15} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar emojis por nombre"
          aria-label="Buscar emojis personalizados"
        />
      </div>

      {filtered.length === 0 ? (
        <p className="admin-empty">
          {overview.emojis.length === 0
            ? 'Todavía no hay emojis personalizados en este espacio.'
            : 'No hay emojis que coincidan con esa búsqueda.'}
        </p>
      ) : (
        <div className="admin-emoji-grid">
          {filtered.map((emoji) => (
            <div key={emoji.id} className="admin-emoji-card">
              <img src={emoji.url} alt={`:${emoji.name}:`} loading="lazy" />
              <div className="admin-emoji-info">
                <code>:{emoji.name}:</code>
                <span>{formatRelativeShort(emoji.createdAt)}</span>
              </div>
              <div className="admin-emoji-actions">
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => void copyToken(emoji)}
                  aria-label={`Copiar código :${emoji.name}:`}
                  title="Copiar código"
                >
                  <Copy size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm is-danger-text"
                  onClick={() => void remove(emoji)}
                  disabled={busyId !== null}
                  aria-label={`Eliminar emoji :${emoji.name}:`}
                  title="Eliminar emoji"
                >
                  {busyId === emoji.id ? (
                    <LoaderCircle size={13} className="spin" aria-hidden="true" />
                  ) : (
                    <Trash2 size={13} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="admin-hint">
        Límite por archivo: {formatBytes(CUSTOM_EMOJI_MAX_BYTES)}. Se valida el contenido real de la
        imagen (no se aceptan SVG ni otros formatos). Al borrar un emoji también se eliminan sus
        reacciones y su archivo del servidor.
      </p>
    </div>
  )
}

function AuditTab({ overview, onToast, onDataChanged }: TabProps) {
  const [refreshing, setRefreshing] = useState(false)

  const refresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await onDataChanged()
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h3>Auditoría del espacio</h3>
          <p>
            Últimas {overview.audit.length} acciones administrativas, de más reciente a más antigua.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => void refresh()}
          disabled={refreshing}
        >
          <RefreshCw size={14} className={cn(refreshing && 'spin')} aria-hidden="true" />
          Recargar
        </button>
      </div>
      {overview.audit.length === 0 ? (
        <p className="admin-empty">Todavía no hay acciones registradas en la auditoría.</p>
      ) : (
        <ol className="admin-audit-list">
          {overview.audit.map((entry) => (
            <li key={entry.id} className="admin-audit-row">
              <span className="admin-audit-dot" aria-hidden="true">
                <Check size={12} />
              </span>
              <div className="admin-audit-body">
                <div className="admin-audit-title">
                  <strong>{entry.summary}</strong>
                  <span className="admin-badge is-neutral">
                    {AUDIT_TYPE_LABELS[entry.type] ?? entry.type}
                  </span>
                </div>
                <span className="admin-member-meta">
                  {entry.actorName} · {formatFullDate(entry.createdAt)}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
      <p className="admin-hint">
        La auditoría es de solo lectura. Los cambios de ajustes, invitaciones, miembros, canales y
        emojis se registran automáticamente.
      </p>
    </div>
  )
}

const BACKUP_KIND_LABELS: Record<string, string> = {
  manual: 'Manual',
  automatic: 'Automática',
}

function BackupsTab({ workspaceId, overview, me, onToast, onDataChanged }: TabProps) {
  const [status, setStatus] = useState<BackupStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        setStatus(await api.backupStatus(workspaceId))
      } catch (caught) {
        const message = errorMessage(caught)
        setError(message)
        if (silent) onToast(message, 'error')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [workspaceId, onToast],
  )

  useEffect(() => {
    void load()
  }, [load])

  const refresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await load(true)
    } finally {
      setRefreshing(false)
    }
  }

  const createBackup = async () => {
    if (creating) return
    setCreating(true)
    setError(null)
    try {
      await api.createBackup(workspaceId)
      onToast('Copia de seguridad creada.', 'success')
      await onDataChanged()
      await load(true)
    } catch (caught) {
      const message = errorMessage(caught)
      setError(message)
      onToast(message, 'error')
      await load(true)
    } finally {
      setCreating(false)
    }
  }

  const isOwner = overview.members.some((member) => member.id === me.id && member.role === 'owner')

  return (
    <div className="admin-section backup-section">
      <div className="admin-section-head">
        <div>
          <h3>Copias de seguridad y exportación</h3>
          <p>Copias completas de esta instalación y descarga portable del contenido del espacio.</p>
        </div>
        <button
          type="button"
          className="btn-secondary btn-sm"
          onClick={() => void refresh()}
          disabled={refreshing || loading || creating}
        >
          <RefreshCw size={14} className={cn(refreshing && 'spin')} aria-hidden="true" />
          Actualizar estado
        </button>
      </div>

      {loading && !status ? (
        <div className="admin-loading" role="status">
          <LoaderCircle size={20} className="spin" aria-hidden="true" />
          Consultando las copias…
        </div>
      ) : error && !status ? (
        <div className="form-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => void load()}>
            Reintentar
          </button>
        </div>
      ) : status ? (
        <>
          {error && (
            <div className="form-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="backup-grid">
            <article className="backup-card">
              <div className="backup-card-head">
                <span className="backup-card-icon" aria-hidden="true">
                  <DatabaseBackup size={18} />
                </span>
                <div>
                  <h4>Última copia</h4>
                  <p>Base de datos y archivos subidos de toda la instalación.</p>
                </div>
              </div>
              {status.last ? (
                <div className="backup-last">
                  <div className="backup-last-line">
                    <span
                      className={cn(
                        'admin-badge',
                        status.last.status === 'success' ? 'is-online' : 'is-danger',
                      )}
                    >
                      {status.last.status === 'success' ? 'Correcta' : 'Con error'}
                    </span>
                    <strong>{formatFullDate(status.last.createdAt)}</strong>
                  </div>
                  <p className="admin-member-meta">
                    {formatBytes(status.last.sizeBytes)} ·{' '}
                    {BACKUP_KIND_LABELS[status.last.kind] ?? status.last.kind} ·{' '}
                    {status.last.triggeredByName} · {formatRelativeShort(status.last.createdAt)}
                  </p>
                  {status.last.error && <p className="backup-error">{status.last.error}</p>}
                </div>
              ) : (
                <p className="admin-empty">
                  Todavía no se ha creado ninguna copia. Lanza una ahora o espera a la siguiente
                  copia automática.
                </p>
              )}
              <button
                type="button"
                className="btn-primary backup-create-btn"
                onClick={() => void createBackup()}
                disabled={creating}
              >
                {creating ? (
                  <LoaderCircle size={15} className="spin" aria-hidden="true" />
                ) : (
                  <ArchiveRestore size={15} aria-hidden="true" />
                )}
                {creating ? 'Creando copia…' : 'Crear copia ahora'}
              </button>
              <p className="admin-hint">
                La copia se hace en caliente, sin detener el servidor. Queda registrada en la
                auditoría del espacio.
              </p>
            </article>

            <article className="backup-card">
              <div className="backup-card-head">
                <span className="backup-card-icon" aria-hidden="true">
                  <History size={18} />
                </span>
                <div>
                  <h4>Programación y retención</h4>
                  <p>Cada cuánto se copia y cuántas copias se conservan.</p>
                </div>
              </div>
              <dl className="backup-facts">
                <div>
                  <dt>Copias automáticas</dt>
                  <dd>
                    {status.config.automatic
                      ? `Cada ${status.config.intervalHours} h`
                      : 'Desactivadas'}
                  </dd>
                </div>
                <div>
                  <dt>Retención</dt>
                  <dd>
                    {status.config.keep} {status.config.keep === 1 ? 'copia' : 'copias'}
                  </dd>
                </div>
                <div className="is-wide">
                  <dt>Carpeta</dt>
                  <dd>
                    <code>{status.config.directory}</code>
                  </dd>
                </div>
              </dl>
              <p className="admin-hint">
                Configurable con NEXO_BACKUP_DIR, NEXO_BACKUP_INTERVAL_HOURS y NEXO_BACKUP_KEEP. Los
                archivos de copia se pueden restaurar con <code>pnpm backup:restore</code>.
              </p>
            </article>
          </div>

          {status.runs.length > 0 && (
            <div className="backup-history">
              <h4>Historial reciente</h4>
              <ul>
                {status.runs.slice(0, 6).map((run) => (
                  <li key={run.id}>
                    <span
                      className={cn(
                        'admin-badge',
                        run.status === 'success' ? 'is-online' : 'is-danger',
                      )}
                    >
                      {run.status === 'success' ? 'Correcta' : 'Con error'}
                    </span>
                    <span className="backup-history-main">
                      {formatFullDate(run.createdAt)} · {BACKUP_KIND_LABELS[run.kind] ?? run.kind} ·{' '}
                      {run.triggeredByName}
                    </span>
                    <span className="admin-member-meta">{formatBytes(run.sizeBytes)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="backup-export">
            <div>
              <h4>Exportar el espacio</h4>
              <p>
                Descarga un ZIP con canales, mensajes, hilos, foros, notas, listas, miembros,
                reacciones y archivos. No incluye contraseñas, tokens, sesiones ni invitaciones.
              </p>
            </div>
            {isOwner ? (
              <a
                className="btn-secondary"
                href={`/api/workspaces/${encodeURIComponent(workspaceId)}/export`}
                download
              >
                <Download size={15} aria-hidden="true" />
                Exportar espacio (ZIP)
              </a>
            ) : (
              <span className="admin-badge is-neutral">Solo el propietario</span>
            )}
          </div>

          <p className="admin-hint">
            La exportación se genera al vuelo sin cargar todo el espacio en memoria. Para restaurar
            una copia completa de la instalación, detén el servidor y usa{' '}
            <code>pnpm backup:restore</code>. Guía completa en docs/BACKUP.md.
          </p>
        </>
      ) : null}
    </div>
  )
}

interface WorkspaceAdminPanelProps {
  workspaceId: string
  me: User
  initialTab?: AdminTab
  onClose: () => void
  onToast: (message: string, tone?: 'success' | 'error' | 'info') => void
  onChanged: () => void | Promise<void>
}

export default function WorkspaceAdminPanel({
  workspaceId,
  me,
  initialTab = 'general',
  onClose,
  onToast,
  onChanged,
}: WorkspaceAdminPanelProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab)
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editingChannelId, setEditingChannelId] = useState<string | null>(null)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const visibleTabs = useMemo(
    () => (overview ? TABS.filter((tab) => canSeeAdminTab(tab.id, overview, me.id)) : TABS),
    [overview, me.id],
  )

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (!overview || loading) return
    const firstTab = visibleTabs[0]
    if (firstTab && !visibleTabs.some((tab) => tab.id === activeTab)) {
      setActiveTab(firstTab.id)
    }
  }, [overview, loading, visibleTabs, activeTab])

  useEffect(() => {
    const index = visibleTabs.findIndex((tab) => tab.id === activeTab)
    if (index >= 0) tabRefs.current[index]?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [activeTab, visibleTabs])

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        const data = await api.adminOverview(workspaceId)
        setOverview(data)
      } catch (caught) {
        const message = errorMessage(caught)
        setError(message)
        if (silent) onToast(message, 'error')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [workspaceId, onToast],
  )

  useEffect(() => {
    void load()
  }, [load])

  const onDataChanged = useCallback(async () => {
    try {
      const data = await api.adminOverview(workspaceId)
      setOverview(data)
    } catch (caught) {
      onToast(errorMessage(caught), 'error')
    }
    await onChanged()
  }, [workspaceId, onChanged, onToast])

  const refreshAll = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await load(true)
      await onChanged()
    } finally {
      setRefreshing(false)
    }
  }

  const selectTab = (index: number, focus = false) => {
    if (visibleTabs.length === 0) return
    const nextIndex = (index + visibleTabs.length) % visibleTabs.length
    const tab = visibleTabs[nextIndex]
    if (!tab) return
    setActiveTab(tab.id)
    if (focus) tabRefs.current[nextIndex]?.focus()
  }

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      selectTab(index + 1, true)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      selectTab(index - 1, true)
    } else if (event.key === 'Home') {
      event.preventDefault()
      selectTab(0, true)
    } else if (event.key === 'End') {
      event.preventDefault()
      selectTab(visibleTabs.length - 1, true)
    }
  }

  const tabProps: TabProps | null = overview
    ? {
        workspaceId,
        overview,
        me,
        onToast,
        onDataChanged,
        onEditChannelPermissions: (channel) => setEditingChannelId(channel.id),
      }
    : null
  const editingChannel = editingChannelId
    ? (overview?.channels.find((channel) => channel.id === editingChannelId) ?? null)
    : null

  return (
    <Modal
      title="Administrar espacio"
      subtitle={
        overview
          ? `${overview.workspace.name} · ajustes, personas, roles y permisos, invitaciones, canales, emojis, copias, importación y auditoría`
          : 'Cargando la administración del espacio…'
      }
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => void refreshAll()}
            disabled={refreshing || loading}
          >
            <RefreshCw size={15} className={cn(refreshing && 'spin')} aria-hidden="true" />
            Actualizar
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            Listo
          </button>
        </>
      }
    >
      <div className="admin-panel">
        <div className="admin-tabs" role="tablist" aria-label="Secciones de administración">
          {visibleTabs.map((tab, index) => {
            const Icon = tab.icon
            const selected = activeTab === tab.id
            return (
              <button
                key={tab.id}
                ref={(element) => {
                  tabRefs.current[index] = element
                }}
                type="button"
                role="tab"
                id={`admin-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`admin-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                className={cn('admin-tab', selected && 'is-active')}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                <Icon size={15} aria-hidden="true" />
                {tab.label}
              </button>
            )
          })}
        </div>

        {loading && !overview ? (
          <div className="admin-loading" role="status">
            <LoaderCircle size={20} className="spin" aria-hidden="true" />
            Cargando administración…
          </div>
        ) : error && !overview ? (
          <div className="form-error" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
            <button type="button" className="btn-ghost btn-sm" onClick={() => void load()}>
              Reintentar
            </button>
          </div>
        ) : tabProps && visibleTabs.length > 0 ? (
          <div
            className="admin-tab-panel"
            role="tabpanel"
            id={`admin-panel-${activeTab}`}
            aria-labelledby={`admin-tab-${activeTab}`}
          >
            {activeTab === 'general' && <GeneralTab {...tabProps} />}
            {activeTab === 'members' && <MembersTab {...tabProps} />}
            {activeTab === 'roles' && <RolesPermissionsTab {...tabProps} />}
            {activeTab === 'invites' && <InvitesTab {...tabProps} />}
            {activeTab === 'channels' && <ChannelsTab {...tabProps} />}
            {activeTab === 'emojis' && <EmojisTab {...tabProps} />}
            {activeTab === 'backups' && <BackupsTab {...tabProps} />}
            {activeTab === 'import' && (
              <Suspense
                fallback={
                  <div className="admin-loading" role="status">
                    <LoaderCircle size={20} className="spin" aria-hidden="true" />
                    Cargando importador…
                  </div>
                }
              >
                <SourceImportPanel
                  scope="workspace"
                  workspaceId={workspaceId}
                  onCompleted={async () => {
                    await tabProps.onDataChanged()
                    tabProps.onToast('Importación completada.', 'success')
                  }}
                />
              </Suspense>
            )}
            {activeTab === 'audit' && <AuditTab {...tabProps} />}
          </div>
        ) : tabProps ? (
          <p className="admin-empty">
            No tienes secciones de administración disponibles con tus permisos actuales.
          </p>
        ) : null}
      </div>
      {editingChannel && overview && tabProps && (
        <ChannelPermissionsModal
          workspaceId={workspaceId}
          channel={editingChannel}
          roles={overview.roles}
          members={overview.members}
          currentUserId={me.id}
          onClose={() => setEditingChannelId(null)}
          onToast={onToast}
          onSaved={async () => {
            await onDataChanged()
          }}
        />
      )}
    </Modal>
  )
}
