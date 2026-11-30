import { InferenceSession, Tensor } from 'onnxruntime-node'
import { spawn } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs/promises'

const MODEL_PATH = path.resolve('server/models/modnet.onnx')
// MODNet a baja resolución (múltiplos de 32): suficiente para ubicar a la persona y es rápido.
const W = 224
const H = 384
const FPS = 8
const MAX_SECONDS = 26

interface Sample {
  present: boolean
  cx: number
  cy: number
  /** Alto de la persona (0–1 del cuadro). */
  h: number
  /** 1 = cuerpo completo bien encuadrado, 0.4 = recortada (sin piernas/cabeza), 0 = no se ve. */
  good: number
  /** Cuánto cambia la silueta respecto al muestreo anterior (0–1): poses y movimiento. */
  action: number
  /** Postura: 1 = de frente o de perfil, erguida y con cuerpo entero; 0 = fea o cortada. */
  pose: number
  /** Pose buena (0–1, suavizada): buena postura y sin estar en plena transición. */
  nice: number
  /** Cuánto se mueve (0 = quieta, 1 = se mueve con soltura): lo que luce en cámara lenta. */
  move: number
  /** Borde superior e inferior de la persona (0–1), lo más alto/bajo en ±1 muestra: para no cortarla. */
  top: number
  bottom: number
}

type RawSample = Omit<Sample, 'action' | 'nice' | 'move' | 'top' | 'bottom'>

/** Margen (0–1 del cuadro) sobre la cabeza (peinado, moños) y bajo los pies al encuadrar. */
const HEAD_MARGIN = 0.06
const FEET_MARGIN = 0.03

/**
 * Movimiento a partir del cual la toma es una transición brusca (y del que ya es del todo).
 * MediaPipe: altos de cuerpo que se mueven brazos y piernas en 1/8 s (absoluto).
 * MODNet: relativo al percentil 90 del propio video (no hay una medida absoluta fiable).
 */
// Alto a propósito: saltos y giros (0.2–0.35) son lo que más luce en cámara lenta; lo feo
// (cuerpo cortado, de espaldas, de cabeza) ya lo descarta la postura.
const POSE_TRANSITION = [0.4, 0.65] as const
const MASK_TRANSITION = [1.4, 2.2] as const
/** Movimiento con el que una pose deja de verse quieta (y con el que ya se mueve del todo). */
const POSE_MOVE = [0.008, 0.05] as const
const ramp = (v: number, [a, b]: readonly [number, number]) => Math.min(1, Math.max(0, (v - a) / (b - a)))

/** Dónde está la persona y qué tan buena es la toma, a lo largo del video original. */
export class Subject {
  private readonly samples: Sample[]

  constructor(samples: Sample[]) {
    this.samples = samples
  }

  get seconds(): number {
    return this.samples.length / FPS
  }

  private at(t: number): Sample {
    const i = Math.min(this.samples.length - 1, Math.max(0, Math.round(t * FPS)))
    return this.samples[i]!
  }

  good(t: number): number {
    return this.at(t).good
  }

  /** Calidad media del tramo [a, b]. */
  goodBetween(a: number, b: number): number {
    const i0 = Math.max(0, Math.floor(Math.min(a, b) * FPS))
    const i1 = Math.min(this.samples.length - 1, Math.ceil(Math.max(a, b) * FPS))
    let sum = 0
    for (let i = i0; i <= i1; i++) sum += this.samples[i]!.good
    return sum / (i1 - i0 + 1)
  }

  action(t: number): number {
    return this.at(t).action
  }

  nice(t: number): number {
    return this.at(t).nice
  }

  move(t: number): number {
    return this.at(t).move
  }

  /** Qué tan buena es la pose, en promedio, en el tramo [a, b]. */
  niceBetween(a: number, b: number): number {
    const i0 = Math.max(0, Math.floor(Math.min(a, b) * FPS))
    const i1 = Math.min(this.samples.length - 1, Math.ceil(Math.max(a, b) * FPS))
    let sum = 0
    for (let i = i0; i <= i1; i++) sum += this.samples[i]!.nice
    return sum / (i1 - i0 + 1)
  }

