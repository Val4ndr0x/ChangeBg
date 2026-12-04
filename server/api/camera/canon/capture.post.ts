import { canonBaseUrl, captureJpeg } from '../../../utils/canonCcapi'

/** Dispara la Canon por WiFi y devuelve la foto (JPEG) a resolución completa. */
export default defineEventHandler(async (event) => {
  const jpeg = await captureJpeg(canonBaseUrl(event))
  setHeader(event, 'Content-Type', 'image/jpeg')
  setHeader(event, 'Cache-Control', 'no-store')
  return jpeg
})
