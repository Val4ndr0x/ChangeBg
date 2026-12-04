import { initBatch } from '../services/BatchService'

// Arranca el lote automático (Videos\VideosBase → Videos\Videos Finales) al abrir la app
// y retoma los videos que quedaron pendientes la vez anterior.
export default defineNitroPlugin(() => {
  initBatch().catch((e) => console.error('[Lote] No se pudo iniciar:', e))
})
