import type { NormalizedLandmark, PoseLandmarker } from '@mediapipe/tasks-vision'

/**
 * Detección de poses con MediaPipe Pose Landmarker en el navegador (módulo Slow Motion).
 * Recorre el video a 8 muestras por segundo y, en cada una, dice dónde está la persona
 * y si se le ve el cuerpo entero (cabeza y ambos pies dentro del cuadro).
 * Debe coincidir con PoseTrack de server/services/SubjectAnalyzer.ts.
 */
export interface PoseSample {
  present: boolean
  cx: number
  cy: number
  h: number
  full: boolean
  /** Mira hacia la cámara (de frente o de perfil, no de espaldas). */
  facing: boolean
  /** Erguida: tronco casi vertical y cabeza sobre los hombros (no agachada). */
  upright: boolean
  motion: number
}

export interface PoseTrack {
  fps: number
  samples: PoseSample[]
}

const FPS = 8
const MAX_SECONDS = 26
/** La salida es vertical 9:16 recortada al centro: las coordenadas se pasan a ese cuadro. */
const OUT_ASPECT = 9 / 16
const VISIBLE = 0.5
/** En saltos y giros los pies salen movidos: basta menos confianza si caen dentro del cuadro. */
const FEET_VISIBLE = 0.3
/** Margen del borde: un pie o la cabeza pegados al borde cuentan como cortados. */
const EDGE = 0.01

// Índices de MediaPipe Pose (33 puntos).
const HEAD = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const SHOULDERS = [11, 12]
const HIPS = [23, 24]
const FEET = [[27, 29, 31], [28, 30, 32]] // tobillo, talón, punta (izquierdo / derecho)
/** Puntos con que se mide el movimiento: cabeza (giros, pelo), brazos y piernas. */
const LIMBS = [0, 7, 8, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]
const EYES = [2, 5]
/** Inclinación máxima del tronco (hombros respecto a caderas) para contar como erguida. */
const MAX_LEAN_DEG = 30

let landmarker: Promise<PoseLandmarker> | null = null

function getLandmarker(): Promise<PoseLandmarker> {
  if (!landmarker) {
    landmarker = (async () => {
      const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision')
      const fileset = await FilesetResolver.forVisionTasks('/mediapipe')
      const create = (delegate: 'GPU' | 'CPU') => PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: '/mediapipe/pose_landmarker_full.task', delegate },
        runningMode: 'VIDEO',
        numPoses: 3,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5
      })
      return create('GPU').catch(() => create('CPU'))
    })()
    landmarker.catch(() => { landmarker = null })
  }
  return landmarker
}

interface Body {
  x0: number
  x1: number
  top: number
  bottom: number
  full: boolean
  facing: boolean
  upright: boolean
  points: { x: number, y: number }[]
}

/** Analiza una pose ya pasada al cuadro 9:16. */
function measure(pts: { x: number, y: number, v: number }[]): Body | undefined {
  const seen = (i: number) => pts[i]!.v >= VISIBLE
  if (!SHOULDERS.some(seen) && !HIPS.some(seen)) return undefined
  const inside = (i: number) => {
    const p = pts[i]!
    return p.x >= EDGE && p.x <= 1 - EDGE && p.y >= EDGE && p.y <= 1 - EDGE
  }
  const visible = pts.filter((p) => p.v >= VISIBLE)
  const ys = visible.map((p) => p.y)
  const xs = visible.map((p) => p.x)

  // La cabeza termina por encima de los ojos: se estima con la distancia nariz–hombros.
  const shoulderY = SHOULDERS.filter(seen).reduce((a, i) => a + pts[i]!.y, 0) / Math.max(1, SHOULDERS.filter(seen).length)
  const nose = pts[0]!
  const headSeen = seen(0) && HEAD.filter(seen).length >= 5
  const headTop = headSeen ? nose.y - 0.55 * Math.max(0, shoulderY - nose.y) : Math.min(...ys)
  const headOk = headSeen && HEAD.filter(seen).every(inside) && headTop >= EDGE

  const footSeen = (i: number) => pts[i]!.v >= FEET_VISIBLE
  const feetOk = FEET.every((foot) => footSeen(foot[0]!) && foot.filter(footSeen).every(inside))
  const bottom = Math.max(...ys)
  const top = Math.min(headTop, ...ys)

  // De espaldas, MediaPipe no ve la nariz ni los ojos.
  const facing = seen(0) && EYES.some(seen)
  // Tronco: del punto medio de las caderas al de los hombros, en proporción real (9:16).
  let upright = false
  if (SHOULDERS.every(seen) && HIPS.every(seen)) {
    const sx = (pts[11]!.x + pts[12]!.x) / 2
    const sy = (pts[11]!.y + pts[12]!.y) / 2
    const hx = (pts[23]!.x + pts[24]!.x) / 2
    const hy = (pts[23]!.y + pts[24]!.y) / 2
    const dx = (sx - hx) * 9
    const dy = (hy - sy) * 16
    const lean = (Math.atan2(Math.abs(dx), dy) * 180) / Math.PI
    upright = dy > 0 && lean <= MAX_LEAN_DEG && (!seen(0) || nose.y < sy)
  }
  return {
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    top,
    bottom,
    full: headOk && feetOk && bottom - top >= 0.3,
    facing,
    upright,
    points: LIMBS.map((i) => ({ x: pts[i]!.x, y: pts[i]!.y }))
  }
}

