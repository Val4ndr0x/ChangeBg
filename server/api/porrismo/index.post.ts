import { PorrismoError, startJob, type PorrismoRequest } from '../../services/PorrismoService'

// Crea un edit con los archivos ya subidos (ver upload.post.ts) y una plantilla guardada.
export default defineEventHandler(async (event) => {
  const body = await readBody<PorrismoRequest>(event)
  try {
    return await startJob(body ?? ({} as PorrismoRequest))
  } catch (e) {
    if (e instanceof PorrismoError) throw createError({ statusCode: 400, statusMessage: e.message })
    throw e
  }
})
