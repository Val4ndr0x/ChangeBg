import { reserveUpload, UPLOAD_EXT } from '../../services/PorrismoService'
import { saveRawBody } from '../../utils/saveRawBody'

const MAX_SIZE = 4 * 1024 * 1024 * 1024

// Sube un archivo (video del material, canción o referencia) como cuerpo crudo: ?ext=.mp4
// Devuelve el id con el que luego se pide el edit.
export default defineEventHandler(async (event) => {
  const ext = String(getQuery(event).ext ?? '').toLowerCase()
  if (!UPLOAD_EXT.includes(ext)) {
    throw createError({ statusCode: 400, statusMessage: 'Formato no soportado.' })
  }
  const { id, file } = await reserveUpload(ext)
  await saveRawBody(event, file, MAX_SIZE)
  return { id }
})
