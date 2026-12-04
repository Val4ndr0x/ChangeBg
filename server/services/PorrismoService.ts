import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

const execFileAsync = promisify(execFile)

/**
 * Módulo "Editor de porrismo": la interfaz vive en Nuxt y el motor (IA de visión,
 * postura y ritmo) sigue en Python, en la carpeta `editor-porrismo` de este proyecto.
 * Se llama a `cli.py` como proceso aparte, un trabajo a la vez (usa la GPU).
 */
export const ENGINE_DIR = process.env.PORRISMO_DIR
  ? path.resolve(process.env.PORRISMO_DIR)
  : path.resolve('editor-porrismo')
const PYTHON = process.env.PORRISMO_PYTHON
  || path.join(ENGINE_DIR, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')

export const PORRISMO_DIR = path.resolve('server/porrismo')
const UPLOAD_DIR = path.join(PORRISMO_DIR, 'uploads')
const OUTPUT_DIR = path.join(PORRISMO_DIR, 'salidas')
const TEMPLATES_DIR = path.join(PORRISMO_DIR, 'plantillas')
const TEMPLATES_INDEX = path.join(TEMPLATES_DIR, 'plantillas.json')

export const VIDEO_EXT = ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']
export const AUDIO_EXT = ['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.flac']
export const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.bmp']
export const UPLOAD_EXT = [...VIDEO_EXT, ...AUDIO_EXT, ...IMAGE_EXT]

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UPLOAD_ID = new RegExp(`^${UUID}\\.[a-z0-9]{2,5}$`)
const TEMPLATE_ID = new RegExp(`^${UUID}$`)

// ------------------------------------------------------------------ subidas

/** Reserva el archivo donde se guarda en streaming un video/audio/imagen subido. */
export async function reserveUpload(ext: string): Promise<{ id: string, file: string }> {
  await fs.mkdir(UPLOAD_DIR, { recursive: true })
  await cleanupOldUploads()
  const id = `${randomUUID()}${ext}`
  return { id, file: path.join(UPLOAD_DIR, id) }
}

function uploadPath(id: string, allowed: string[]): string {
  if (!UPLOAD_ID.test(id) || !allowed.includes(path.extname(id))) {
    throw new PorrismoError('Archivo subido inválido.')
  }
  const file = path.join(UPLOAD_DIR, id)
  if (!existsSync(file)) throw new PorrismoError('Uno de los archivos subidos ya no existe; vuelve a subirlo.')
  return file
}

const MAX_AGE_MS = 6 * 60 * 60 * 1000
async function cleanupOldUploads(): Promise<void> {
  const now = Date.now()
  for (const f of await fs.readdir(UPLOAD_DIR).catch(() => [])) {
    const fp = path.join(UPLOAD_DIR, f)
    const st = await fs.stat(fp).catch(() => null)
    if (st && now - st.mtimeMs > MAX_AGE_MS && !usedUploads.has(f)) await fs.rm(fp, { recursive: true, force: true }).catch(() => {})
  }
}
/** Subidas que un trabajo en cola o en curso todavía necesita. */
const usedUploads = new Set<string>()

// --------------------------------------------------------------- plantillas

export class PorrismoError extends Error {}

export interface PorrismoTemplate {
  id: string
  name: string
  ext: string
  duration: number
  width: number
  height: number
  createdAt: string
}

async function readTemplates(): Promise<PorrismoTemplate[]> {
  try {
    return (JSON.parse(await fs.readFile(TEMPLATES_INDEX, 'utf8')).templates ?? []) as PorrismoTemplate[]
  } catch {
    return []
  }
}

async function writeTemplates(list: PorrismoTemplate[]): Promise<void> {
  await fs.mkdir(TEMPLATES_DIR, { recursive: true })
  const tmp = `${TEMPLATES_INDEX}.tmp`
  await fs.writeFile(tmp, JSON.stringify({ templates: list }, null, 2))
  await fs.rename(tmp, TEMPLATES_INDEX)
}

export async function listTemplates(): Promise<PorrismoTemplate[]> {
  return readTemplates()
}

export function isValidTemplateId(id: string): boolean {
  return TEMPLATE_ID.test(id)
}

export function templateVideoPath(t: Pick<PorrismoTemplate, 'id' | 'ext'>): string {
  return path.join(TEMPLATES_DIR, `${t.id}${t.ext}`)
}

export function templateThumbPath(id: string): string {
  return path.join(TEMPLATES_DIR, `${id}.jpg`)
}

async function probe(file: string, isImage = false): Promise<{ duration: number, width: number, height: number }> {
  let stdout: string
  try {
    stdout = (await execFileAsync('ffprobe', [
      '-v', 'error', '-select_streams', 'V',
      '-show_entries', 'stream=width,height,duration:stream_side_data=rotation:format=duration,format_name',
      '-of', 'json', file
    ], { maxBuffer: 16 * 1024 * 1024 })).stdout
  } catch (e: any) {
    if (e?.code === 'ENOENT') throw new PorrismoError('ffmpeg no está instalado en este equipo.')
    const why = String(e?.stderr ?? e?.message ?? '').trim().split('\n').pop()?.replace(/^.*?:\s*/, '') ?? ''
    console.error('[Porrismo] ffprobe no pudo leer la plantilla:', e?.stderr || e?.message)
    throw new PorrismoError(`No se pudo leer el video${why ? ` (${why})` : ''}. Si está en la nube (iCloud, Drive, OneDrive), descárgalo completo primero o expórtalo de nuevo como MP4.`)
  }
  const j = JSON.parse(stdout)
  // "V" = solo video real (ignora carátulas/miniaturas incrustadas).
  const s = (j.streams ?? []).find((x: any) => x.width && x.height) ?? {}
  if (!s.width || !s.height) {
    console.error('[Porrismo] Plantilla sin pista de video:', stdout)
    throw new PorrismoError(`El archivo no tiene video (formato: ${j.format?.format_name ?? 'desconocido'}).`)
  }
  const rot = Math.abs(Number(s.side_data_list?.find((d: any) => d.rotation != null)?.rotation ?? 0))
  const [w, h] = rot === 90 || rot === 270 ? [s.height, s.width] : [s.width, s.height]
  if (isImage) return { duration: 0, width: Number(w), height: Number(h) }
  const duration = [j.format?.duration, s.duration].map(Number).find((d) => Number.isFinite(d) && d > 0)
  if (!duration) {
    console.error('[Porrismo] Plantilla sin duración:', stdout)
    throw new PorrismoError('No se pudo saber la duración del video. Expórtalo de nuevo como MP4.')
  }
  return { duration, width: Number(w), height: Number(h) }
}

/** Convierte un video ya subido en plantilla guardada (con miniatura). */
export async function addTemplate(uploadedFile: string, ext: string, rawName: string): Promise<PorrismoTemplate> {
  const info = await probe(uploadedFile)
  const id = randomUUID()
  const name = rawName.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) || `Plantilla ${new Date().toLocaleDateString('es-CO')}`
  const entry: PorrismoTemplate = {
    id, name, ext,
    duration: Math.round(info.duration * 100) / 100,
    width: info.width,
    height: info.height,
    createdAt: new Date().toISOString()
  }
  await fs.mkdir(TEMPLATES_DIR, { recursive: true })
  const dest = templateVideoPath(entry)
  await fs.rename(uploadedFile, dest).catch(async () => {
    await fs.copyFile(uploadedFile, dest)
    await fs.unlink(uploadedFile).catch(() => {})
  })
  // Miniatura: un fotograma del primer tercio (el cierre con logo suele ir al final).
  const at = Math.min(Math.max(0.5, info.duration / 3), Math.max(0, info.duration - 0.1))
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y', '-ss', at.toFixed(2), '-i', dest, '-frames:v', '1',
    '-vf', 'scale=360:-2', '-q:v', '4', templateThumbPath(id)
  ]).catch(() => {})
  await writeTemplates([entry, ...await readTemplates()])
  return entry
}

