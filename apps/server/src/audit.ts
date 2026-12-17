import { randomUUID } from 'node:crypto'
import type { WorkspaceAuditEntry } from '@nexo/shared'
import { all, type Db, run } from './db.js'

export interface WorkspaceAuditInput {
  workspaceId: string
  actorId: string | null
  actorName: string
  type: string
  summary: string
  data?: Record<string, unknown>
}

export function logWorkspaceAudit(
  db: Db,
  input: WorkspaceAuditInput,
  now = new Date().toISOString(),
): void {
  run(
    db,
    `INSERT INTO workspace_audit (id, workspace_id, actor_id, actor_name, type, summary, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    randomUUID(),
    input.workspaceId,
    input.actorId,
    input.actorName,
    input.type,
    input.summary,
    input.data ? JSON.stringify(input.data) : null,
    now,
  )
}

interface AuditRow {
  id: string
  workspace_id: string
  actor_id: string | null
  actor_name: string
  type: string
  summary: string
  data: string | null
  created_at: string
}

export function listWorkspaceAudit(
  db: Db,
  workspaceId: string,
  limit = 100,
): WorkspaceAuditEntry[] {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200)
  const rows = all<AuditRow>(
    db,
    `SELECT * FROM workspace_audit
     WHERE workspace_id = ?
     ORDER BY created_at DESC, rowid DESC
     LIMIT ?`,
    workspaceId,
    safeLimit,
  )
  return rows.map((row) => {
    let data: Record<string, unknown> | null = null
    if (row.data) {
      try {
        const parsed = JSON.parse(row.data) as unknown
        data =
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null
      } catch {
        data = null
      }
    }
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      actorId: row.actor_id,
      actorName: row.actor_name,
      type: row.type,
      summary: row.summary,
      data,
      createdAt: row.created_at,
    }
  })
}
