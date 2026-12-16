export class HttpError extends Error {
  readonly statusCode: number
  readonly code: string | undefined

  constructor(statusCode: number, message: string, code?: string) {
    super(message)
    this.name = 'HttpError'
    this.statusCode = statusCode
    this.code = code
  }
}

export function notFound(message = 'No encontrado.'): HttpError {
  return new HttpError(404, message)
}