function waitFor(el: HTMLVideoElement, ev: string, ms = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { cleanup(); reject(new Error('timeout')) }, ms)
    const ok = () => { cleanup(); resolve() }
    const fail = () => { cleanup(); reject(new Error('video')) }
    const cleanup = () => {
      clearTimeout(t)
      el.removeEventListener(ev, ok)
      el.removeEventListener('error', fail)
    }
    el.addEventListener(ev, ok, { once: true })
    el.addEventListener('error', fail, { once: true })
  })
}

/**
 * Detecta las poses del video. Lanza un error si el navegador no puede leerlo
 * (en ese caso el servidor usa su propia detección).
 */
export async function analyzePoses(file: File, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<PoseTrack> {
  const pose = await getLandmarker()
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url
  try {
    await waitFor(video, 'loadeddata', 20000)
    const vw = video.videoWidth
    const vh = video.videoHeight
    if (!vw || !vh) throw new Error('video')
    // Recorte al centro igual que la salida (scale increase + crop).
    const cw = vw / vh > OUT_ASPECT ? vh * OUT_ASPECT : vw
    const ch = vw / vh > OUT_ASPECT ? vh : vw / OUT_ASPECT
    const ox = (vw - cw) / 2
    const oy = (vh - ch) / 2
    const toCrop = (l: NormalizedLandmark) => ({ x: (l.x * vw - ox) / cw, y: (l.y * vh - oy) / ch, v: l.visibility ?? 1 })

    const seconds = Math.min(video.duration || 0, MAX_SECONDS)
    const n = Math.floor(seconds * FPS)
    if (n < FPS) throw new Error('video')

    const samples: PoseSample[] = []
    let prev: Body | undefined
    for (let i = 0; i < n; i++) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
      const t = i / FPS
      if (Math.abs(video.currentTime - t) > 1e-3) {
        video.currentTime = t
        await waitFor(video, 'seeked')
      }
      const result = pose.detectForVideo(video, Math.round(i * (1000 / FPS)) + 1)
      const bodies = result.landmarks
        .map((lm) => measure(lm.map(toCrop)))
        .filter((b): b is Body => !!b)
      // Solo cuentan las personas principales (no las del fondo, mucho más chicas).
      const maxH = Math.max(0, ...bodies.map((b) => b.bottom - b.top))
      const main = bodies.filter((b) => b.bottom - b.top >= 0.5 * maxH)
      if (!main.length) {
        samples.push({ present: false, cx: 0.5, cy: 0.5, h: 0, full: false, facing: false, upright: false, motion: 0 })
        prev = undefined
      } else {
        const clamp = (v: number) => Math.min(1, Math.max(0, v))
        const x0 = clamp(Math.min(...main.map((b) => b.x0)))
        const x1 = clamp(Math.max(...main.map((b) => b.x1)))
        const top = clamp(Math.min(...main.map((b) => b.top)))
        const bottom = clamp(Math.max(...main.map((b) => b.bottom)))
        const h = bottom - top
        // Movimiento de brazos y piernas de la persona más grande, relativo a su alto.
        const big = main.reduce((a, b) => (b.bottom - b.top > a.bottom - a.top ? b : a))
        let motion = 0
        if (prev && h > 0) {
          motion = big.points.reduce((acc, p, j) => acc + Math.hypot(p.x - prev!.points[j]!.x, p.y - prev!.points[j]!.y), 0) / big.points.length / h
        }
        samples.push({
          present: true,
          cx: (x0 + x1) / 2,
          cy: (top + bottom) / 2,
          h,
          full: main.every((b) => b.full),
          facing: main.every((b) => b.facing),
          upright: main.every((b) => b.upright),
          motion
        })
        prev = big
      }
      onProgress?.((i + 1) / n)
    }
    return { fps: FPS, samples }
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}
