import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { analyzeSubject, subjectFromPoses, type PoseTrack, type Subject } from './SubjectAnalyzer'

const execFileAsync = promisify(execFile)

export const SLOWMO_DIR = path.resolve('server/slowmo')
export const SLOWMO_MUSIC_DIR = path.join(SLOWMO_DIR, 'music')
const WORK_DIR = path.join(SLOWMO_DIR, 'jobs')
/** Tarjeta final (imagen con los logos); se muestra al cierre como en las referencias. */
export const OUTRO_CARD = path.join(SLOWMO_DIR, 'outro', 'card.png')
const OUTRO_S = 1.1

// Salida igual a las referencias: vertical 1080x1920, 30 fps, ~10 s.
const OUT_W = 1080
const OUT_H = 1920
const OUT_FPS = 30
const TARGET_SECONDS = 10
// Por debajo de esta densidad (fps de origen / lentitud) hay que inventar fotogramas
// (minterpolate a 540x960: ~0.06 s por fotograma, unos 20 s por video de 30 fps).
const MIN_NATIVE_FPS = 45
const MAX_SLOWDOWN = 8
const ZOOM = 0.18
/** Cuánto del alto del cuadro debe ocupar la persona al acercarla cuando se ve lejos. */
const FILL = 0.72

export const AUDIO_EXT = ['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.flac']

export interface SlowMoOptions {
  /** Nombre de un archivo de la carpeta de música (opcional). */
  music?: string
  /** Alto de la persona que se busca al acercar (0.4–0.9 del cuadro). */
  fill?: number
  /** Usar la detección de persona (por defecto sí). */
  track?: boolean
  /** Incluye rebobinados hacia atrás (por defecto sí). */
  rewind?: boolean
  /** Agrega la tarjeta final con logos (por defecto sí, si hay una guardada). */
  outro?: boolean
  /** Segundo de la canción desde el que empieza a sonar. */
  musicStart?: number
  /** Multiplicador del acercamiento (0 = sin zoom). */
  zoom?: number
  /** Id de las poses detectadas con MediaPipe en el navegador (ver savePoses). */
  poses?: string
}

export type JobStatus = 'queued' | 'processing' | 'done' | 'error'

export interface SlowMoJob {
  id: string
  status: JobStatus
  progress: number
  message?: string
  outputName?: string
}

const jobs = new Map<string, SlowMoJob>()

export function getJob(id: string): SlowMoJob | undefined {
  return jobs.get(id)
}

/** ¿Hay algún video en cola o editándose? (para no cortarlo al actualizar la app) */
export function hasActiveJobs(): boolean {
  for (const j of jobs.values()) if (j.status === 'queued' || j.status === 'processing') return true
  return false
}

export function jobOutputPath(id: string): string {
  return path.join(WORK_DIR, `${id}.mp4`)
}

export async function listMusic(): Promise<string[]> {
  await fs.mkdir(SLOWMO_MUSIC_DIR, { recursive: true })
  const files = await fs.readdir(SLOWMO_MUSIC_DIR)
  return files.filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase())).sort()
}

interface Probe { duration: number; fps: number }

async function probe(file: string): Promise<Probe> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=avg_frame_rate,r_frame_rate:format=duration',
    '-of', 'json', file
  ]).catch((e: NodeJS.ErrnoException) => {
    throw new Error(e.code === 'ENOENT' ? 'ffmpeg no está instalado en este equipo.' : 'El archivo no parece un video válido.')
  })
  const data = JSON.parse(stdout)
  const rate = (s: string) => {
    const [n, d] = String(s).split('/').map(Number)
    return d ? n! / d : 0
  }
  const stream = data.streams?.[0]
  const fps = rate(stream?.avg_frame_rate) || rate(stream?.r_frame_rate)
  const duration = Number(data.format?.duration)
  if (!stream || !duration || !fps) throw new Error('El archivo no parece un video válido.')
  return { duration, fps }
}

// ---------------------------------------------------------------------------
// Ritmo: cámara lenta en las poses buenas; solo se acelera (con suavidad) para pasar
// por las poses feas (cuerpo cortado, de espaldas, agachada o en plena transición).
// La música marca, cada 4 tiempos, dónde caen las repeticiones de la escena.
// ---------------------------------------------------------------------------

export interface Beat {
  /** Segundos entre tiempos. */
  period: number
  /** Segundo (dentro del fragmento de música usado) del primer tiempo marcado. */
  phase: number
}

