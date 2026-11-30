import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import type { H3Event } from 'h3'

/**
 * Guarda el cuerpo crudo de la petición en `file` en streaming (los videos de
 * celular pesan cientos de MB y no caben en el parser de multipart).
 */
export async function saveRawBody(event: H3Event, file: string, maxBytes: number): Promise<number> {
  let size = 0
  const limit = new Transform({
    transform(chunk, _enc, cb) {
      size += chunk.length
      cb(size > maxBytes ? new Error('TOO_BIG') : null, chunk)
    }
  })
  try {
    await pipeline(event.node.req, limit, createWriteStream(file))
  } catch (e: any) {
    await fs.unlink(file).catch(() => {})
    const big = e?.message === 'TOO_BIG'
    throw createError({
      statusCode: big ? 413 : 400,
      statusMessage: big ? `El archivo supera los ${Math.round(maxBytes / 1024 ** 3)} GB.` : 'No se pudo recibir el archivo.'
    })
  }
  if (size === 0) {
    await fs.unlink(file).catch(() => {})
    throw createError({ statusCode: 400, statusMessage: 'No se envió ningún archivo.' })
  }
  return size
}