  /**
   * Centro de la persona, su alto (0–1 del cuadro), sus bordes (con margen) y el zoom máximo
   * que aún deja su cuerpo entero.
   */
  frame(t: number): { present: boolean, cx: number, cy: number, h: number, top: number, bottom: number, zoomCap: number } {
    const s = this.at(t)
    if (!s.present) return { present: false, cx: 0.5, cy: 0.5, h: 0, top: 0, bottom: 1, zoomCap: 1 }
    const top = Math.max(0, s.top - HEAD_MARGIN)
    const bottom = Math.min(1, s.bottom + FEET_MARGIN)
    return { present: true, cx: s.cx, cy: s.cy, h: s.h, top, bottom, zoomCap: Math.min(2.2, Math.max(1, 1 / Math.max(0.2, bottom - top))) }
  }
}

const smooth = (a: number[], r: number) =>
  a.map((_, i) => {
    let sum = 0
    let n = 0
    for (let j = Math.max(0, i - r); j <= Math.min(a.length - 1, i + r); j++) { sum += a[j]!; n++ }
    return sum / n
  })

/**
 * Normaliza el movimiento (respecto al percentil 90), suaviza posición y tamaño, y calcula
 * qué tan buena es la pose: buena postura y sin movimiento brusco (las transiciones entre
 * poses salen movidas y con gestos raros).
 */
function buildSubject(raws: RawSample[], motion: number[], absolute: boolean): Subject {
  const sorted = [...motion].sort((a, b) => a - b)
  const ref = Math.max(1e-4, sorted[Math.floor(sorted.length * 0.9)] ?? 1e-4)
  const action = smooth(motion.map((m) => Math.min(1, m / ref)), 1)
  const move = absolute ? smooth(motion.map((m) => ramp(m, POSE_MOVE)), 1) : action
  // Posición poco suavizada (±1 muestra): en un salto, promediar más deja el encuadre abajo y corta la cabeza.
  const cx = smooth(raws.map((r) => r.cx), 1)
  const cy = smooth(raws.map((r) => r.cy), 1)
  const h = smooth(raws.map((r) => r.h), 2)
  const calm = smooth(motion, 1).map((m) => 1 - (absolute ? ramp(m, POSE_TRANSITION) : ramp(m / ref, MASK_TRANSITION)))
  // ±0.25 s de suavizado: evita que la velocidad cambie por un solo fotograma raro.
  const nice = smooth(raws.map((r, i) => r.pose * calm[i]!), 2)
  // Bordes: lo más extremo en ±1 muestra (en un salto la cabeza sube rápido).
  const edge = (i: number, pick: (r: RawSample) => number, fn: (...v: number[]) => number) => {
    const near = raws.slice(Math.max(0, i - 1), i + 2).filter((r) => r.present).map(pick)
    return near.length ? fn(...near) : pick(raws[i]!)
  }
  const top = raws.map((_, i) => edge(i, (r) => r.cy - r.h / 2, Math.min))
  const bottom = raws.map((_, i) => edge(i, (r) => r.cy + r.h / 2, Math.max))
  return new Subject(raws.map((r, i) => ({
    ...r, cx: cx[i]!, cy: cy[i]!, h: r.present ? h[i]! : 0, action: action[i]!, nice: nice[i]!, move: move[i]!, top: top[i]!, bottom: bottom[i]!
  })))
}

// ---------------------------------------------------------------------------
// Poses de MediaPipe (detectadas en el navegador, ver app/composables/usePoseAnalyzer.ts).
// Coordenadas 0–1 dentro del cuadro vertical 9:16 recortado al centro, como la salida.
// ---------------------------------------------------------------------------

export interface PoseSample {
  present: boolean
  cx: number
  cy: number
  h: number
  /** Se ven la cabeza y los dos pies dentro del cuadro. */
  full: boolean
  /** Mira hacia la cámara (de frente o de perfil, no de espaldas). */
  facing: boolean
  /** Erguida: tronco casi vertical y cabeza sobre los hombros (no agachada). */
  upright: boolean
  /** Cuánto se movieron brazos y piernas desde el muestreo anterior (relativo al alto). */
  motion: number
}

export interface PoseTrack {
  fps: number
  samples: PoseSample[]
}

/** Valida lo que manda el navegador; undefined si no sirve. */
export function parsePoseTrack(body: unknown): PoseTrack | undefined {
  const b = body as { fps?: unknown, samples?: unknown }
  if (b?.fps !== FPS || !Array.isArray(b.samples)) return undefined
  if (b.samples.length < FPS || b.samples.length > MAX_SECONDS * FPS + 2) return undefined
  const unit = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d)
  const samples = b.samples.map((s: any): PoseSample => ({
    present: s?.present === true,
    cx: unit(s?.cx, 0.5),
    cy: unit(s?.cy, 0.5),
    h: unit(s?.h, 0),
    full: s?.full === true,
    facing: s?.facing !== false,
    upright: s?.upright !== false,
    motion: typeof s?.motion === 'number' && Number.isFinite(s.motion) ? Math.min(5, Math.max(0, s.motion)) : 0
  }))
  return { fps: FPS, samples }
}