const BEATS_PER_CYCLE = 4
const FALLBACK_CYCLE_S = 1.9
/** Velocidad de cámara lenta en las poses buenas (0.3 = 3.3 veces más lento que el original). */
const SLOW_SPEED = 0.3
/** Sobre las poses feas se va hasta FAST_MULT veces más rápido (0.3 × 3.3 ≈ velocidad normal). */
const FAST_MULT = 3.3
/** Cuánto puede cambiar el multiplicador cada GRID s de salida: rampa de ~0.6 s, sin tirones. */
const SPEED_RAMP = 0.4
/** "Pose buena" (0–1, ver Subject.nice) a partir de la cual ya no se acelera, y por debajo de la cual se va a fondo. */
const NICE_OK = 0.65
const NICE_BAD = 0.3
const MIN_SPEED = 1 / MAX_SLOWDOWN
const MAX_SOURCE_CAP = 20
/** Segundos del video que se analizan (ver SubjectAnalyzer). */
const MAX_ANALYZE = 26
const GRID = 0.1
/** Duración del golpe de zoom tras cada repetición (s). */
const PUNCH_S = 0.55

/** Detecta tempo y fase del primer beat en los primeros segundos de la pista (desde `start`). */
export async function detectBeat(file: string, start: number): Promise<Beat | undefined> {
  const SR = 11025
  const HOP = 220 // 50 mediciones por segundo
  const raw = await new Promise<Buffer>((resolve, reject) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-ss', String(start), '-t', '14', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 's16le', '-'])
    const chunks: Buffer[] = []
    p.stdout.on('data', (d) => chunks.push(d))
    p.on('error', reject)
    p.on('close', () => resolve(Buffer.concat(chunks)))
  }).catch(() => Buffer.alloc(0))

  const n = Math.floor(raw.length / 2 / HOP)
  if (n < 150) return undefined
  const env: number[] = []
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let j = 0; j < HOP; j++) { const v = raw.readInt16LE((i * HOP + j) * 2); sum += v * v }
    env.push(Math.sqrt(sum / HOP))
  }
  const onset = env.map((v, i) => Math.max(0, v - (env[i - 1] ?? v)))
  const mean = onset.reduce((a, b) => a + b, 0) / n

  const fps = SR / HOP
  let best = { lag: 0, score: -1 }
  for (let lag = Math.round(fps * 0.34); lag <= Math.round(fps * 0.9); lag++) { // 67–176 BPM
    let score = 0
    for (let i = 0; i + lag < n; i++) score += (onset[i]! - mean) * (onset[i + lag]! - mean)
    if (score > best.score) best = { lag, score }
  }
  if (!best.lag) return undefined

  let phase = { off: 0, score: -1 }
  for (let off = 0; off < best.lag; off++) {
    let score = 0
    for (let i = off; i < n; i += best.lag) score += onset[i]!
    if (score > phase.score) phase = { off, score }
  }
  return { period: best.lag / fps, phase: phase.off / fps }
}

/** Tramo continuo del original (sin saltos); un salto atrás empieza un tramo nuevo. */
export interface Run {
  /** Segundo del original donde empieza y termina. */
  from: number
  to: number
  /** Segundo de salida donde empieza (para el zoom del corte). */
  outStart: number
  /** Se reproduce hacia atrás (rewind). */
  reverse: boolean
  /** Lleva golpe de zoom al empezar. */
  punch: boolean
  /** Segundo de salida de cada segundo del tramo (relativo a su inicio), en sintaxis de ffmpeg. */
  expr: string
}

/** Punto del recorrido: a qué segundo del original corresponde cada segundo de salida. */
export interface TrackPoint {
  tau: number
  src: number
  /** 1 = cámara lenta, 0 = acelerado (pose fea) o rebobinado. */
  slow: number
}

export interface PlanContext {
  /** Segundo del original donde empieza el fragmento usado. */
  offset: number
  subject?: Subject
}

export interface RhythmPlan {
  track: TrackPoint[]
  runs: Run[]
  outSeconds: number
  /** Velocidad mínima (1 = normal); define cuánto hay que interpolar. */
  minSpeed: number
}

/**
 * Cada cuántos ciclos se repite la escena y cuánto se retrocede: a lo sumo REPLAY_BACK_S y
 * nunca más de la mitad de lo avanzado desde el último salto (en cámara lenta se avanza
 * poco, y retroceder más haría repetir lo mismo una y otra vez).
 */
const REPLAY_EVERY_CYCLES = 2
const REPLAY_BACK_S = 0.9
const REPLAY_BACK_SHARE = 0.5
/** Lo que dura el rewind (s de salida): rebobina rápido los REPLAY_BACK_S y vuelve a avanzar. */
const REWIND_S = 0.35
const REPLAY_FREE_START_S = 1.5
const REPLAY_FREE_END_S = 1.5
/** Una repetición solo se hace si el tramo repetido es una pose buena. */
const MIN_REPLAY_QUALITY = 0.55

