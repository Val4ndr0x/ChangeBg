import fs from 'node:fs/promises'
import { addTemplate, PorrismoError, reserveUpload, VIDEO_EXT } from '../../../services/PorrismoService'
import { saveRawBody } from '../../../utils/saveRawBody'

const MAX_SIZE = 2 * 1024 * 1024 * 1024

// Guarda un edit como plantilla. Cuerpo crudo con el video; ?ext=.mp4&name=Nombre
export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const ext = String(q.ext ?? '').toLowerCase()
  if (!VIDEO_EXT.includes(ext)) {
    throw createError({ statusCode: 400, statusMessage: 'La plantilla debe ser un video (MP4, MOV, M4V, WebM o MKV).' })
  }
  const { file } = await reserveUpload(ext)
  await saveRawBody(event, file, MAX_SIZE)
  try {
    return await addTemplate(file, ext, String(q.name ?? ''))
  } catch (e) {
    await fs.unlink(file).catch(() => {})
    if (e instanceof PorrismoError) throw createError({ statusCode: 400, statusMessage: e.message })
    throw e
  }
})
