import { promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { promisify } from 'node:util'
import { crc32, inflateRaw } from 'node:zlib'

const inflateRawAsync = promisify(inflateRaw)

const LOCAL_SIGNATURE = 0x04034b50
const CENTRAL_SIGNATURE = 0x02014b50
const END_SIGNATURE = 0x06054b50
const MAX_ZIP32 = 0xffffffff
const UTF8_FLAG = 0x0800
const DATA_DESCRIPTOR_FLAG = 0x0008
const MAX_NAME_BYTES = 1024

export class ZipFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZipFormatError'
  }
}

export interface ZipSource {
  /** Ruta relativa con barras `/`. Se rechaza cualquier ruta que pueda escapar. */
  name: string
  modified?: Date
  source: AsyncIterable<Buffer> | Iterable<Buffer>
}

export interface ZipLimits {
  maxEntries?: number
  maxEntryUncompressed?: number
  maxTotalUncompressed?: number
  maxCentralDirectoryBytes?: number
}

export interface ZipEntryInfo {
  name: string
  method: 0 | 8
  crc: number
  compressedSize: number
  uncompressedSize: number
  dataOffset: number
  modifiedAt: Date | null
}

export interface ZipArchive {
  entries: ZipEntryInfo[]
  has(name: string): boolean
  entry(name: string): ZipEntryInfo
  extract(name: string): Promise<Buffer>
  close(): Promise<void>
}

const DEFAULT_LIMITS: Required<ZipLimits> = {
  maxEntries: 100_000,
  maxEntryUncompressed: 512 * 1024 * 1024,
  maxTotalUncompressed: 1024 * 1024 * 1024,
  maxCentralDirectoryBytes: 32 * 1024 * 1024,
}

/** Valida que la ruta sea relativa, con `/`, sin segmentos vacíos, `.` ni `..`. */
export function safeZipPath(rawName: string): string {
  if (!rawName || rawName.length > 512) {
    throw new ZipFormatError('El ZIP contiene una ruta vacía o demasiado larga.')
  }
  if (rawName.includes('\0') || rawName.includes('\\')) {
    throw new ZipFormatError('El ZIP contiene una ruta con caracteres no permitidos.')
  }
  if (rawName.startsWith('/') || /^[A-Za-z]:/.test(rawName)) {
    throw new ZipFormatError('El ZIP contiene una ruta absoluta no permitida.')
  }
  if (rawName.endsWith('/')) {
    throw new ZipFormatError('El ZIP contiene carpetas vacías no permitidas.')
  }
  const segments = rawName.split('/')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new ZipFormatError('El ZIP contiene una ruta que intenta salir de la carpeta.')
    }
    if (segment.length > 200) {
      throw new ZipFormatError('El ZIP contiene un nombre de archivo demasiado largo.')
    }
  }
  return rawName
}

function toDosDateTime(input: Date | undefined): { time: number; date: number } {
  const date = input && !Number.isNaN(input.getTime()) ? input : new Date()
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const seconds = Math.floor(date.getSeconds() / 2)
  return {
    time: (hours << 11) | (minutes << 5) | seconds,
    date: ((year - 1980) << 9) | (month << 5) | day,
  }
}

function fromDosDateTime(time: number, date: number): Date | null {
  const year = ((date >> 9) & 0x7f) + 1980
  const month = (date >> 5) & 0x0f
  const day = date & 0x1f
  const hours = (time >> 11) & 0x1f
  const minutes = (time >> 5) & 0x3f
  const seconds = (time & 0x1f) * 2
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const result = new Date(year, month - 1, day, hours, minutes, seconds)
  return Number.isNaN(result.getTime()) ? null : result
}

interface CentralRecord {
  name: Buffer
  crc: number
  size: number
  localOffset: number
  time: number
  date: number
}

/**
 * Genera un ZIP (método almacenar, sin compresión) en streaming.
 * Usa descriptores de datos para no necesitar el tamaño antes de emitir cada entrada.
 */
