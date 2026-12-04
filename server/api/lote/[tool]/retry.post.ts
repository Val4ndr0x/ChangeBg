import { getRunner } from '../../../services/BatchService'

// Vuelve a intentar los videos del lote que fallaron.
export default defineEventHandler(async (event) => {
  const runner = await getRunner(getRouterParam(event, 'tool') ?? '')
  if (!runner) throw createError({ statusCode: 404, statusMessage: 'Herramienta desconocida' })
  await runner.retryErrors()
  return runner.status()
})
