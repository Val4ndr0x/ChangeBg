import fs from 'node:fs/promises'
import { ENDCARD_EXT, PorrismoError, reserveUpload, setEndcard } from '../../services/PorrismoService'
import { saveRawBody } from '../../utils/saveRawBody'

const MAX_SIZE = 500 * 1024 * 1024

// Guarda el cierre que va al final de cada video (imagen o video). Cuerpo crudo; ?ext=.png&name=Nombre
export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const ext = String(q.ext ?? '').toLowerCase()
  if (!ENDCARD_EXT.includes(ext)) {
    throw createError({ statusCode: 400, statusMessage: 'El cierre debe ser una imagen (JPG, PNG, WebP) o un video (MP4, MOV, WebM…).' })
  }
  const { file } = await reserveUpload(ext)
  await saveRawBody(event, file, MAX_SIZE)
  try {
    return await setEndcard(file, ext, String(q.name ?? ''))
  } catch (e) {
    await fs.unlink(file).catch(() => {})
    if (e instanceof PorrismoError) throw createError({ statusCode: 400, statusMessage: e.message })
    throw e
  }
})
