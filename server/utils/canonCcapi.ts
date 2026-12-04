/**
 * Puente con cámaras Canon por WiFi mediante CCAPI (Camera Control API).
 * Pensado para la EOS R50 V: la cámara debe tener CCAPI activado (herramienta de
 * activación de Canon) y estar en la misma red WiFi que este equipo.
 *
 * El navegador no puede hablar directo con la cámara (no envía cabeceras CORS),
 * por eso todo pasa por el servidor.
 */
import type { H3Event } from 'h3'

const DEFAULT_PORT = 8080

/** Solo IPs de red local: evita que el puente se use para pedir cualquier URL. */
const PRIVATE_IPV4 = /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})$/

export function canonBaseUrl(event: H3Event): string {
  const raw = String(getQuery(event).ip ?? '').trim()
  const m = /^([\d.]+)(?::(\d{1,5}))?$/.exec(raw)
  const ip = m?.[1]
  const port = m?.[2] ? Number(m[2]) : DEFAULT_PORT
  if (!ip || !PRIVATE_IPV4.test(ip) || ip.split('.').some((n) => Number(n) > 255) || port < 1 || port > 65535) {
    throw createError({ statusCode: 400, statusMessage: 'IP de cámara inválida. Usa la IP local que muestra la cámara (ej. 192.168.1.20).' })
  }
  return `http://${ip}:${port}`
}

export async function ccapi(base: string, path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs = 5000, ...rest } = init
  const headers = rest.body ? { 'Content-Type': 'application/json', ...(rest.headers ?? {}) } : rest.headers
  try {
    return await fetch(base + path, { ...rest, headers, signal: AbortSignal.timeout(timeoutMs) })
  } catch {
    throw createError({ statusCode: 504, statusMessage: 'No hay respuesta de la cámara. Revisa que esté encendida, con CCAPI activo y en la misma red WiFi.' })
  }
}

async function ccapiMessage(res: Response): Promise<string> {
  try {
    const body = await res.json() as { message?: string }
    return body?.message ?? res.statusText
  } catch {
    return res.statusText
  }
}

export async function startLiveView(base: string) {
  const res = await ccapi(base, '/ccapi/ver100/shooting/liveview', {
    method: 'POST',
    body: JSON.stringify({ liveviewsize: 'medium', cameradisplay: 'on' })
  })
  if (!res.ok) throw createError({ statusCode: 502, statusMessage: `La cámara no inició la vista en vivo: ${await ccapiMessage(res)}` })
}

export async function liveViewFrame(base: string): Promise<Buffer | null> {
  const res = await ccapi(base, '/ccapi/ver100/shooting/liveview/flip', { timeoutMs: 4000 })
  if (!res.ok) return null
  return Buffer.from(await res.arrayBuffer())
}

/** Capturas en curso por cámara: la vista en vivo se pausa mientras se dispara. */
const capturing = new Set<string>()
export const isCapturing = (base: string) => capturing.has(base)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function pollAddedContents(base: string): Promise<string[]> {
  const res = await ccapi(base, '/ccapi/ver100/event/polling?timeout=immediately')
  if (!res.ok) return []
  const ev = await res.json().catch(() => ({})) as { addedcontents?: string[] }
  return ev.addedcontents ?? []
}

/** Dispara la cámara y devuelve la foto JPEG recién tomada. */
export async function captureJpeg(base: string): Promise<Buffer> {
  if (capturing.has(base)) throw createError({ statusCode: 409, statusMessage: 'La cámara ya está tomando una foto.' })
  capturing.add(base)
  try {
    // Descarta eventos viejos para quedarnos solo con la foto nueva.
    await pollAddedContents(base)

    let res = await ccapi(base, '/ccapi/ver100/shooting/control/shutterbutton', {
      method: 'POST', body: JSON.stringify({ af: true }), timeoutMs: 10000
    })
    // Si no logra enfocar, dispara igual sin autofoco.
    if (!res.ok) {
      res = await ccapi(base, '/ccapi/ver100/shooting/control/shutterbutton', {
        method: 'POST', body: JSON.stringify({ af: false }), timeoutMs: 10000
      })
    }
    if (!res.ok) throw createError({ statusCode: 502, statusMessage: `La cámara no pudo disparar: ${await ccapiMessage(res)}` })

    let path: string | undefined
    const deadline = Date.now() + 15000
    while (!path && Date.now() < deadline) {
      await sleep(300)
      path = (await pollAddedContents(base)).find((p) => /\.jpe?g$/i.test(p))
    }
    if (!path) throw createError({ statusCode: 504, statusMessage: 'La cámara no entregó la foto. Configúrala para guardar en JPEG (no solo RAW) y revisa la tarjeta SD.' })

    return await downloadContent(base, path)
  } finally {
    capturing.delete(base)
  }
}

async function downloadContent(base: string, path: string): Promise<Buffer> {
  const url = new URL(path, base)
  if (url.origin !== base) throw createError({ statusCode: 502, statusMessage: 'Respuesta inesperada de la cámara.' })
  const img = await ccapi(base, `${url.pathname}?kind=original`, { timeoutMs: 30000 })
  if (!img.ok) throw createError({ statusCode: 502, statusMessage: `No se pudo descargar la foto: ${await ccapiMessage(img)}` })
  return Buffer.from(await img.arrayBuffer())
}

/** Una sola espera por cámara: si hay varias pestañas abiertas, comparten el resultado. */
const shotWaiters = new Map<string, Promise<Buffer | null>>()
const lastWaitEnd = new Map<string, number>()

/**
 * Espera hasta `maxMs` a que alguien tome una foto con el disparador de la propia
 * cámara y la devuelve (JPEG). Devuelve null si no hubo foto en ese tiempo.
 * Mientras la app dispara por su cuenta (captureJpeg) no se leen eventos, para no
 * quitarle su foto.
 */
export function waitForCameraShot(base: string, maxMs = 25000): Promise<Buffer | null> {
  const running = shotWaiters.get(base)
  if (running) return running
  const job = (async () => {
    // Si nadie estaba esperando hace rato, descarta avisos viejos (fotos de antes de abrir la cámara).
    if (Date.now() - (lastWaitEnd.get(base) ?? 0) > 5000) await pollAddedContents(base).catch(() => [])
    const deadline = Date.now() + maxMs
    while (Date.now() < deadline) {
      if (!capturing.has(base)) {
        const path = (await pollAddedContents(base).catch(() => [])).find((p) => /\.jpe?g$/i.test(p))
        if (path && !capturing.has(base)) return await downloadContent(base, path)
      }
      await sleep(500)
    }
    return null
  })().finally(() => {
    shotWaiters.delete(base)
    lastWaitEnd.set(base, Date.now())
  })
  shotWaiters.set(base, job)
  return job
}
