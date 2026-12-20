import fs from 'node:fs'
import path from 'node:path'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import websocket from '@fastify/websocket'
import { FILE_MAX_BYTES, NEXO_VERSION } from '@nexo/shared'
import Fastify, { type FastifyInstance } from 'fastify'
import { AgentManager, type AgentManagerOptions, registerAcpRoute } from './agents/manager.js'
import { AutomationEngine, startAutomationScheduler } from './automations.js'
import { BackupManager, startBackupScheduler } from './backups.js'
import { CallManager } from './calls.js'
import { type AppConfig, loadConfig } from './config.js'
import { openDatabase } from './db.js'
import { HttpError } from './errors.js'
import { NoteCollab } from './notes-collab.js'
import { NotificationEngine } from './notifications.js'
import { RealtimeHub, registerRealtimeRoute } from './realtime.js'
import {
  attachRemoteContext,
  getRemoteContext,
  isAllowedOrigin,
  resolveClientIp,
  resolveRemoteContext,
} from './remote.js'
import { registerAdminRoutes } from './routes/admin.js'
import { registerAgentRoutes } from './routes/agents.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerAutomationRoutes } from './routes/automations.js'
import { registerBackupRoutes } from './routes/backup.js'
import { registerCallRoutes } from './routes/calls.js'
import { registerChannelRoutes } from './routes/channels.js'
import { registerDraftRoutes } from './routes/drafts.js'
import { registerFileRoutes } from './routes/files.js'
import { registerForumRoutes } from './routes/forum.js'
import { registerListRoutes } from './routes/lists.js'
import { registerMessageRoutes } from './routes/messages.js'
import { registerNoteRoutes } from './routes/notes.js'
import { registerNotificationRoutes } from './routes/notifications.js'
import { registerScheduledRoutes } from './routes/scheduled.js'
import { registerSearchRoutes } from './routes/search.js'
import { registerSourceImportRoutes } from './routes/source-import.js'
import { registerTemplateRoutes } from './routes/templates.js'
import { registerWorkspaceRoutes } from './routes/workspaces.js'
import { startScheduler } from './scheduled.js'

export interface BuildAppOptions {
  config?: Partial<AppConfig>
  logger?: boolean
  agents?: AgentManagerOptions
  schedulerIntervalMs?: number
  automationIntervalMs?: number
  backupCheckIntervalMs?: number
  backupIntervalMs?: number
  automationNow?: () => Date
  notificationNow?: () => Date
  now?: () => Date
  rateLimit?: { max?: number; timeWindow?: number | string }
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = loadConfig(options.config)
  fs.mkdirSync(config.uploadsDir, { recursive: true })
  if (config.dbPath !== ':memory:') fs.mkdirSync(path.dirname(config.dbPath), { recursive: true })
  const db = openDatabase(config.dbPath)

  const app = Fastify({
    logger: options.logger ?? (config.logger ? { level: config.logLevel } : false),
    bodyLimit: 1024 * 1024,
  })

  // Resuelve IP real, esquema y origen antes que cualquier ruta o limitador.
  app.addHook('onRequest', async (request, reply) => {
    const context = resolveRemoteContext({
      peerAddress: request.raw.socket?.remoteAddress,
      headers: request.headers,
      trustedProxies: config.trustedProxies,
      publicUrl: config.publicUrl,
    })
    attachRemoteContext(request, context)

    const originHeader = request.headers.origin
    const origin = typeof originHeader === 'string' ? originHeader.trim() : ''
    if (!origin) return
    const allowed = isAllowedOrigin(origin, context, config)
    const isPreflight =
      request.method === 'OPTIONS' &&
      typeof request.headers['access-control-request-method'] === 'string'
    if (!allowed) {
      if (isPreflight) {
        return reply.code(403).send({ error: 'Origen no permitido.', code: 'ORIGIN_NOT_ALLOWED' })
      }
      return
    }

    reply.header('Access-Control-Allow-Origin', origin)
    reply.header('Access-Control-Allow-Credentials', 'true')
    reply.header('Vary', 'Origin')
    if (request.method === 'OPTIONS' && isPreflight) {
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
      const requested = request.headers['access-control-request-headers']
      const allowHeaders =
        typeof requested === 'string' && requested.trim() ? requested.slice(0, 500) : 'Content-Type'
      reply.header('Access-Control-Allow-Headers', allowHeaders)
      reply.header('Access-Control-Max-Age', '600')
      return reply.code(204).send()
    }
  })

