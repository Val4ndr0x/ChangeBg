import { getRunner } from '../../services/BatchService'

export default defineEventHandler(async (event) => {
  const runner = await getRunner(getRouterParam(event, 'tool') ?? '')
  if (!runner) throw createError({ statusCode: 404, statusMessage: 'Herramienta desconocida' })
  return runner.status()
})