export async function renameTemplate(id: string, rawName: string): Promise<PorrismoTemplate> {
  const list = await readTemplates()
  const t = list.find((x) => x.id === id)
  if (!t) throw new PorrismoError('Plantilla no encontrada.')
  const name = rawName.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60)
  if (!name) throw new PorrismoError('Escribe un nombre.')
  t.name = name
  await writeTemplates(list)
  return t
}

export async function deleteTemplate(id: string): Promise<void> {
  const list = await readTemplates()
  const t = list.find((x) => x.id === id)
  if (!t) throw new PorrismoError('Plantilla no encontrada.')
  await writeTemplates(list.filter((x) => x.id !== id))
  await fs.unlink(templateVideoPath(t)).catch(() => {})
  await fs.unlink(templateThumbPath(id)).catch(() => {})
}

// ------------------------------------------------------- cierre (final propio)
// Un solo cierre guardado (imagen o video con el logo) que se pone al final de
// cada video hasta que se reemplace o se elimine.

const ENDCARD_DIR = path.join(PORRISMO_DIR, 'cierre')
const ENDCARD_INDEX = path.join(ENDCARD_DIR, 'cierre.json')
export const ENDCARD_THUMB = path.join(ENDCARD_DIR, 'cierre.jpg')
export const ENDCARD_EXT = [...IMAGE_EXT, ...VIDEO_EXT]

