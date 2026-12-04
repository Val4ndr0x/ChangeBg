import { getEndcard } from '../../services/PorrismoService'

// Cierre guardado (o null si no hay).
export default defineEventHandler(async () => ({ endcard: await getEndcard() }))
