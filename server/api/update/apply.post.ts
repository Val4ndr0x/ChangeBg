import { isBusy, requestUpdate, updatesEnabled } from '../../services/UpdateService'

// Reinicia la app para instalar la actualización (la instala el lanzador "Abrir LONC.bat").
export default defineEventHandler(() => {
  if (!updatesEnabled) {
    throw createError({ statusCode: 400, statusMessage: 'Las actualizaciones solo funcionan al abrir la app con el icono LONC del escritorio.' })
  }
  if (isBusy()) {
    throw createError({ statusCode: 409, statusMessage: 'Hay videos editándose. Espera a que terminen (o pausa el lote) y vuelve a intentarlo.' })
  }
  requestUpdate()
  return { ok: true }
})
