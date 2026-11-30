import { isValidTemplateId, PorrismoError, renameTemplate } from '../../../services/PorrismoService'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  if (!isValidTemplateId(id)) throw createError({ statusCode: 400, statusMessage: 'Plantilla inválida' })
  const { name } = (await readBody<{ name?: string }>(event)) ?? {}
  try {
    return await renameTemplate(id, String(name ?? ''))
  } catch (e) {
    if (e instanceof PorrismoError) throw createError({ statusCode: 400, statusMessage: e.message })
    throw e
  }
})
