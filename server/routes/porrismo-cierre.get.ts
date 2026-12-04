import fs from 'node:fs/promises'
import { ENDCARD_THUMB } from '../services/PorrismoService'

// Miniatura del cierre guardado: /porrismo-cierre?v=<fecha> (la fecha evita la caché al reemplazarlo)
export default defineEventHandler(async (event) => {
  const buf = await fs.readFile(ENDCARD_THUMB).catch(() => null)
  if (!buf) throw createError({ statusCode: 404 })
  setHeader(event, 'Content-Type', 'image/jpeg')
  setHeader(event, 'Cache-Control', 'no-cache')
  return buf
})