export function planRhythm(srcSeconds: number, beat?: Beat, replays = true, target = TARGET_SECONDS, rewind = true, ctx: PlanContext = { offset: 0 }): RhythmPlan {
  const len = Math.min(srcSeconds, MAX_SOURCE_CAP)
  const { offset, subject } = ctx
  const cycle = beat ? beat.period * BEATS_PER_CYCLE : FALLBACK_CYCLE_S
  const phase = beat ? beat.phase : 0

  // Instantes de salida en que la escena salta atrás (sobre el beat de inicio de ciclo).
  const cuts: number[] = []
  if (replays) {
    for (let m = 0, t = phase; t < target - REPLAY_FREE_END_S; m++, t += cycle) {
      if (t >= REPLAY_FREE_START_S && m % REPLAY_EVERY_CYCLES === 0) cuts.push(t)
    }
  }

  const simulate = (k: number) => {
    type Step = { a: number, b: number, dt: number }
    type R = { from: number, to: number, outStart: number, steps: Step[], reverse: boolean, punch: boolean }
    const runs: R[] = []
    const track: TrackPoint[] = []
    let s = 0
    let tau = 0
    let nextCut = 0
    let cutCount = 0
    let run: R = { from: 0, to: 0, outStart: 0, steps: [], reverse: false, punch: false }
    // Multiplicador de velocidad: 1 en poses buenas, hasta FAST_MULT en las feas.
    const wanted = (src: number) => {
      if (!subject) return 1
      const ugly = Math.min(1, Math.max(0, (NICE_OK - subject.nice(offset + src)) / (NICE_OK - NICE_BAD)))
      return 1 + (FAST_MULT - 1) * ugly
    }
    let mult = wanted(0)
    while (tau < target - 1e-6 && s < len - 1e-6) {
      if (nextCut < cuts.length && tau >= cuts[nextCut]! - 1e-6) {
        nextCut++
        const back = Math.max(0, s - Math.min(REPLAY_BACK_S, REPLAY_BACK_SHARE * (s - run.from)))
        if (s - back > 0.2 && (!subject || subject.niceBetween(offset + back, offset + s) >= MIN_REPLAY_QUALITY)) {
          run.to = s
          runs.push(run)
          // Cada segundo corte rebobina (hacia atrás, rápido) antes de repetir la escena.
          const doRewind = rewind && cutCount++ % 2 === 1
          if (doRewind) {
            runs.push({ from: back, to: s, outStart: tau, steps: [{ a: 0, b: s - back, dt: REWIND_S }], reverse: true, punch: true })
            for (let i = 0; i < 4; i++) track.push({ tau: tau + (REWIND_S * (i + 0.5)) / 4, src: offset + s - ((s - back) * (i + 0.5)) / 4, slow: 0 })
            tau += REWIND_S
          }
          s = back
          mult = wanted(s)
          run = { from: s, to: s, outStart: tau, steps: [], reverse: false, punch: !doRewind }
        }
      }
      mult += Math.max(-SPEED_RAMP, Math.min(SPEED_RAMP, wanted(s + k * mult * GRID / 2) - mult))
      const full = k * mult * GRID
      const frac = Math.min(1, (len - s) / full, (target - tau) / GRID)
      run.steps.push({ a: s, b: s + full * frac, dt: GRID * frac })
      track.push({ tau: tau + (GRID * frac) / 2, src: offset + s + (full * frac) / 2, slow: 1 - (mult - 1) / (FAST_MULT - 1) })
      s += full * frac
      tau += GRID * frac
    }
    run.to = s
    runs.push(run)
    return { runs, s, tau, track }
  }

  // Velocidad lenta k: la mayor con la que el original alcanza los 10 s, sin pasar de
  // SLOW_SPEED ni bajar de MIN_SPEED (un clip muy corto dura menos de 10 s).
  let lo = 0.02
  let hi = 20
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (simulate(mid).tau >= target - 1e-6) lo = mid
    else hi = mid
  }
  const k = Math.max(MIN_SPEED, Math.min(SLOW_SPEED, lo))
  const sim = simulate(k)

  const f = (x: number) => x.toFixed(5)
  const runs: Run[] = sim.runs.map((r) => {
    const terms = r.steps.map((st) => {
      const a = st.a - r.from
      const b = st.b - r.from
      const slope = st.dt / (b - a)
      return `${f(slope)}*(clip(PTS*TB\\,${f(a)}\\,${f(b)})-${f(a)})`
    })
    const expr = r.reverse ? `${f(r.steps[0]!.dt / (r.to - r.from))}*PTS` : `(${terms.join('+')})/TB`
    return { from: r.from + offset, to: r.to + offset, outStart: r.outStart, reverse: r.reverse, punch: r.punch, expr }
  })
  return { runs, track: sim.track, outSeconds: sim.tau, minSpeed: k }
}