export async function* createZipStream(
  entries: AsyncIterable<ZipSource> | Iterable<ZipSource>,
): AsyncGenerator<Buffer> {
  let offset = 0
  const central: CentralRecord[] = []
  let count = 0

  for await (const entry of entries) {
    const name = safeZipPath(entry.name)
    const nameBuffer = Buffer.from(name, 'utf8')
    if (nameBuffer.length > MAX_NAME_BYTES) {
      throw new ZipFormatError('El nombre de una entrada del ZIP es demasiado largo.')
    }
    if (count >= 0xffff) {
      throw new ZipFormatError('El ZIP supera el máximo de entradas permitido.')
    }
    const modified = toDosDateTime(entry.modified)
    const localOffset = offset
    const header = Buffer.alloc(30)
    header.writeUInt32LE(LOCAL_SIGNATURE, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(UTF8_FLAG | DATA_DESCRIPTOR_FLAG, 6)
    header.writeUInt16LE(0, 8)
    header.writeUInt16LE(modified.time, 10)
    header.writeUInt16LE(modified.date, 12)
    header.writeUInt32LE(0, 14)
    header.writeUInt32LE(0, 18)
    header.writeUInt32LE(0, 22)
    header.writeUInt16LE(nameBuffer.length, 26)
    header.writeUInt16LE(0, 28)
    offset += header.length + nameBuffer.length
    if (offset > MAX_ZIP32) throw new ZipFormatError('El ZIP supera el tamaño máximo de 4 GB.')
    yield Buffer.concat([header, nameBuffer])

    let checksum = 0
    let size = 0
    for await (const raw of entry.source) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
      if (chunk.length === 0) continue
      checksum = crc32(chunk, checksum) >>> 0
      size += chunk.length
      offset += chunk.length
      if (size > MAX_ZIP32 || offset > MAX_ZIP32) {
        throw new ZipFormatError('El ZIP supera el tamaño máximo de 4 GB.')
      }
      yield chunk
    }
    const descriptor = Buffer.alloc(16)
    descriptor.writeUInt32LE(0x08074b50, 0)
    descriptor.writeUInt32LE(checksum, 4)
    descriptor.writeUInt32LE(size, 8)
    descriptor.writeUInt32LE(size, 12)
    offset += descriptor.length
    if (offset > MAX_ZIP32) throw new ZipFormatError('El ZIP supera el tamaño máximo de 4 GB.')
    yield descriptor
    central.push({
      name: nameBuffer,
      crc: checksum,
      size,
      localOffset,
      time: modified.time,
      date: modified.date,
    })
    count += 1
  }

  const centralStart = offset
  let centralSize = 0
  for (const record of central) {
    const header = Buffer.alloc(46)
    header.writeUInt32LE(CENTRAL_SIGNATURE, 0)
    header.writeUInt16LE(0x0314, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(UTF8_FLAG | DATA_DESCRIPTOR_FLAG, 8)
    header.writeUInt16LE(0, 10)
    header.writeUInt16LE(record.time, 12)
    header.writeUInt16LE(record.date, 14)
    header.writeUInt32LE(record.crc, 16)
    header.writeUInt32LE(record.size, 20)
    header.writeUInt32LE(record.size, 24)
    header.writeUInt16LE(record.name.length, 28)
    header.writeUInt16LE(0, 30)
    header.writeUInt16LE(0, 32)
    header.writeUInt16LE(0, 34)
    header.writeUInt16LE(0, 36)
    header.writeUInt32LE((0o100644 * 0x10000) >>> 0, 38)
    header.writeUInt32LE(record.localOffset, 42)
    offset += header.length + record.name.length
    centralSize += header.length + record.name.length
    if (offset > MAX_ZIP32) throw new ZipFormatError('El ZIP supera el tamaño máximo de 4 GB.')
    yield Buffer.concat([header, record.name])
  }

  const end = Buffer.alloc(22)
  end.writeUInt32LE(END_SIGNATURE, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(centralStart, 16)
  end.writeUInt16LE(0, 20)
  yield end
}

async function readExact(handle: FileHandle, position: number, length: number): Promise<Buffer> {
  if (length === 0) return Buffer.alloc(0)
  const buffer = Buffer.alloc(length)
  let offset = 0
  while (offset < length) {
    const { bytesRead } = await handle.read(buffer, offset, length - offset, position + offset)
    if (bytesRead <= 0) {
      throw new ZipFormatError('El ZIP está cortado o incompleto.')
    }
    offset += bytesRead
  }
  return buffer
}

export async function openZipFile(filePath: string, limits: ZipLimits = {}): Promise<ZipArchive> {
  const maxEntries = limits.maxEntries ?? DEFAULT_LIMITS.maxEntries
  const maxEntryUncompressed = limits.maxEntryUncompressed ?? DEFAULT_LIMITS.maxEntryUncompressed
  const maxTotalUncompressed = limits.maxTotalUncompressed ?? DEFAULT_LIMITS.maxTotalUncompressed
  const maxCentralDirectoryBytes =
    limits.maxCentralDirectoryBytes ?? DEFAULT_LIMITS.maxCentralDirectoryBytes

  const handle = await fs.open(filePath, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size < 22) {
      throw new ZipFormatError('El archivo no es un ZIP válido.')
    }
    if (stat.size > MAX_ZIP32) {
      throw new ZipFormatError('El ZIP supera el tamaño máximo de 4 GB.')
    }
    const tailLength = Math.min(stat.size, 22 + 0xffff)
    const tail = await readExact(handle, stat.size - tailLength, tailLength)
    let endOffset = -1
    for (let index = tail.length - 22; index >= 0; index -= 1) {
      if (tail.readUInt32LE(index) !== END_SIGNATURE) continue
      const commentLength = tail.readUInt16LE(index + 20)
      if (index + 22 + commentLength === tail.length) {
        endOffset = index
        break
      }
    }
    if (endOffset < 0) throw new ZipFormatError('El archivo no es un ZIP válido o está incompleto.')

    const diskNumber = tail.readUInt16LE(endOffset + 4)
    const centralDisk = tail.readUInt16LE(endOffset + 6)
    const entriesOnDisk = tail.readUInt16LE(endOffset + 8)
    const entriesTotal = tail.readUInt16LE(endOffset + 10)
    const centralSize = tail.readUInt32LE(endOffset + 12)
    const centralOffset = tail.readUInt32LE(endOffset + 16)
    if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entriesTotal) {
      throw new ZipFormatError('El ZIP usa varias partes o discos, lo que no está permitido.')
    }
    if (entriesTotal === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
      throw new ZipFormatError('El ZIP usa ZIP64, que no está permitido en las copias de Nexo.')
    }
    if (entriesTotal === 0) throw new ZipFormatError('El ZIP está vacío.')
    if (entriesTotal > maxEntries) {
      throw new ZipFormatError('El ZIP contiene demasiados archivos.')
    }
    if (centralSize > maxCentralDirectoryBytes) {
      throw new ZipFormatError('El directorio del ZIP es demasiado grande.')
    }
    if (centralOffset + centralSize > stat.size) {
      throw new ZipFormatError('El ZIP está corrupto: su directorio queda fuera del archivo.')
    }
    const central = await readExact(handle, centralOffset, centralSize)
    const entries: ZipEntryInfo[] = []
    const byName = new Map<string, ZipEntryInfo>()
    let cursor = 0
    let totalUncompressed = 0
    let previousOffset = -1

    for (let index = 0; index < entriesTotal; index += 1) {
      if (cursor + 46 > central.length) {
        throw new ZipFormatError('El ZIP está corrupto: directorio incompleto.')
      }
      if (central.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) {
        throw new ZipFormatError('El ZIP está corrupto: entrada de directorio no válida.')
      }
      const versionMadeBy = central.readUInt16LE(cursor + 4)
      const flags = central.readUInt16LE(cursor + 8)
      const methodRaw = central.readUInt16LE(cursor + 10)
      const time = central.readUInt16LE(cursor + 12)
      const date = central.readUInt16LE(cursor + 14)
      const checksum = central.readUInt32LE(cursor + 16)
      const compressedSize = central.readUInt32LE(cursor + 20)
      const uncompressedSize = central.readUInt32LE(cursor + 24)
      const nameLength = central.readUInt16LE(cursor + 28)
      const extraLength = central.readUInt16LE(cursor + 30)
      const commentLength = central.readUInt16LE(cursor + 32)
      const startDisk = central.readUInt16LE(cursor + 34)
      const externalAttributes = central.readUInt32LE(cursor + 38)
      const localOffset = central.readUInt32LE(cursor + 42)
      const next = cursor + 46 + nameLength + extraLength + commentLength
      if (next > central.length) {
        throw new ZipFormatError('El ZIP está corrupto: nombres fuera del directorio.')
      }
      if (startDisk !== 0) {
        throw new ZipFormatError('El ZIP usa varios discos, lo que no está permitido.')
      }
      if (flags & (0x0001 | 0x0020 | 0x0040 | 0x2000)) {
        throw new ZipFormatError('El ZIP está cifrado o usa funciones no permitidas.')
      }
      if (methodRaw !== 0 && methodRaw !== 8) {
        throw new ZipFormatError('El ZIP usa un método de compresión no permitido.')
      }
      if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
        throw new ZipFormatError('El ZIP usa ZIP64, que no está permitido.')
      }
      const nameBytes = central.subarray(cursor + 46, cursor + 46 + nameLength)
      let name: string
      try {
        name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes)
      } catch {
        throw new ZipFormatError('El ZIP contiene un nombre de archivo con codificación no válida.')
      }
      safeZipPath(name)
      if (byName.has(name)) {
        throw new ZipFormatError('El ZIP contiene archivos duplicados.')
      }
      const host = versionMadeBy >> 8
      if (host === 3) {
        const mode = (externalAttributes >>> 16) & 0xffff
        if ((mode & 0o170000) === 0o120000) {
          throw new ZipFormatError('El ZIP contiene enlaces simbólicos no permitidos.')
        }
      }
      if (uncompressedSize > maxEntryUncompressed) {
        throw new ZipFormatError('Una entrada del ZIP es demasiado grande.')
      }
      totalUncompressed += uncompressedSize
      if (totalUncompressed > maxTotalUncompressed) {
        throw new ZipFormatError('El contenido descomprimido del ZIP supera el límite permitido.')
      }
      if (localOffset + 30 > centralOffset) {
        throw new ZipFormatError(
          'El ZIP está corrupto: una entrada apunta fuera de su zona de datos.',
        )
      }
      if (localOffset < previousOffset) {
        throw new ZipFormatError('El ZIP está corrupto: las entradas están desordenadas.')
      }
      previousOffset = localOffset
      const local = await readExact(handle, localOffset, 30)
      if (local.readUInt32LE(0) !== LOCAL_SIGNATURE) {
        throw new ZipFormatError('El ZIP está corrupto: cabecera local no válida.')
      }
      const localFlags = local.readUInt16LE(6)
      const localMethod = local.readUInt16LE(8)
      const localNameLength = local.readUInt16LE(26)
      const localExtraLength = local.readUInt16LE(28)
      if (localFlags & (0x0001 | 0x0040) || localMethod !== methodRaw) {
        throw new ZipFormatError('El ZIP está corrupto: cabecera local incoherente.')
      }
      const localName = await readExact(handle, localOffset + 30, localNameLength)
      if (!localName.equals(nameBytes)) {
        throw new ZipFormatError('El ZIP está corrupto: el nombre local no coincide.')
      }
      const dataOffset = localOffset + 30 + localNameLength + localExtraLength
      const dataEnd = dataOffset + compressedSize
      if (dataEnd > centralOffset || dataEnd > stat.size) {
        throw new ZipFormatError(
          'El ZIP está corrupto: los datos de una entrada se salen del archivo.',
        )
      }
      if (!(flags & DATA_DESCRIPTOR_FLAG) && (localFlags & DATA_DESCRIPTOR_FLAG) === 0) {
        const localCrc = local.readUInt32LE(14)
        const localCompressed = local.readUInt32LE(18)
        const localUncompressed = local.readUInt32LE(22)
        if (
          localCrc !== checksum ||
          localCompressed !== compressedSize ||
          localUncompressed !== uncompressedSize
        ) {
          throw new ZipFormatError('El ZIP está corrupto: tamaños locales incoherentes.')
        }
      }
      const info: ZipEntryInfo = {
        name,
        method: methodRaw,
        crc: checksum,
        compressedSize,
        uncompressedSize,
        dataOffset,
        modifiedAt: fromDosDateTime(time, date),
      }
      entries.push(info)
      byName.set(name, info)
      cursor = next
    }
    if (cursor !== central.length) {
      throw new ZipFormatError('El ZIP está corrupto: sobran datos en el directorio.')
    }

    return {
      entries,
      has: (name: string) => byName.has(name),
      entry: (name: string) => {
        const info = byName.get(name)
        if (!info) throw new ZipFormatError(`Falta el archivo «${name}» dentro del ZIP.`)
        return info
      },
      extract: async (name: string) => {
        const info = byName.get(name)
        if (!info) throw new ZipFormatError(`Falta el archivo «${name}» dentro del ZIP.`)
        if (info.uncompressedSize > maxEntryUncompressed) {
          throw new ZipFormatError('Una entrada del ZIP es demasiado grande.')
        }
        if (info.method === 0 && info.compressedSize !== info.uncompressedSize) {
          throw new ZipFormatError('El ZIP está corrupto: tamaños incoherentes.')
        }
        const compressed = await readExact(handle, info.dataOffset, info.compressedSize)
        let data: Buffer
        if (info.method === 0) {
          data = compressed
        } else {
          try {
            data = await inflateRawAsync(compressed, {
              maxOutputLength: Math.min(info.uncompressedSize + 1, maxEntryUncompressed + 1),
            })
          } catch {
            throw new ZipFormatError('El ZIP está corrupto: no se pudo descomprimir una entrada.')
          }
        }
        const actualCrc = crc32(data) >>> 0
        if (data.length !== info.uncompressedSize || actualCrc !== info.crc) {
          throw new ZipFormatError(
            'El ZIP está corrupto: una entrada no coincide con su suma de control.',
          )
        }
        return data
      },
      close: async () => {
        await handle.close()
      },
    }
  } catch (error) {
    await handle.close().catch(() => undefined)
    if (error instanceof ZipFormatError) throw error
    throw new ZipFormatError('No se pudo leer el archivo ZIP.')
  }
}
