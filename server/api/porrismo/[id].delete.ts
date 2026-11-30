import { cancelJob } from '../../services/PorrismoService'

// Cancela un edit en cola o en proceso.
export default defineEventHandler((event) => {
  const job = cancelJob(getRouterParam(event, 'id') ?? '')
  if (!job) throw createError({ statusCode: 404, statusMessage: 'Trabajo no encontrado' })
  return job
})