// ---------------------------------------------------------------------------
// Montaje de poses: en vez de un solo tramo (a 0.3x, 10 s de salida son solo ~3 s del
// original), se eligen varias poses buenas repartidas por el video. Cada una dura un
// ciclo de 4 tiempos de la música en cámara lenta, y se pasa a la siguiente con un
// corte sobre el beat (con golpe de zoom), sin mostrar lo que hay entre medio.
// ---------------------------------------------------------------------------

/** Duración (s de salida) de cada pose: un ciclo de la música, llevado a este rango. */
const SLOT_MIN_S = 1.6
const SLOT_MAX_S = 3.2
const SLOT_FALLBACK_S = 2.2
const MAX_POSES = 6
/** Separación mínima (s del original) entre poses, para que sean poses distintas. */
const POSE_GAPS_S = [1.2, 0.6, 0.3]
const PICK_STEP = 0.125

/** Duración de cada pose en la salida, con los cortes sobre el inicio de cada ciclo. */
function poseSlots(target: number, beat?: Beat): number[] {
  let cycle = beat ? beat.period * BEATS_PER_CYCLE : SLOT_FALLBACK_S
  while (cycle < SLOT_MIN_S) cycle *= 2
  while (cycle > SLOT_MAX_S) cycle /= 2
  const phase = beat ? ((beat.phase % cycle) + cycle) % cycle : 0
  const cuts: number[] = []
  for (let t = phase; t < target - 1e-6; t += cycle) if (t > 1e-6) cuts.push(t)
  // Ni la primera ni la última pose pueden quedar demasiado cortas.
  if (cuts.length && cuts[0]! < SLOT_MIN_S * 0.6) cuts.shift()
  if (cuts.length && target - cuts[cuts.length - 1]! < SLOT_MIN_S * 0.6) cuts.pop()
  while (cuts.length + 1 > MAX_POSES) cuts.pop()
  const edges = [0, ...cuts, target]
  return edges.slice(1).map((e, i) => e - edges[i]!)
}

/** Peso del movimiento al elegir poses: las quietas se ven como foto y no lucen en cámara lenta. */
const MOVE_WEIGHT = 0.9

/** Qué tan buena es una ventana del original como pose del montaje. */
function windowScore(subject: Subject, a: number, b: number): number {
  let sum = 0
  let min = 1
  let move = 0
  let n = 0
  for (let t = a; t <= b + 1e-6; t += PICK_STEP / 2) {
    const v = subject.nice(t)
    sum += v
    min = Math.min(min, v)
    move += subject.move(t)
    n++
  }
  // Toda la ventana debe ser buena, y mejor si se mueve (giro, pelo, brazos).
  return sum / n - 0.8 * Math.max(0, NICE_OK - min) + MOVE_WEIGHT * (move / n)
}

/** Elige el inicio de cada ventana (en orden, sin encimarse) maximizando la suma de puntajes. */
function pickWindows(subject: Subject | undefined, len: number, widths: number[], gap: number): number[] | undefined {
  const n = widths.length
  const need = widths.reduce((a, b) => a + b, 0) + gap * (n - 1)
  if (need > len + 1e-6) return undefined
  if (!subject) {
    // Sin detección: poses repartidas a lo largo del video.
    const free = (len - need) / Math.max(1, n - 1)
    const starts: number[] = []
    let s = n === 1 ? (len - widths[0]!) / 2 : 0
    for (let i = 0; i < n; i++) { starts.push(s); s += widths[i]! + gap + free }
    return starts
  }
  const T = Math.floor(len / PICK_STEP) + 1
  const best: number[][] = []
  const from: number[][] = []
  for (let i = 0; i < n; i++) {
    best.push(new Array(T).fill(-Infinity))
    from.push(new Array(T).fill(-1))
    // Mejor resultado previo terminando a tiempo para empezar en t (máximo acumulado).
    let runMax = -Infinity
    let runArg = -1
    let j = 0
    for (let t = 0; t < T; t++) {
      const start = t * PICK_STEP
      if (start + widths[i]! > len + 1e-6) break
      if (i > 0) {
        while (j < T && j * PICK_STEP + widths[i - 1]! + gap <= start + 1e-6) {
          if (best[i - 1]![j]! > runMax) { runMax = best[i - 1]![j]!; runArg = j }
          j++
        }
        if (runArg < 0) continue
      }
      best[i]![t] = (i > 0 ? runMax : 0) + windowScore(subject, start, start + widths[i]!)
      from[i]![t] = runArg
    }
  }
  let t = -1
  for (let k = 0; k < T; k++) if (best[n - 1]![k]! > (t < 0 ? -Infinity : best[n - 1]![t]!)) t = k
  if (t < 0 || !Number.isFinite(best[n - 1]![t]!)) return undefined
  const starts = new Array<number>(n)
  for (let i = n - 1; i >= 0; i--) { starts[i] = t * PICK_STEP; t = from[i]![t]! }
  return starts
}

