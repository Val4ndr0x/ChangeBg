/**
 * Mantiene la webcam abierta entre fotos.
 *
 * Algunas cámaras virtuales (p. ej. EOS Webcam Utility de Canon) devuelven
 * imagen negra si se cierran y se vuelven a abrir enseguida. Por eso el stream
 * vive a nivel de módulo: el componente de la cámara puede desmontarse
 * (al mostrar el resultado) sin apagar la cámara. Se libera al salir del booth.
 */
let stream: MediaStream | null = null
let streamDeviceId: string | null = null

const isLive = (s: MediaStream | null) => !!s && s.getVideoTracks().some((t) => t.readyState === 'live')

/** ¿Hay una cámara abierta lista para reusar? */
export function hasWarmWebcam(): boolean {
  return isLive(stream)
}

export async function acquireWebcam(deviceId: string | null): Promise<MediaStream> {
  if (isLive(stream) && streamDeviceId === deviceId) return stream!
  releaseWebcam()

  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } }
  let s: MediaStream
  try {
    s = await navigator.mediaDevices.getUserMedia({
      video: deviceId ? { ...size, deviceId: { exact: deviceId } } : { ...size, facingMode: 'user' },
      audio: false
    })
  } catch (e) {
    // La cámara elegida ya no está conectada: usa la predeterminada.
    if (!deviceId) throw e
    s = await navigator.mediaDevices.getUserMedia({ video: { ...size, facingMode: 'user' }, audio: false })
  }
  stream = s
  streamDeviceId = deviceId
  // Si la cámara se desconecta, que la próxima vez se vuelva a abrir de cero.
  s.getVideoTracks().forEach((t) => t.addEventListener('ended', () => { if (stream === s) stream = null }))
  return s
}

export function releaseWebcam() {
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  streamDeviceId = null
}
