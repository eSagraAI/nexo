export type RasterImageMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

export const ALLOWED_IMAGE_MIMES: readonly RasterImageMime[] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]

/** Reconoce imágenes raster por su firma binaria; no acepta SVG ni HTML. */
export function detectImageMime(buffer: Buffer): RasterImageMime | null {
  if (buffer.length >= 8) {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    if (png.every((value, index) => buffer[index] === value)) return 'image/png'
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }
  if (buffer.length >= 6) {
    const header = buffer.subarray(0, 6).toString('ascii')
    if (header === 'GIF87a' || header === 'GIF89a') return 'image/gif'
  }
  if (buffer.length >= 12) {
    if (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp'
    }
  }
  return null
}
