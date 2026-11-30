import fs from 'node:fs/promises'
import { isValidTemplateId, templateThumbPath } from '../../services/PorrismoService'

// Miniatura de una plantilla guardada: /porrismo-thumb/<id>.jpg
export default defineEventHandler(async (event) => {
  const id = (getRouterParam(event, 'id') ?? '').replace(/\.jpg$/, '')
  if (!isValidTemplateId(id)) throw createError({ statusCode: 400 })
  const buf = await fs.readFile(templateThumbPath(id)).catch(() => null)
  if (!buf) throw createError({ statusCode: 404 })
  setHeader(event, 'Content-Type', 'image/jpeg')
  setHeader(event, 'Cache-Control', 'public, max-age=86400')
  return buf
})