export interface PorrismoEndcard {
  name: string
  ext: string
  kind: 'image' | 'video'
  /** Segundos (0 si es imagen: dura lo que se elija al crear el video). */
  duration: number
  width: number
  height: number
  createdAt: string
}

const endcardFile = (e: Pick<PorrismoEndcard, 'ext'>) => path.join(ENDCARD_DIR, `cierre${e.ext}`)

export async function getEndcard(): Promise<PorrismoEndcard | null> {
  try {
    const e = JSON.parse(await fs.readFile(ENDCARD_INDEX, 'utf8')) as PorrismoEndcard
    return existsSync(endcardFile(e)) ? e : null
  } catch {
    return null
  }
}

/** Guarda un archivo ya subido como el cierre (reemplaza al anterior). */
export async function setEndcard(uploadedFile: string, ext: string, rawName: string): Promise<PorrismoEndcard> {
  const kind = IMAGE_EXT.includes(ext) ? 'image' : 'video'
  const info = await probe(uploadedFile, kind === 'image')
  await deleteEndcard()
  await fs.mkdir(ENDCARD_DIR, { recursive: true })
  const entry: PorrismoEndcard = {
    name: rawName.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) || 'Cierre',
    ext, kind,
    duration: Math.round(info.duration * 100) / 100,
    width: info.width,
    height: info.height,
    createdAt: new Date().toISOString()
  }
  const dest = endcardFile(entry)
  await fs.rename(uploadedFile, dest).catch(async () => {
    await fs.copyFile(uploadedFile, dest)
    await fs.unlink(uploadedFile).catch(() => {})
  })
  // Miniatura: en video, un fotograma de la mitad (el logo ya suele estar armado).
  const at = kind === 'video' ? Math.max(0, info.duration / 2) : 0
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y', ...(kind === 'video' ? ['-ss', at.toFixed(2)] : []), '-i', dest,
    '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '4', ENDCARD_THUMB
  ]).catch(() => {})
  const tmp = `${ENDCARD_INDEX}.tmp`
  await fs.writeFile(tmp, JSON.stringify(entry, null, 2))
  await fs.rename(tmp, ENDCARD_INDEX)
  return entry
}

export async function deleteEndcard(): Promise<void> {
  const e = await getEndcard()
  await fs.unlink(ENDCARD_INDEX).catch(() => {})
  await fs.unlink(ENDCARD_THUMB).catch(() => {})
  if (e) await fs.unlink(endcardFile(e)).catch(() => {})
}

// ----------------------------------------------------------------- trabajos

export interface PorrismoOptions {
  order?: 'plantilla' | 'cronologico' | 'energia'
  use_endcard?: boolean
  match_color?: boolean
  rewind?: boolean
  rewind_speed?: number
  darken?: number
  w_trick?: number
  w_shot?: number
  w_ref?: number
  w_mov?: number
  w_sharp?: number
  beats_per_cut?: number
  copy_pacing?: boolean
  vary?: boolean
  max_dur?: number
  music_start?: number
  /** Poner el cierre propio guardado al final (reemplaza al de la plantilla). */
  custom_endcard?: boolean
  /** Segundos que se muestra el cierre si es una imagen. */
  endcard_dur?: number
}

export interface PorrismoRequest {
  /** Ids devueltos por la subida (videos del material). */
  videos: string[]
  /** Id de una plantilla guardada. */
  template?: string
  /** Id de una canción subida (audio o video). */
  music?: string
  /** Ids de referencias extra (imágenes o videos). */
  refs?: string[]
  description?: string
  options?: PorrismoOptions
  /** Nombre original de cada archivo subido (id → nombre), para mostrarlo en los detalles. */
  names?: Record<string, string>
}

export type JobStatus = 'queued' | 'processing' | 'done' | 'error' | 'canceled'

export interface PorrismoJob {
  id: string
  status: JobStatus
  progress: number
  message?: string
  outputName?: string
  /** Tomas elegidas: [#, video, inicio, duración, movimiento, puntaje]. */
  rows?: (string | number)[][]
  log?: string
}

const jobs = new Map<string, PorrismoJob>()
const procs = new Map<string, ChildProcess>()
let chain: Promise<unknown> = Promise.resolve()

