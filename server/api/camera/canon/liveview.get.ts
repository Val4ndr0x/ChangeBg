import { canonBaseUrl, isCapturing, liveViewFrame, startLiveView } from '../../../utils/canonCcapi'

const BOUNDARY = 'ccapiframe'
const FRAME_MS = 80 // ~12 fps: suficiente para encuadrar sin saturar el WiFi de la cámara

/**
 * Vista en vivo de la Canon como MJPEG: se muestra con un simple <img src>.
 * Sigue enviando cuadros hasta que el navegador cierra la conexión.
 */
export default defineEventHandler(async (event) => {
  const base = canonBaseUrl(event)
  await startLiveView(base)

  const res = event.node.res
  res.writeHead(200, {
    'Content-Type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`,
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
    Connection: 'close'
  })

  let closed = false
  event.node.req.on('close', () => { closed = true })

  let failures = 0
  while (!closed) {
    const started = Date.now()
    if (!isCapturing(base)) {
      const frame = await liveViewFrame(base).catch(() => null)
      if (frame) {
        failures = 0
        res.write(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`)
        res.write(frame)
        res.write('\r\n')
      } else if (++failures % 10 === 0) {
        // La cámara pudo cortar la vista en vivo (p. ej. tras una foto): la reactivamos.
        await startLiveView(base).catch(() => {})
        if (failures >= 100) break
      }
    }
    await new Promise((r) => setTimeout(r, Math.max(0, FRAME_MS - (Date.now() - started))))
  }
  res.end()
})
