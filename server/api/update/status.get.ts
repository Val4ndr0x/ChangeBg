import { getUpdateStatus } from '../../services/UpdateService'

// Versión instalada y actualizaciones disponibles en GitHub.
// ?force=1 busca de nuevo ya; ?quick=1 responde sin ir a GitHub.
export default defineEventHandler((event) => {
  const q = getQuery(event)
  return getUpdateStatus(q.force === '1', q.quick === '1')
})
