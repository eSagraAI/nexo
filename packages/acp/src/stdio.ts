import { AcpPeer, LineFramer } from './peer.js'

/**
 * Conecta un ACPeer a la entrada y salida estándar del proceso actual.
 * Los mensajes son JSON-RPC de una línea (NDJSON). Los registros van a stderr.
 */
export function attachStdio(peer: AcpPeer): void {
  const framer = new LineFramer()
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk: string) => {
    for (const line of framer.push(chunk)) peer.receive(line)
  })
  process.stdin.on('end', () => {
    for (const line of framer.flush()) peer.receive(line)
    peer.close('Entrada estándar cerrada.')
  })
  process.stdin.on('error', () => peer.close('Error en la entrada estándar.'))
  process.stdin.resume()
}

/** Crea un peer que escribe en stdout y lee de stdin. */
export function createStdioPeer(): AcpPeer {
  const peer = new AcpPeer({
    send: (raw) => {
      process.stdout.write(`${raw}\n`)
    },
  })
  attachStdio(peer)
  return peer
}
