import { randomBytes, randomUUID } from 'node:crypto'
import type { InviteInfo, InviteStatus, WorkspaceInvite } from '@nexo/shared'
import { all, type Db, get, run } from './db.js'
import {
  seedDefaultWorkspaceRoles,
  syncBuiltinRoleAssignment,
  syncWorkspacePrivateChannels,
} from './permissions.js'
import {
  type ChannelRow,
  dmGroupColor,
  getChannelById,
  type UserRow,
  type WorkspaceRow,
} from './store.js'

export interface InviteRow {
  id: string
  workspace_id: string
  code: string
  label: string
  created_by: string | null
  expires_at: string | null
  max_uses: number | null
  uses: number
  revoked_at: string | null
  revoked_by: string | null
  created_at: string
  last_used_at: string | null
}

export function generateInviteCode(): string {
  return randomBytes(5).toString('hex').toUpperCase()
}

export function slugifyWorkspace(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return `${base || 'espacio'}-${randomBytes(2).toString('hex')}`
}

export function normalizeChannelName(rawName: string): string {
  return rawName
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/^#+/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

/** Inserta un espacio, su canal #general (opcional), su invitación general y al propietario. El llamador debe abrir la transacción. */
export function createWorkspaceRecords(
  db: Db,
  owner: Pick<UserRow, 'id' | 'name'>,
  name: string,
  description = '',
  options: { createDefaultGeneral?: boolean } = {},
): WorkspaceRow {
  const now = new Date().toISOString()
  const workspaceId = randomUUID()
  const inviteCode = generateInviteCode()
  const slug = slugifyWorkspace(name)
  run(
    db,
    `INSERT INTO workspaces
       (id, name, slug, description, invite_code, created_by, created_at, color, allow_member_channel_creation, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '#2f8f7a', 1, ?)`,
    workspaceId,
    name,
    slug,
    description,
    inviteCode,
    owner.id,
    now,
    now,
  )
  run(
    db,
    `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
     VALUES (?, ?, 'owner', ?)`,
    workspaceId,
    owner.id,
    now,
  )
  seedDefaultWorkspaceRoles(db, workspaceId, now)
  syncBuiltinRoleAssignment(db, workspaceId, owner.id, 'owner')
  run(
    db,
    `INSERT INTO workspace_invites
       (id, workspace_id, code, label, created_by, expires_at, max_uses, uses, revoked_at, revoked_by, created_at, last_used_at)
     VALUES (?, ?, ?, 'Enlace general', ?, NULL, NULL, 0, NULL, NULL, ?, NULL)`,
    randomUUID(),
    workspaceId,
    inviteCode,
    owner.id,
    now,
  )
  if (options.createDefaultGeneral !== false) {
    const generalId = randomUUID()
    run(
      db,
      `INSERT INTO channels (id, workspace_id, name, description, kind, created_by, created_at)
       VALUES (?, ?, 'general', ?, 'public', ?, ?)`,
      generalId,
      workspaceId,
      'El punto de encuentro de todo el equipo.',
      owner.id,
      now,
    )
    run(
      db,
      `INSERT INTO channel_members (channel_id, user_id, role, joined_at)
       VALUES (?, ?, 'owner', ?)`,
      generalId,
      owner.id,
      now,
    )
  }
  return {
    id: workspaceId,
    name,
    slug,
    description,
    invite_code: inviteCode,
    created_by: owner.id,
    created_at: now,
    color: '#2f8f7a',
    allow_member_channel_creation: 1,
    icon_key: null,
    icon_mime: null,
    icon_updated_at: null,
    updated_at: now,
  }
}

/** Añade a una persona al espacio y al canal #general si existe. El llamador abre la transacción. */
export function joinWorkspaceRecords(db: Db, workspaceId: string, userId: string): void {
  const now = new Date().toISOString()
  const joined = run(
    db,
    `INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, joined_at)
     VALUES (?, ?, 'member', ?)`,
    workspaceId,
    userId,
    now,
  )
  if (joined.changes > 0) {
    seedDefaultWorkspaceRoles(db, workspaceId)
    syncBuiltinRoleAssignment(db, workspaceId, userId, 'member')
    syncWorkspacePrivateChannels(db, workspaceId)
  }
  const general = db
    .prepare(
      `SELECT id FROM channels WHERE workspace_id = ? AND kind = 'public' AND lower(name) = 'general'`,
    )
    .get(workspaceId) as { id: string } | undefined
  if (general) {
    run(
      db,
      `INSERT OR IGNORE INTO channel_members (channel_id, user_id, role, joined_at)
       VALUES (?, ?, 'member', ?)`,
      general.id,
      userId,
      now,
    )
  }
}

export function createDirectChannelRecords(
  db: Db,
  workspaceId: string,
  creatorId: string,
  otherUserId: string,
): ChannelRow {
  const dmKey = [creatorId, otherUserId].sort().join(':')
  const now = new Date().toISOString()
  const id = randomUUID()
  run(
    db,
    `INSERT INTO channels (id, workspace_id, name, description, kind, dm_key, created_by, created_at)
     VALUES (?, ?, '', '', 'dm', ?, ?, ?)`,
    id,
    workspaceId,
    dmKey,
    creatorId,
    now,
  )
  run(
    db,
    `INSERT INTO channel_members (channel_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
    id,
    creatorId,
    now,
  )
  run(
    db,
    `INSERT INTO channel_members (channel_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
    id,
    otherUserId,
    now,
  )
  const created = getChannelById(db, id)
  if (!created) throw new Error('No se pudo crear el mensaje directo.')
  return created
}

export function createGroupDmRecords(
  db: Db,
  workspaceId: string,
  creatorId: string,
  otherUserIds: string[],
  options: { name?: string; color?: string } = {},
): ChannelRow {
  const now = new Date().toISOString()
  const id = randomUUID()
  const color = options.color?.trim().toLowerCase() || dmGroupColor(id)
  run(
    db,
    `INSERT INTO channels
       (id, workspace_id, name, description, kind, dm_key, dm_group, dm_name, dm_color, created_by, created_at)
     VALUES (?, ?, '', '', 'dm', NULL, 1, ?, ?, ?, ?)`,
    id,
    workspaceId,
    (options.name ?? '').trim().slice(0, 60),
    color,
    creatorId,
    now,
  )
  run(
    db,
    `INSERT INTO channel_members (channel_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`,
    id,
    creatorId,
    now,
  )
  for (const userId of otherUserIds) {
    run(
      db,
      `INSERT INTO channel_members (channel_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
      id,
      userId,
      now,
    )
  }
  const created = getChannelById(db, id)
  if (!created) throw new Error('No se pudo crear el grupo.')
  return created
}

export function inviteStatus(row: InviteRow, now: Date = new Date()): InviteStatus {
  if (row.revoked_at) return 'revoked'
  if (row.expires_at && row.expires_at <= now.toISOString()) return 'expired'
  if (row.max_uses !== null && row.uses >= row.max_uses) return 'used_up'
  return 'active'
}

/** Devuelve el espacio y la invitación solo si el código existe y sigue siendo válido. */
export function resolveInvite(
  db: Db,
  code: string,
  now: Date = new Date(),
): { workspace: WorkspaceRow; invite: InviteRow } | undefined {
  const normalized = code.trim().toUpperCase()
  if (!normalized) return undefined
  const invite = get<InviteRow>(db, 'SELECT * FROM workspace_invites WHERE code = ?', normalized)
  if (!invite || inviteStatus(invite, now) !== 'active') return undefined
  const workspace = get<WorkspaceRow>(
    db,
    'SELECT * FROM workspaces WHERE id = ?',
    invite.workspace_id,
  )
  if (!workspace) return undefined
  return { workspace, invite }
}

/** Consume un uso de la invitación de forma atómica. Debe llamarse dentro de una transacción. */
export function consumeInvite(db: Db, inviteId: string, now: Date = new Date()): boolean {
  const nowIso = now.toISOString()
  const result = run(
    db,
    `UPDATE workspace_invites
     SET uses = uses + 1, last_used_at = ?
     WHERE id = ?
       AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at > ?)
       AND (max_uses IS NULL OR uses < max_uses)`,
    nowIso,
    inviteId,
    nowIso,
  )
  return result.changes > 0
}

interface InviteListRow extends InviteRow {
  created_by_name: string | null
  revoked_by_name: string | null
}

function serializeInvite(row: InviteListRow, now: Date): WorkspaceInvite {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    code: row.code,
    label: row.label,
    createdBy: row.created_by,
    createdByName: row.created_by_name ?? 'Alguien',
    expiresAt: row.expires_at,
    maxUses: row.max_uses,
    uses: row.uses,
    revokedAt: row.revoked_at,
    revokedByName: row.revoked_by_name,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    status: inviteStatus(row, now),
  }
}

const INVITE_SELECT = `SELECT wi.*, cu.name AS created_by_name, ru.name AS revoked_by_name
  FROM workspace_invites wi
  LEFT JOIN users cu ON cu.id = wi.created_by
  LEFT JOIN users ru ON ru.id = wi.revoked_by`

export function getWorkspaceInviteRow(
  db: Db,
  workspaceId: string,
  inviteId: string,
): InviteRow | undefined {
  return get<InviteRow>(
    db,
    'SELECT * FROM workspace_invites WHERE id = ? AND workspace_id = ?',
    inviteId,
    workspaceId,
  )
}

export function listWorkspaceInvites(
  db: Db,
  workspaceId: string,
  now: Date = new Date(),
): WorkspaceInvite[] {
  const rows = all<InviteListRow>(
    db,
    `${INVITE_SELECT}
     WHERE wi.workspace_id = ?
     ORDER BY wi.created_at DESC, wi.rowid DESC`,
    workspaceId,
  )
  return rows.map((row) => serializeInvite(row, now))
}

export function serializeWorkspaceInvite(
  db: Db,
  workspaceId: string,
  inviteId: string,
  now: Date = new Date(),
): WorkspaceInvite | undefined {
  const row = get<InviteListRow>(
    db,
    `${INVITE_SELECT}
     WHERE wi.id = ? AND wi.workspace_id = ?`,
    inviteId,
    workspaceId,
  )
  return row ? serializeInvite(row, now) : undefined
}

export function createWorkspaceInvite(
  db: Db,
  input: {
    workspaceId: string
    createdBy: string
    label?: string
    expiresInHours?: number | null
    maxUses?: number | null
  },
  now: Date = new Date(),
): WorkspaceInvite {
  const createdAt = now.toISOString()
  const expiresAt =
    input.expiresInHours && input.expiresInHours > 0
      ? new Date(now.getTime() + input.expiresInHours * 60 * 60 * 1000).toISOString()
      : null
  const maxUses = input.maxUses ?? null
  const label = (input.label ?? '').trim().slice(0, 60)
  let code = generateInviteCode()
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const duplicate = get<{ present: number }>(
      db,
      'SELECT 1 AS present FROM workspace_invites WHERE code = ?',
      code,
    )
    if (!duplicate) break
    code = generateInviteCode()
  }
  const id = randomUUID()
  run(
    db,
    `INSERT INTO workspace_invites
       (id, workspace_id, code, label, created_by, expires_at, max_uses, uses, revoked_at, revoked_by, created_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, NULL)`,
    id,
    input.workspaceId,
    code,
    label,
    input.createdBy,
    expiresAt,
    maxUses,
    createdAt,
  )
  const invite = serializeWorkspaceInvite(db, input.workspaceId, id, now)
  if (!invite) throw new Error('No se pudo crear la invitación.')
  return invite
}

export function revokeWorkspaceInvite(
  db: Db,
  workspaceId: string,
  inviteId: string,
  actorId: string,
  now: Date = new Date(),
): WorkspaceInvite | undefined {
  const row = getWorkspaceInviteRow(db, workspaceId, inviteId)
  if (!row) return undefined
  if (!row.revoked_at) {
    run(
      db,
      'UPDATE workspace_invites SET revoked_at = ?, revoked_by = ? WHERE id = ?',
      now.toISOString(),
      actorId,
      inviteId,
    )
  }
  return serializeWorkspaceInvite(db, workspaceId, inviteId, now)
}

export function inviteInfoOf(
  workspace: WorkspaceRow,
  invite: InviteRow,
): Omit<InviteInfo, 'inviteUrl'> {
  return {
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    description: workspace.description,
    memberCount: 0,
    inviteCode: invite.code,
    expiresAt: invite.expires_at,
    maxUses: invite.max_uses,
    uses: invite.uses,
    label: invite.label,
  }
}
