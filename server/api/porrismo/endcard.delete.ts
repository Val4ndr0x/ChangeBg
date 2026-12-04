import { deleteEndcard } from '../../services/PorrismoService'

export default defineEventHandler(async () => {
  await deleteEndcard()
  return { ok: true }
})