/**
 * Plan de montaje: varias poses buenas del video, en orden, cada una en cámara lenta.
 * Devuelve undefined si el video es demasiado corto para más de una pose.
 */
export function planHighlights(srcSeconds: number, beat: Beat | undefined, target: number, rewind: boolean, subject?: Subject): RhythmPlan | undefined {
  const len = Math.min(srcSeconds, subject ? subject.seconds : MAX_SOURCE_CAP, MAX_ANALYZE)
  const slots = poseSlots(target, beat)
  // Rebobinado al final de la segunda pose (como en las referencias), si hay suficientes.
  const rewindAt = rewind && slots.length >= 3 ? 1 : -1
  const fwd = (i: number) => slots[i]! - (i === rewindAt ? REWIND_S : 0)

  let starts: number[] | undefined
  while (slots.length >= 2 && !starts) {
    const widths = slots.map((_, i) => fwd(i) * SLOW_SPEED)
    for (const gap of POSE_GAPS_S) {
      starts = pickWindows(subject, len, widths, gap)
      if (starts) break
    }
    if (!starts) {
      // No caben: una pose menos (la última se une a la anterior).
      const last = slots.pop()!
      slots[slots.length - 1]! += last
    }
  }
  if (!starts || slots.length < 2) return undefined

  const f = (x: number) => x.toFixed(5)
  const runs: Run[] = []
  const track: TrackPoint[] = []
  let tau = 0
  slots.forEach((_, i) => {
    const dur = fwd(i)
    const w = dur * SLOW_SPEED
    const a = starts![i]!
    // Velocidad constante; clip evita que el sobrante del recorte alargue el tramo.
    runs.push({ from: a, to: a + w, outStart: tau, reverse: false, punch: i > 0, expr: `(${f(dur / w)}*clip(PTS*TB\\,0\\,${f(w)}))/TB` })
    const steps = Math.max(1, Math.round(dur / GRID))
    for (let j = 0; j < steps; j++) track.push({ tau: tau + ((j + 0.5) * dur) / steps, src: a + ((j + 0.5) * w) / steps, slow: 1 })
    tau += dur
    if (i === rewindAt) {
      runs.push({ from: a, to: a + w, outStart: tau, reverse: true, punch: true, expr: `${f(REWIND_S / w)}*PTS` })
      for (let j = 0; j < 4; j++) track.push({ tau: tau + (REWIND_S * (j + 0.5)) / 4, src: a + w - (w * (j + 0.5)) / 4, slow: 0 })
      tau += REWIND_S
    }
  })
  return { runs, track, outSeconds: tau, minSpeed: SLOW_SPEED }
}

/** Qué tan bien cae el plan: mucho tiempo en cámara lenta sobre poses buenas y poco en tomas malas. */
export function scorePlan(plan: RhythmPlan, subject: Subject): number {
  let score = 0
  for (const pt of plan.track) {
    const good = subject.good(pt.src)
    const nice = subject.nice(pt.src)
    score += 0.35 * good + pt.slow * (1.6 * nice - 0.6) - 0.8 * (1 - good)
  }
  return score
}

const TRACK_STEP = 0.2

/** Curva lineal por tramos de `values` (una por TRACK_STEP s de salida) en sintaxis de ffmpeg (variable t). */
function piecewise(values: number[]): string {
  const f = (x: number) => x.toFixed(4)
  return values.slice(1).reduce(
    (acc, v, i) => `${acc}+${f(v - values[i]!)}*clip((t-${f(i * TRACK_STEP)})/${f(TRACK_STEP)}\\,0\\,1)`,
    f(values[0]!)
  )
}

/** Zoom máximo para acercar a la persona cuando se ve lejos (en la práctica lo limita el cuerpo entero en cuadro). */
const MAX_FIT_ZOOM = 2

