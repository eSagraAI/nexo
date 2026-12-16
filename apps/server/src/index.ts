import { buildApp } from './app.js'
import { loadConfig } from './config.js'

const config = loadConfig()
const app = await buildApp({ config })

const shutdown = async () => {
  await app.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

try {
  await app.listen({ host: config.host, port: config.port })
  const address = app.server.address()
  const port = typeof address === 'object' && address ? address.port : config.port
  const visibleHost = config.host === '0.0.0.0' ? 'localhost' : config.host
  console.log(`\n  Nexo está listo en http://${visibleHost}:${port}\n`)
} catch (error) {
  app.log.error(error)
  process.exit(1)
}
