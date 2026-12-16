import { createHash, randomBytes } from 'node:crypto'

const TOKEN_PREFIX = 'nexo_ag_'

/** Genera un token de agente nuevo. Solo se muestra una vez al crearlo o rotarlo. */
export function generateAgentToken(): string {
  return `${TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`
}

/** El servidor guarda solo el hash SHA-256 del token. */
export function hashAgentToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}