export function subjectFromPoses(body: unknown): Subject | undefined {
  const track = parsePoseTrack(body)
  if (!track || !track.samples.some((s) => s.present)) return undefined
  const raws = track.samples.map((s): RawSample => ({
    present: s.present,
    cx: s.present ? s.cx : 0.5,
    cy: s.present ? s.cy : 0.5,
    h: s.present ? s.h : 0,
    // Con MediaPipe "cuerpo entero" es fiable: cabeza y pies visibles dentro del cuadro.
    good: !s.present ? 0 : s.full ? 1 : 0.3,
    pose: s.present && s.full ? (s.facing ? 1 : 0.2) * (s.upright ? 1 : 0.2) : 0
  }))
  return buildSubject(raws, track.samples.map((s) => (s.present ? s.motion : 0)), true)
}

/**
 * Analiza el video (primeros ~26 s) con MODNet para saber dónde está la persona,
 * si se le ve el cuerpo completo y cuándo hace poses o se mueve. Devuelve undefined
 * si no se puede (modelo ausente, ffmpeg falla…): el módulo sigue sin esta ayuda.
 */
export async function analyzeSubject(file: string, duration: number): Promise<Subject | undefined> {
  try {
    await fs.access(MODEL_PATH)
    const seconds = Math.min(duration, MAX_SECONDS)
    const raw = await new Promise<Buffer>((resolve, reject) => {
      const p = spawn('ffmpeg', [
        '-v', 'error', '-t', String(seconds), '-i', file,
        '-vf', `fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`,
        '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'
      ])
      const chunks: Buffer[] = []
      p.stdout.on('data', (d) => chunks.push(d))
      p.on('error', reject)
      p.on('close', () => resolve(Buffer.concat(chunks)))
    })
    const plane = W * H
    const frames = Math.floor(raw.length / (plane * 3))
    if (frames < FPS) return undefined

    const session = await InferenceSession.create(MODEL_PATH, {
      intraOpNumThreads: 2,
      interOpNumThreads: 1,
      enableCpuMemArena: false
    })
    const raws: RawSample[] = []
    const motion: number[] = []
    let prev: Uint8Array | null = null
    try {
      for (let f = 0; f < frames; f++) {
        const input = new Float32Array(3 * plane)
        const base = f * plane * 3
        for (let i = 0; i < plane; i++) {
          input[i] = raw[base + i * 3]! / 127.5 - 1
          input[plane + i] = raw[base + i * 3 + 1]! / 127.5 - 1
          input[2 * plane + i] = raw[base + i * 3 + 2]! / 127.5 - 1
        }
        const out = await session.run({ [session.inputNames[0]!]: new Tensor('float32', input, [1, 3, H, W]) })
        const matte = out[session.outputNames[0]!]!.data as Float32Array

        const mask = new Uint8Array(plane)
        const rows = new Int32Array(H)
        let area = 0
        let sx = 0
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            if (matte[y * W + x]! > 0.5) { mask[y * W + x] = 1; rows[y]!++; area++; sx += x }
          }
        }
        let y0 = -1
        let y1 = -1
        for (let y = 0; y < H; y++) if (rows[y]! >= 4) { if (y0 < 0) y0 = y; y1 = y }
        const present = area / plane > 0.03 && y0 >= 0
        const h = present ? (y1 - y0 + 1) / H : 0
        const fullBody = present && y0 / H > 0.015 && y1 / H < 0.985 && h >= 0.35
        raws.push({
          present,
          cx: present ? sx / area / W : 0.5,
          cy: present ? (y0 + y1) / 2 / H : 0.5,
          h,
          good: !present ? 0 : fullBody ? 1 : 0.4,
          // MODNet no ve la postura: solo cuenta si el cuerpo está entero.
          pose: fullBody ? 1 : 0
        })
        let diff = 0
        if (prev) for (let i = 0; i < plane; i++) diff += mask[i]! ^ prev[i]!
        motion.push(prev ? diff / plane : 0)
        prev = mask
      }
    } finally {
      await session.release()
    }

    return buildSubject(raws, motion, false)
  } catch {
    return undefined
  }
}