/**
 * Centro de la persona, zoom que la llena hasta `fill` del alto del cuadro y zoom máximo
 * que aún deja su cuerpo entero, a lo largo de la salida, en expresiones de ffmpeg.
 */
function trackExpr(plan: RhythmPlan, subject: Subject, fill: number) {
  const n = Math.ceil(plan.outSeconds / TRACK_STEP) + 1
  const cx: number[] = []
  const cy: number[] = []
  const cap: number[] = []
  const fit: number[] = []
  const top: number[] = []
  const bottom: number[] = []
  let j = 0
  for (let i = 0; i < n; i++) {
    const tau = i * TRACK_STEP
    while (j < plan.track.length - 1 && Math.abs(plan.track[j + 1]!.tau - tau) <= Math.abs(plan.track[j]!.tau - tau)) j++
    const fr = subject.frame(plan.track[j]?.src ?? 0)
    cx.push(fr.cx); cy.push(fr.cy); cap.push(fr.zoomCap); top.push(fr.top); bottom.push(fr.bottom)
    fit.push(fr.present ? Math.min(MAX_FIT_ZOOM, Math.max(1, fill / fr.h)) : 1)
  }
  // El zoom cambia con suavidad (media de ±0.4 s) para que no se sienta a tirones;
  // el tope de zoom toma el mínimo cercano, para no cortar a la persona en ningún momento.
  const avg = (a: number[]) => a.map((_, i) => {
    const w = a.slice(Math.max(0, i - 2), i + 3)
    return w.reduce((x, y) => x + y, 0) / w.length
  })
  const minNear = (a: number[]) => a.map((_, i) => Math.min(...a.slice(Math.max(0, i - 1), i + 2)))
  return {
    cx: piecewise(cx), cy: piecewise(cy), cap: piecewise(minNear(cap)), fit: piecewise(avg(fit)),
    top: piecewise(top), bottom: piecewise(bottom)
  }
}

