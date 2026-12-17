import { CALL_MAX_PARTICIPANTS, type CallsConfigResponse, type CallsResponse } from '@nexo/shared'
import type { FastifyInstance } from 'fastify'
import { type AppDeps, requireUser } from '../http.js'

export function registerCallRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { db, config, calls } = deps

  app.get('/api/calls', async (request) => {
    const user = requireUser(request, db)
    const response: CallsResponse = {
      maxParticipants: CALL_MAX_PARTICIPANTS,
      calls: calls.listForUser(user.id),
    }
    return response
  })

  app.get('/api/calls/config', async (request) => {
    requireUser(request, db)
    const urls = (config.turnUrl ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    const { turnUsername: username, turnCredential: credential } = config
    const response: CallsConfigResponse = {
      maxParticipants: CALL_MAX_PARTICIPANTS,
      iceServers: urls.length
        ? [
            {
              urls,
              ...(username ? { username } : {}),
              ...(credential ? { credential } : {}),
            },
          ]
        : [],
      extraIceCandidates: [...config.iceExtraCandidates],
    }
    return response
  })
}
