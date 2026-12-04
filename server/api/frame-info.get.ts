import { getFrameWindowRatio } from '../utils/frameWindow'
import { NO_FRAME_RATIO, parseOrientation, resolveFrameFor } from '../utils/orientation'

/**
 * Proporción de la foto para la guía de la cámara. Con ?orientation=landscape|portrait
 * devuelve la del marco que se usará en ese formato.
 */
export default defineEventHandler(async (event) => {
  const { framePath, orientation } = await resolveFrameFor(parseOrientation(getQuery(event).orientation))
  const aspectRatio = framePath
    ? await getFrameWindowRatio(framePath).catch(() => NO_FRAME_RATIO[orientation])
    : NO_FRAME_RATIO[orientation]
  return { aspectRatio, orientation, hasFrame: !!framePath }
})
