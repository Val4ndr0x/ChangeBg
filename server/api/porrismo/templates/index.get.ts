import { listTemplates } from '../../../services/PorrismoService'

export default defineEventHandler(async () => ({ templates: await listTemplates() }))
