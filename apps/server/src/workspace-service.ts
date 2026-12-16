import { randomBytes, randomUUID } from 'node:crypto'
import { type Db, run } from './db.js'
import { type ChannelRow, getChannelById, type UserRow, type WorkspaceRow } from './store.js'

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

/** Inserta un espacio, su canal #general y al propietario. El llamador debe abrir la transacción. */
export function createWorkspaceRecords(
  db: Db,
  owner: Pick<UserRow, 'id' | 'name'>,
  name: string,
  description = '',
): WorkspaceRow {
  const now = new Date().toISOString()
  const workspaceId = randomUUID()
  const inviteCode = generateInviteCode()
  const slug = slugifyWorkspace(name)
  run(
    db,
    `INSERT INTO workspaces (id, name, slug, description, invite_code, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    workspaceId,
    name,
    slug,
    description,
    inviteCode,
    owner.id,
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
  const workspace = {
    id: workspaceId,
    name,
    slug,
    description,
    invite_code: inviteCode,
    created_by: owner.id,
    created_at: now,
  }
  return workspace
}

/** Añade a una persona al espacio y al canal #general si existe. El llamador abre la transacción. */
export function joinWorkspaceRecords(db: Db, workspaceId: string, userId: string): void {
  const now = new Date().toISOString()
  run(
    db,
    `INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, joined_at)
     VALUES (?, ?, 'member', ?)`,
    workspaceId,
    userId,
    now,
  )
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
