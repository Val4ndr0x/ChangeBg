import { canonBaseUrl, ccapi } from '../../../utils/canonCcapi'

/** Prueba la conexión con la cámara y devuelve su modelo. */
export default defineEventHandler(async (event) => {
  const base = canonBaseUrl(event)
  const res = await ccapi(base, '/ccapi/ver100/deviceinformation')
  if (!res.ok) throw createError({ statusCode: 502, statusMessage: 'La cámara respondió pero CCAPI no está disponible.' })
  const info = await res.json() as { productname?: string, serialnumber?: string, firmwareversion?: string }
  return { model: info.productname ?? 'Cámara Canon', firmware: info.firmwareversion ?? null }
})