function buildArgs(input: string, output: string, p: Probe, opts: SlowMoOptions, plan: RhythmPlan, musicPath?: string, outro = false, subject?: Subject) {
  const { runs, outSeconds: bodySeconds } = plan
  const outSeconds = bodySeconds + (outro ? OUTRO_S : 0)
  const zoom = Math.max(0, Math.min(0.4, opts.zoom ?? ZOOM))
  const needsInterp = p.fps * plan.minSpeed < MIN_NATIVE_FPS

  // Zoom de fondo (empuje lento) + golpe de zoom que decae en cada repetición.
  const x = `clip(t/${bodySeconds.toFixed(4)}\\,0\\,1)`
  const punches = runs.slice(1).filter((r) => r.punch).map((r) =>
    `+gte(t\\,${r.outStart.toFixed(4)})*${zoom * 0.8}*pow(max(0\\,1-(t-${r.outStart.toFixed(4)})/${PUNCH_S})\\,2)`
  ).join('')
  const zd = `(1+${zoom}*(3*pow(${x}\\,2)-2*pow(${x}\\,3))${punches})`
  // Con la persona ubicada: el zoom nunca pasa de lo que deja su cuerpo entero en cuadro y el
  // encuadre la sigue (en vez de cortar siempre al centro).
  const fill = Math.max(0.4, Math.min(0.9, opts.fill ?? FILL))
  const tr = subject ? trackExpr(plan, subject, fill) : undefined
  const z = tr ? `min((${tr.fit})*${zd}\\,${tr.cap})` : zd
  // Vertical: centrado en la persona, pero sin cortar los pies y, sobre todo, nunca la cabeza
  // (si no cabe entera, se prioriza la cabeza).
  const crop = tr
    ? `crop=${OUT_W}:${OUT_H}:x='clip((${tr.cx})*iw-${OUT_W}/2\\,0\\,iw-${OUT_W})':y='clip(min(max((${tr.cy})*ih-${OUT_H}/2\\,(${tr.bottom})*ih-${OUT_H})\\,(${tr.top})*ih)\\,0\\,ih-${OUT_H})'`
    : `crop=${OUT_W}:${OUT_H}`

  const args = ['-y', '-v', 'error', '-nostats', '-progress', 'pipe:1']
  // Un input por tramo: así no se guardan en memoria los fotogramas de todos a la vez.
  for (const r of runs) args.push('-ss', r.from.toFixed(4), '-t', (r.to - r.from + (r.reverse ? 0 : 0.05)).toFixed(4), '-i', input)
  if (outro) args.push('-loop', '1', '-framerate', String(OUT_FPS), '-t', String(OUTRO_S), '-i', OUTRO_CARD)
  const card = runs.length
  const music = runs.length + (outro ? 1 : 0)
  if (musicPath) args.push('-stream_loop', '-1', '-ss', String(Math.max(0, opts.musicStart ?? 0)), '-i', musicPath)

  const prep = runs.map((r, i) =>
    `[${i}:v]setpts=PTS-STARTPTS,scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=increase,crop=${OUT_W}:${OUT_H}${r.reverse ? ',reverse,setpts=PTS-STARTPTS' : ''},setpts='${r.expr}'[r${i}]`
  )
  const joined = runs.length > 1
    ? `${runs.map((_, i) => `[r${i}]`).join('')}concat=n=${runs.length}:v=1:a=0`
    : '[r0]null'
  const tail = [
    // La interpolación se calcula a media resolución (4x más rápido); el escalado
    // posterior a 1080x1920 ya lo hace el zoom.
    ...(needsInterp ? [`scale=${OUT_W / 2}:${OUT_H / 2}`] : []),
    needsInterp
      ? `minterpolate=fps=${OUT_FPS}:mi_mode=mci:mc_mode=obmc:me_mode=bilat:me=hexbs:search_param=16:vsbmc=0`
      : `fps=${OUT_FPS}`,
    `scale=w='2*trunc(${OUT_W}*(${z})/2)':h='2*trunc(${OUT_H}*(${z})/2)':eval=frame`,
    crop,
    // Look de las referencias: oscuro, desaturado, tonos fríos y viñeta.
    'eq=contrast=1.1:brightness=-0.05:saturation=0.8:gamma=0.95',
    'colorbalance=rs=-0.03:bs=0.05:rm=-0.02:bm=0.03:rh=0.02:bh=-0.02',
    'vignette=angle=PI/4.5',
    'format=yuv420p'
  ].join(',')

  const graph = [...prep]
  if (outro) {
    graph.push(`${joined},${tail}[body]`)
    graph.push(`[${card}:v]scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=increase,crop=${OUT_W}:${OUT_H},setsar=1,fps=${OUT_FPS},format=yuv420p,fade=t=in:d=0.2[card]`)
    graph.push('[body][card]concat=n=2:v=1:a=0[v]')
  } else {
    graph.push(`${joined},${tail}[v]`)
  }
  if (musicPath) {
    const fade = Math.max(0, outSeconds - 1.5)
    graph.push(`[${music}:a]atrim=0:${outSeconds.toFixed(3)},afade=t=in:d=0.4,afade=t=out:st=${fade.toFixed(3)}:d=1.5[a]`)
  }
  args.push('-filter_complex', graph.join(';'), '-map', '[v]')
  if (musicPath) args.push('-map', '[a]', '-c:a', 'aac', '-b:a', '192k')
  else args.push('-an')
  args.push(
    '-t', outSeconds.toFixed(3),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18',
    '-r', String(OUT_FPS), '-movflags', '+faststart', output
  )
  return { args, outSeconds }
}

// Un video a la vez: minterpolate usa todos los núcleos y mucha RAM.
let chain: Promise<unknown> = Promise.resolve()

/** Reserva el archivo donde se guarda el video subido (se escribe en streaming, sin cargarlo en memoria). */
export async function reserveUpload(ext: string): Promise<{ id: string, file: string }> {
  await fs.mkdir(WORK_DIR, { recursive: true })
  await cleanupOldJobs()
  const id = randomUUID()
  return { id, file: path.join(WORK_DIR, `${id}-in${ext}`) }
}

const POSES_ID = /^[0-9a-f-]{36}$/

/** Guarda las poses que detectó el navegador hasta que llegue el video; devuelve su id. */
export async function savePoses(track: PoseTrack): Promise<string> {
  await fs.mkdir(WORK_DIR, { recursive: true })
  const id = randomUUID()
  await fs.writeFile(path.join(WORK_DIR, `${id}-poses.json`), JSON.stringify(track))
  return id
}

async function loadPoses(id: string): Promise<Subject | undefined> {
  if (!POSES_ID.test(id)) return undefined
  const file = path.join(WORK_DIR, `${id}-poses.json`)
  try {
    return subjectFromPoses(JSON.parse(await fs.readFile(file, 'utf8')))
  } catch {
    return undefined
  } finally {
    await fs.unlink(file).catch(() => {})
  }
}

export function startJob(id: string, input: string, opts: SlowMoOptions): SlowMoJob {
  const job: SlowMoJob = { id, status: 'queued', progress: 0 }
  jobs.set(id, job)

  const run = chain.then(() => process(job, input, opts))
  chain = run.catch(() => {})
  return job
}

