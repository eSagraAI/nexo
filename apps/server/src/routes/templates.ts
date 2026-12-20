import type { TemplateKind, TemplatesResponse } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { logWorkspaceAudit } from '../audit.js'
import { get } from '../db.js'
import { type AppDeps, param, parseBody, requireUser } from '../http.js'
import { requireWorkspaceMember } from '../store.js'
import {
  createCustomTemplate,
  createTemplateSchema,
  deleteCustomTemplate,
  listCustomTemplates,
  updateCustomTemplate,
  updateTemplateSchema,
} from '../templates.js'

function queryKind(query: unknown): TemplateKind | undefined {
  const raw = (query as Record<string, unknown> | undefined)?.kind
  return raw === 'workspace' || raw === 'channel' ? raw : undefined
}

export function registerTemplateRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, now } = deps

  app.get('/api/workspaces/:id/templates', async (request) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    const membership = requireWorkspaceMember(db, workspaceId, user.id)
    const response: TemplatesResponse = {
      templates: listCustomTemplates(db, workspaceId, user.id, queryKind(request.query)),
      canManageWorkspace: membership.role === 'owner' || membership.role === 'admin',
    }
    return response
  })

  app.post('/api/workspaces/:id/templates', async (request, reply) => {
    const user = requireUser(request, db)
    const workspaceId = param(request, 'id')
    requireWorkspaceMember(db, workspaceId, user.id)
    const input = parseBody(createTemplateSchema, request.body)
    const timestamp = now().toISOString()
    const template = createCustomTemplate(db, workspaceId, user.id, input, timestamp)
    if (template.scope === 'workspace') {
      logWorkspaceAudit(
        db,
        {
          workspaceId,
          actorId: user.id,
          actorName: user.name,
          type: 'template.created',
          summary: `Creó la plantilla ${template.kind === 'workspace' ? 'de espacio' : 'de canal'} «${template.name}».`,
          data: { templateId: template.id, kind: template.kind },
        },
        timestamp,
      )
    }
    reply.code(201)
    return { template }
  })

  app.patch('/api/templates/:id', async (request) => {
    const user = requireUser(request, db)
    const templateId = param(request, 'id')
    const input = parseBody(updateTemplateSchema, request.body)
    const timestamp = now().toISOString()
    const template = updateCustomTemplate(db, templateId, user.id, input, timestamp)
    if (template.scope === 'workspace') {
      const row = get<{ workspace_id: string | null }>(
        db,
        'SELECT workspace_id FROM creation_templates WHERE id = ?',
        templateId,
      )
      if (row?.workspace_id) {
        logWorkspaceAudit(
          db,
          {
            workspaceId: row.workspace_id,
            actorId: user.id,
            actorName: user.name,
            type: 'template.updated',
            summary: `Actualizó la plantilla ${template.kind === 'workspace' ? 'de espacio' : 'de canal'} «${template.name}».`,
            data: { templateId: template.id, kind: template.kind },
          },
          timestamp,
        )
      }
    }
    return { template }
  })

  app.delete('/api/templates/:id', async (request) => {
    const user = requireUser(request, db)
    const templateId = param(request, 'id')
    const row = deleteCustomTemplate(db, templateId, user.id)
    if (row.scope === 'workspace' && row.workspace_id) {
      logWorkspaceAudit(
        db,
        {
          workspaceId: row.workspace_id,
          actorId: user.id,
          actorName: user.name,
          type: 'template.deleted',
          summary: `Borró la plantilla ${row.kind === 'workspace' ? 'de espacio' : 'de canal'} «${row.name}».`,
          data: { templateId: row.id, kind: row.kind },
        },
        now().toISOString(),
      )
    }
    return { ok: true }
  })
}