export function getJob(id: string): PorrismoJob | undefined {
  return jobs.get(id)
}

/** ¿Hay algún video en cola o editándose? (para no cortarlo al actualizar la app) */
export function hasActiveJobs(): boolean {
  for (const j of jobs.values()) if (j.status === 'queued' || j.status === 'processing') return true
  return false
}

export function jobOutputPath(id: string): string {
  return path.join(OUTPUT_DIR, `${id}.mp4`)
}

const clamp = (v: unknown, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined)

function cleanOptions(o: PorrismoOptions = {}): PorrismoOptions {
  return {
    order: o.order && ['plantilla', 'cronologico', 'energia'].includes(o.order) ? o.order : undefined,
    use_endcard: bool(o.use_endcard),
    match_color: bool(o.match_color),
    rewind: bool(o.rewind),
    rewind_speed: clamp(o.rewind_speed, 2, 5),
    darken: clamp(o.darken, 0, 0.9),
    w_trick: clamp(o.w_trick, 0, 6),
    w_shot: clamp(o.w_shot, 0, 5),
    w_ref: clamp(o.w_ref, 0, 3),
    w_mov: clamp(o.w_mov, 0, 3),
    w_sharp: clamp(o.w_sharp, 0, 3),
    beats_per_cut: clamp(o.beats_per_cut, 1, 8),
    copy_pacing: bool(o.copy_pacing),
    vary: bool(o.vary),
    max_dur: clamp(o.max_dur, 5, 300),
    music_start: clamp(o.music_start, 0, 3600),
    endcard_dur: clamp(o.endcard_dur, 1, 10)
  }
}