  await app.register(cookie)
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } })
  await app.register(multipart, {
    limits: { fileSize: FILE_MAX_BYTES, files: 1, fields: 10 },
  })
  await app.register(rateLimit, {
    global: true,
    max: options.rateLimit?.max ?? 1200,
    timeWindow: options.rateLimit?.timeWindow ?? '1 minute',
    keyGenerator: (request) => resolveClientIp(request, config) || 'unknown',
  })

  const hub = new RealtimeHub(db)
  const agents = new AgentManager(db, hub, {
    ...options.agents,
    logger: options.agents?.logger ?? {
      info: (message) => app.log.info(message),
      warn: (message) => app.log.warn(message),
      error: (message) => app.log.error(message),
    },
  })
  const notifications = new NotificationEngine(db, hub, { now: options.notificationNow })
  const automations = new AutomationEngine(db, hub, agents, {
    now: options.automationNow,
    notifications,
  })
  const collab = new NoteCollab(db, hub)
  const calls = new CallManager(db, hub, agents)
  const clock = options.now ?? (() => new Date())
  const backups = new BackupManager(db, config, clock)
  const deps = { db, config, hub, agents, calls, automations, notifications, backups, now: clock }

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'same-origin')
    const isFileContent = request.url.startsWith('/api/files/')
    reply.header('X-Frame-Options', isFileContent ? 'SAMEORIGIN' : 'DENY')
    reply.header(
      'Permissions-Policy',
      'camera=(self), microphone=(self), display-capture=(self), geolocation=()',
    )
    if (!isFileContent) {
      reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY)
    }
    return payload
  })

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ error: error.message, code: error.code })
    }
    const candidate = error as {
      code?: string
      statusCode?: number
      message?: string
      validation?: unknown
    }
    if (candidate.code === 'FST_REQ_FILE_TOO_LARGE' || candidate.code === 'FST_FILES_LIMIT') {
      return reply.code(413).send({ error: 'El archivo supera el límite de 10 MB.' })
    }
    if (candidate.statusCode === 429) {
      return reply.code(429).send({ error: 'Demasiadas peticiones. Espera un momento.' })
    }
    if (candidate.validation || candidate.statusCode === 400) {
      return reply.code(400).send({ error: 'Revisa los datos enviados.' })
    }
    if (
      typeof candidate.statusCode === 'number' &&
      candidate.statusCode >= 400 &&
      candidate.statusCode < 500
    ) {
      return reply
        .code(candidate.statusCode)
        .send({ error: candidate.message ?? 'Solicitud no válida.' })
    }
    request.log.error(error)
    return reply.code(500).send({ error: 'Algo salió mal por nuestra parte. Inténtalo de nuevo.' })
  })

  app.get('/api/health', async () => ({ name: 'Nexo', version: NEXO_VERSION }))

  registerAuthRoutes(app, deps)
  registerCallRoutes(app, deps)
  registerWorkspaceRoutes(app, deps)
  registerTemplateRoutes(app, deps)
  registerAdminRoutes(app, deps)
  registerBackupRoutes(app, deps)
  registerSourceImportRoutes(app, deps)
  registerChannelRoutes(app, deps)
  registerDraftRoutes(app, deps)
  registerMessageRoutes(app, deps)
  registerForumRoutes(app, deps)
  registerFileRoutes(app, deps)
  registerSearchRoutes(app, deps)
  registerAgentRoutes(app, deps)
  registerAutomationRoutes(app, deps)
  registerNoteRoutes(app, deps)
  registerListRoutes(app, deps)
  registerScheduledRoutes(app, deps)
  registerNotificationRoutes(app, deps)
  registerRealtimeRoute(
    app,
    db,
    hub,
    {
      attach: (socket, userId, clientIp) => {
        collab.attachSocket(socket, userId)
        calls.attachSocket(socket, userId, clientIp)
      },
      handleMessage: (socket, userId, message) =>
        collab.handleMessage(socket, userId, message) ||
        calls.handleMessage(socket, userId, message),
      detach: (socket) => {
        collab.detachSocket(socket)
        calls.detachSocket(socket)
      },
    },
    {
      isOriginAllowed: (origin, request) => {
        const context = getRemoteContext(request)
        return context ? isAllowedOrigin(origin, context, config) : true
      },
    },
  )
  registerAcpRoute(app, agents)
  const stopScheduler = startScheduler(
    db,
    hub,
    agents,
    options.schedulerIntervalMs ?? 1000,
    automations,
    notifications,
  )
  const stopAutomationScheduler = startAutomationScheduler(
    automations,
    options.automationIntervalMs ?? 1000,
  )
  const stopBackupScheduler = startBackupScheduler(backups, {
    checkIntervalMs: options.backupCheckIntervalMs,
    intervalMs: options.backupIntervalMs,
  })

  const hasWebBuild = fs.existsSync(path.join(config.webDistDir, 'index.html'))
  if (hasWebBuild) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      cacheControl: false,
    })
  }

  app.setNotFoundHandler((request, reply) => {
    if (
      hasWebBuild &&
      request.method === 'GET' &&
      !request.url.startsWith('/api') &&
      !request.url.startsWith('/ws') &&
      !request.url.startsWith('/acp')
    ) {
      return reply.type('text/html; charset=utf-8').sendFile('index.html')
    }
    return reply.code(404).send({ error: 'No encontrado.' })
  })

  app.addHook('onClose', async () => {
    stopScheduler()
    stopAutomationScheduler()
    stopBackupScheduler()
    collab.close()
    calls.close()
    agents.close()
    hub.closeAll()
    db.close()
  })

  return app
}
