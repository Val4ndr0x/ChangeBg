import { canonBaseUrl, waitForCameraShot } from '../../../utils/canonCcapi'

/**
 * Espera (hasta ~25 s) una foto tomada con el disparador de la Canon y la devuelve
 * en JPEG. Si no se tomó ninguna, responde 204 y el navegador vuelve a preguntar.
 */
export default defineEventHandler(async (event) => {
  const jpeg = await waitForCameraShot(canonBaseUrl(event))
  setHeader(event, 'Cache-Control', 'no-store')
  if (!jpeg) {
    setResponseStatus(event, 204)
    return null
  }
  setHeader(event, 'Content-Type', 'image/jpeg')
  return jpeg
})