/** Valida la petición y la pone en la cola. */
export async function startJob(req: PorrismoRequest): Promise<PorrismoJob> {
  if (!existsSync(PYTHON)) {
    throw new PorrismoError(`No se encontró el motor de porrismo (Python) en ${PYTHON}.`)
  }
  const videoIds = Array.isArray(req.videos) ? req.videos.slice(0, 40) : []
  if (!videoIds.length) throw new PorrismoError('Sube al menos un video con el material.')
  const videos = videoIds.map((v) => uploadPath(String(v), VIDEO_EXT))
  const music = req.music ? uploadPath(String(req.music), [...AUDIO_EXT, ...VIDEO_EXT]) : undefined
  const refs = (Array.isArray(req.refs) ? req.refs.slice(0, 40) : []).map((r) => uploadPath(String(r), [...IMAGE_EXT, ...VIDEO_EXT]))

  let template: string | undefined
  let templateName = ''
  if (req.template) {
    const t = (await readTemplates()).find((x) => x.id === req.template)
    if (!t) throw new PorrismoError('La plantilla elegida ya no existe.')
    template = templateVideoPath(t)
    templateName = t.name
    if (!existsSync(template)) throw new PorrismoError('Falta el video de la plantilla elegida.')
  }
  if (!template && !music) throw new PorrismoError('Elige una plantilla o sube una canción.')

  const id = randomUUID()
  const job: PorrismoJob = { id, status: 'queued', progress: 0 }
  jobs.set(id, job)

  // Carpeta del trabajo: los archivos se pasan aquí con su nombre original para que
  // el motor muestre "rutina.mp4" en los detalles en vez del id interno.
  const dir = path.join(UPLOAD_DIR, id)
  usedUploads.add(id)
  await fs.mkdir(dir, { recursive: true })
  const taken = new Set<string>()
  const names = req.names && typeof req.names === 'object' ? req.names : {}
  async function place(file: string, wanted: string | undefined, link = false): Promise<string> {
    const ext = path.extname(file)
    let base = path.basename(String(wanted ?? ''), path.extname(String(wanted ?? '')))
      .replace(/[^\p{L}\p{N} _.\-()]+/gu, '').trim().slice(0, 60) || 'video'
    let name = base + ext
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})${ext}`
    taken.add(name.toLowerCase())
    const dest = path.join(dir, name)
    try {
      if (link) await fs.link(file, dest) // la plantilla no se mueve: se enlaza
      else await fs.rename(file, dest)
      return dest
    } catch {
      return file
    }
  }
  const placedVideos: string[] = []
  for (let i = 0; i < videos.length; i++) placedVideos.push(await place(videos[i]!, names[videoIds[i]!]))
  const placedMusic = music ? await place(music, names[String(req.music)]) : undefined
  const placedRefs: string[] = []
  for (let i = 0; i < refs.length; i++) placedRefs.push(await place(refs[i]!, names[String(req.refs![i])]))
  const placedTemplate = template ? await place(template, templateName, true) : undefined
  // Cierre propio: se enlaza al trabajo para que reemplazarlo mientras se procesa no lo rompa.
  const options = cleanOptions(req.options)
  let placedEndcard: string | undefined
  if (req.options?.custom_endcard === true) {
    const e = await getEndcard()
    if (e) {
      placedEndcard = await place(endcardFile(e), `cierre${e.ext}`, true)
      options.use_endcard = true
    }
  }

  const spec = {
    videos: placedVideos,
    template: placedTemplate ?? null,
    endcard: placedEndcard ?? null,
    music: placedMusic ?? null,
    refs: placedRefs,
    description: typeof req.description === 'string' ? req.description.slice(0, 500) : '',
    options
  }
  const slug = templateName.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 30)
  const run = chain.then(() => runJob(job, spec, slug))
  chain = run.catch(() => {})
  run.finally(async () => {
    usedUploads.delete(id)
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    // Por si alguno no se pudo mover a la carpeta del trabajo.
    await Promise.all([...videos, ...refs, ...(music ? [music] : [])].map((f) => fs.unlink(f).catch(() => {})))
  }).catch(() => {})
  return job
}

/** Cancela un trabajo en cola o en curso. */
export function cancelJob(id: string): PorrismoJob | undefined {
  const job = jobs.get(id)
  if (!job || (job.status !== 'queued' && job.status !== 'processing')) return job
  job.status = 'canceled'
  job.message = 'Cancelado'
  const proc = procs.get(id)
  if (proc?.pid) {
    // En Windows hay que matar el árbol (Python lanza ffmpeg como hijo).
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
    else proc.kill('SIGTERM')
  }
  return job
}

async function runJob(job: PorrismoJob, spec: Record<string, unknown>, slug: string): Promise<void> {
  if (job.status === 'canceled') return
  const out = jobOutputPath(job.id)
  const specFile = path.join(UPLOAD_DIR, `${job.id}-job.json`)
  const resultFile = path.join(UPLOAD_DIR, `${job.id}-result.json`)
  try {
    job.status = 'processing'
    job.message = 'Iniciando el motor de IA…'
    await fs.mkdir(OUTPUT_DIR, { recursive: true })
    await fs.writeFile(specFile, JSON.stringify({ ...spec, out, result: resultFile }))

    const stderr = await runEngine(job, specFile)
    if (job.status === 'canceled') {
      await fs.unlink(out).catch(() => {})
      return
    }
    const result = JSON.parse(await fs.readFile(resultFile, 'utf8').catch(() => 'null'))
    if (!result) throw new Error(`El motor se cerró sin terminar. ${stderr.trim().split('\n').slice(-3).join(' | ')}`)
    if (!result.ok) throw new Error(result.error || 'El motor no pudo crear el video.')
    if (!existsSync(out)) throw new Error('El motor terminó pero no se encontró el video final.')

    job.rows = result.rows
    job.log = String(result.log ?? '').replace(/ → .*$/m, '') // sin la ruta interna del disco
    job.progress = 1
    job.message = undefined
    job.status = 'done'
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
    job.outputName = `porrismo-${slug ? `${slug}-` : ''}${stamp}.mp4`
  } catch (err: any) {
    if (job.status !== 'canceled') {
      job.status = 'error'
      job.message = err?.message ?? 'Error creando el video'
    }
    await fs.unlink(out).catch(() => {})
  } finally {
    procs.delete(job.id)
    await fs.unlink(specFile).catch(() => {})
    await fs.unlink(resultFile).catch(() => {})
  }
}

const MARK = '@@PORRISMO '

function runEngine(job: PorrismoJob, specFile: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON, ['-u', path.join(ENGINE_DIR, 'cli.py'), specFile], {
      cwd: ENGINE_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, HF_HUB_DISABLE_SYMLINKS_WARNING: '1', PYTHONIOENCODING: 'utf-8' }
    })
    procs.set(job.id, proc)
    let stderr = ''
    let buf = ''
    proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000) })
    proc.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8')
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() ?? ''
      for (const line of lines) {
        const i = line.indexOf(MARK)
        if (i < 0) continue
        try {
          const m = JSON.parse(line.slice(i + MARK.length))
          if (typeof m.progress === 'number') job.progress = Math.min(0.99, Math.max(job.progress, m.progress))
          if (m.desc) job.message = m.desc
        } catch {}
      }
    })
    proc.on('error', (e) => reject(new Error(`No se pudo iniciar Python: ${e.message}`)))
    proc.on('close', () => resolve(stderr))
  })
}