async function process(job: SlowMoJob, input: string, opts: SlowMoOptions): Promise<void> {
  const output = jobOutputPath(job.id)
  try {
    job.status = 'processing'
    const p = await probe(input)

    let musicPath: string | undefined
    if (opts.music) {
      const name = path.basename(opts.music) // evita salir de la carpeta
      musicPath = path.join(SLOWMO_MUSIC_DIR, name)
      await fs.access(musicPath)
    }

    const beat = musicPath ? await detectBeat(musicPath, opts.musicStart ?? 0) : undefined
    const outro = opts.outro !== false && await fs.access(OUTRO_CARD).then(() => true, () => false)

    // Detecta a la persona para elegir el mejor tramo, repetir solo tomas buenas y encuadrarla.
    // Primero las poses de MediaPipe (cuerpo entero); si no llegaron, MODNet en el servidor.
    let subject: Subject | undefined
    if (opts.track !== false) {
      subject = opts.poses ? await loadPoses(opts.poses) : undefined
      if (!subject) {
        job.message = 'Analizando poses y tomas…'
        subject = await analyzeSubject(input, p.duration)
        job.message = undefined
      }
    }
    const target = outro ? TARGET_SECONDS - OUTRO_S : TARGET_SECONDS
    // Montaje: varias poses buenas de todo el video, cada una en cámara lenta.
    let plan = planHighlights(p.duration, beat, target, opts.rewind !== false, subject)
    if (!plan) {
      // Video muy corto para varias poses: un solo tramo continuo, el mejor.
      const maxOffset = subject ? Math.max(0, Math.min(p.duration - 2, subject.seconds - 2, MAX_ANALYZE - 2)) : 0
      let bestScore = -Infinity
      for (let off = 0; off <= maxOffset + 1e-6; off += 0.25) {
        const cand = planRhythm(p.duration - off, beat, true, target, opts.rewind !== false, { offset: off, subject })
        const sc = subject ? scorePlan(cand, subject) : 0
        if (!plan || sc > bestScore + 1e-6) { plan = cand; bestScore = sc }
      }
    }
    const { args, outSeconds } = buildArgs(input, output, p, opts, plan!, musicPath, outro, subject)
    try {
      await runFfmpeg(args, outSeconds, (pct) => { job.progress = pct })
    } catch (first) {
      // Si falla la versión completa, se reintenta con la más simple (un solo tramo, sin
      // repeticiones ni seguimiento) para que el usuario no se quede sin video.
      console.error('[SlowMo] Falló el render completo, reintentando en modo simple:', (first as Error).message)
      const simple = planRhythm(p.duration, beat, false, target, false)
      const retry = buildArgs(input, output, p, opts, simple, musicPath, outro, undefined)
      job.progress = 0
      try {
        await runFfmpeg(retry.args, retry.outSeconds, (pct) => { job.progress = pct })
      } catch (second) {
        throw new Error(`${(first as Error).message} || Modo simple: ${(second as Error).message}`)
      }
    }

    job.progress = 1
    job.status = 'done'
    job.outputName = `slowmotion-${job.id.slice(0, 8)}.mp4`
  } catch (err: any) {
    job.status = 'error'
    job.message = err?.message ?? 'Error procesando el video'
    await fs.unlink(output).catch(() => {})
  } finally {
    await fs.unlink(input).catch(() => {})
  }
}

function runFfmpeg(args: string[], totalSeconds: number, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000) })
    proc.stdout.on('data', (d: Buffer) => {
      const m = [...d.toString().matchAll(/out_time_us=(\d+)/g)].pop()
      if (m) onProgress(Math.min(0.99, Number(m[1]) / 1e6 / totalSeconds))
    })
    proc.on('error', (e: NodeJS.ErrnoException) =>
      reject(new Error(e.code === 'ENOENT' ? 'ffmpeg no está instalado en este equipo.' : e.message)))
    proc.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg falló: ${stderr.trim().split('\n').slice(-4).join(' | ')}`)))
  })
}

const MAX_AGE_MS = 6 * 60 * 60 * 1000
async function cleanupOldJobs(): Promise<void> {
  const now = Date.now()
  for (const f of await fs.readdir(WORK_DIR).catch(() => [])) {
    const fp = path.join(WORK_DIR, f)
    const st = await fs.stat(fp).catch(() => null)
    if (st && now - st.mtimeMs > MAX_AGE_MS) {
      await fs.unlink(fp).catch(() => {})
      jobs.delete(f.split(/[-.]/)[0]!)
    }
  }
}
