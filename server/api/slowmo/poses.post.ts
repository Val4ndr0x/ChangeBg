import { savePoses } from '../../services/SlowMoService'
import { parsePoseTrack } from '../../services/SubjectAnalyzer'

// Poses detectadas con MediaPipe en el navegador. Se envían antes del video y su id
// viaja en la URL de /api/slowmo (?poses=<id>).
export default defineEventHandler(async (event) => {
  const track = parsePoseTrack(await readBody(event))
  if (!track) throw createError({ statusCode: 400, statusMessage: 'Poses inválidas' })
  return { id: await savePoses(track) }
})
