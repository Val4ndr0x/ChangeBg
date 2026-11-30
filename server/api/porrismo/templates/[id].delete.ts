import { deleteTemplate, isValidTemplateId, PorrismoError } from '../../../services/PorrismoService'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  if (!isValidTemplateId(id)) throw createError({ statusCode: 400, statusMessage: 'Plantilla inválida' })
  try {
    await deleteTemplate(id)
    return { ok: true }
  } catch (e) {
    if (e instanceof PorrismoError) throw createError({ statusCode: 404, statusMessage: e.message })
    throw e
  }
})
