import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import chokidar from 'chokidar'
import * as slowmo from './SlowMoService'
import * as porrismo from './PorrismoService'

/**
 * Lote automático: vigila una carpeta de videos en crudo dentro de Videos y deja
 * los videos terminados en otra. Un registro en disco (server/lote/<herramienta>.json)
 * guarda la "huella" de cada video ya editado, así que al cerrar y volver a abrir la
 * app se retoma desde el último pendiente sin repetir ninguno, aunque se le cambie
 * el nombre o se vuelva a copiar el mismo video.
 *
 *   Videos\VideosBase\Slow Motion      → Videos\Videos Finales\Slow Motion
 *   Videos\VideosBase\Porrismo         → Videos\Videos Finales\Porrismo
 *
 * En Porrismo, cada video suelto es un edit; una subcarpeta con varios videos
 * (las tomas de una misma deportista) es un solo edit con todo su material.
 */

export type BatchTool = 'slowmo' | 'porrismo'
export const BATCH_TOOLS: BatchTool[] = ['slowmo', 'porrismo']

const VIDEOS_ROOT = process.env.LONC_VIDEOS_DIR
  ? path.resolve(process.env.LONC_VIDEOS_DIR)
  : path.join(os.homedir(), 'Videos')
const INPUT_ROOT = path.join(VIDEOS_ROOT, 'VideosBase')
const OUTPUT_ROOT = path.join(VIDEOS_ROOT, 'Videos Finales')
const STATE_DIR = path.resolve('server/lote')

const LABEL: Record<BatchTool, string> = { slowmo: 'Slow Motion', porrismo: 'Porrismo' }
const VIDEO_EXT = ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']
/** Intentos por video antes de dejarlo en "errores" (también cuenta si la app se cerró a medias). */
const MAX_ATTEMPTS = 2
/** Un archivo se toma solo si no cambió durante este tiempo (para no agarrarlo a medio copiar). */
const SETTLE_MS = 4000
const RESCAN_MS = 20000
const BLOCKED_RETRY_MS = 30000
const FP_CHUNK = 1024 * 1024

interface LedgerEntry {
  /** Nombre del video (o carpeta) en VideosBase cuando se procesó. */
  source: string
  status: 'processing' | 'done' | 'error'
  attempts: number
  /** Tamaño y fecha de los archivos, para reconocerlo al reabrir sin volver a leerlo. */
  sig?: string
  output?: string
  error?: string
  at: string
}

interface BatchState {
  enabled: boolean
  settings: Record<string, any> | null
  savedAt?: string
  /** Huella del contenido → resultado. */
  items: Record<string, LedgerEntry>
}

interface Item {
  /** Nombre dentro de la carpeta de entrada (archivo o subcarpeta). */
  name: string
  files: string[]
  mtimeMs: number
  sig: string
}

class BatchError extends Error {}

export class BatchRunner {
  readonly inputDir: string
  readonly outputDir: string
  private stateFile: string
  private state: BatchState = { enabled: false, settings: null, items: {} }
  private saving: Promise<unknown> = Promise.resolve()
  private running = false
  /** true mientras la app se cierra para actualizarse: no se empiezan videos nuevos. */
  static hold = false
  private kickTimer: NodeJS.Timeout | null = null
  private lastSeen = new Map<string, { sig: string, since: number }>()
  private fpCache = new Map<string, string>()
  private current: { name: string, progress: number, message: string } | null = null
  private pending: string[] = []
  private waiting = 0
  private blocked: string | null = null

  constructor(readonly tool: BatchTool) {
    this.inputDir = path.join(INPUT_ROOT, LABEL[tool])
    this.outputDir = path.join(OUTPUT_ROOT, LABEL[tool])
    this.stateFile = path.join(STATE_DIR, `${tool}.json`)
  }

  async init(): Promise<void> {
    await fs.mkdir(this.inputDir, { recursive: true })
    await fs.mkdir(this.outputDir, { recursive: true })
    await fs.mkdir(STATE_DIR, { recursive: true })
    try {
      const raw = JSON.parse(await fs.readFile(this.stateFile, 'utf8'))
      this.state = { enabled: !!raw.enabled, settings: raw.settings ?? null, savedAt: raw.savedAt, items: raw.items ?? {} }
    } catch {}
    // Si la app se cerró a mitad de un video, se retoma; si ya se cortó varias veces, se aparta.
    for (const e of Object.values(this.state.items)) {
      if (e.status === 'processing' && e.attempts >= MAX_ATTEMPTS) {
        e.status = 'error'
        e.error = 'Se interrumpió varias veces mientras se editaba.'
      }
    }
    await this.save()
    // Restos de una copia interrumpida al cerrar la app.
    for (const f of await fs.readdir(this.outputDir).catch(() => [])) {
      if (f.endsWith('.parcial')) await fs.unlink(path.join(this.outputDir, f)).catch(() => {})
    }

    chokidar.watch(this.inputDir, { ignoreInitial: true, depth: 1 })
      .on('all', () => this.kick(SETTLE_MS + 500))
      .on('error', (e) => console.error(`[Lote ${LABEL[this.tool]}] Error vigilando la carpeta:`, e))
    setInterval(() => this.kick(), RESCAN_MS).unref()
    this.kick()
    console.log(`[Lote ${LABEL[this.tool]}] ${this.state.enabled ? 'Activo' : 'En pausa'} · ${this.inputDir} → ${this.outputDir}`)
  }

  // ------------------------------------------------------------- estado / API

  status() {
    const entries = Object.values(this.state.items)
    return {
      enabled: this.state.enabled,
      configured: !!this.state.settings,
      savedAt: this.state.savedAt ?? null,
      inputDir: this.inputDir,
      outputDir: this.outputDir,
      current: this.current,
      pending: this.pending.slice(0, 30),
      pendingCount: this.pending.length,
      waiting: this.waiting,
      blocked: this.blocked,
      doneCount: entries.filter((e) => e.status === 'done').length,
      errors: entries
        .filter((e) => e.status === 'error' && e.attempts >= MAX_ATTEMPTS)
        .map((e) => ({ name: e.source, error: e.error ?? 'Error', at: e.at })),
      recent: entries
        .filter((e) => e.status === 'done')
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 5)
        .map((e) => ({ name: e.source, output: e.output, at: e.at }))
    }
  }

  async configure(patch: { enabled?: boolean, settings?: Record<string, any> }): Promise<void> {
    if (patch.settings) {
      this.state.settings = patch.settings
      this.state.savedAt = new Date().toISOString()
    }
    if (typeof patch.enabled === 'boolean') {
      if (patch.enabled && !this.state.settings) throw new BatchError('Guarda los ajustes antes de activar el lote.')
      this.state.enabled = patch.enabled
    }
    this.blocked = null
    await this.save()
    this.kick()
  }

  get settings(): Record<string, any> | null {
    return this.state.settings
  }

  /** Vuelve a intentar los videos que fallaron. */
  async retryErrors(): Promise<void> {
    for (const [fp, e] of Object.entries(this.state.items)) {
      if (e.status === 'error') delete this.state.items[fp]
    }
    await this.save()
    this.kick()
  }

  private save(): Promise<unknown> {
    const write = async () => {
      const tmp = `${this.stateFile}.tmp`
      await fs.writeFile(tmp, JSON.stringify(this.state, null, 2))
      await fs.rename(tmp, this.stateFile)
    }
    this.saving = this.saving.then(write, write)
    return this.saving
  }

  // -------------------------------------------------------------------- ciclo

  kick(delay = 0): void {
    if (this.kickTimer) clearTimeout(this.kickTimer)
    this.kickTimer = setTimeout(() => {
      this.kickTimer = null
      if (!this.running) this.loop().catch((e) => console.error(`[Lote ${LABEL[this.tool]}]`, e))
    }, delay)
  }

  private async loop(): Promise<void> {
    this.running = true
    let retryIn = 0
    try {
      while (true) {
        const ready = await this.scan()
        if (!this.state.enabled || this.blocked || BatchRunner.hold) break
        const next = ready[0]
        if (!next) break
        const ok = await this.processItem(next)
        if (!ok) { retryIn = BLOCKED_RETRY_MS; break }
      }
    } finally {
      this.running = false
      this.current = null
    }
    if (retryIn) setTimeout(() => { this.blocked = null; this.kick() }, retryIn).unref()
    else if (this.waiting) this.kick(SETTLE_MS)
  }

  /** Lista lo que falta por editar; devuelve solo lo que ya terminó de copiarse. */
  private async scan(): Promise<(Item & { fp: string })[]> {
    const items = await this.listItems()
    const now = Date.now()
    const pending: (Item & { fp: string })[] = []
    const names: string[] = []
    let waiting = 0
    const seen = new Set<string>()
    for (const it of items) {
      seen.add(it.name)
      const prev = this.lastSeen.get(it.name)
      if (!prev || prev.sig !== it.sig) this.lastSeen.set(it.name, { sig: it.sig, since: now })
      // Ya editado y sin cambios: se reconoce sin leer el archivo.
      if (this.known(it)) continue
      const stable = (prev?.sig === it.sig && now - prev.since >= SETTLE_MS) || now - it.mtimeMs > 60000
      const settled = stable && await this.unlocked(it.files)

      let fp = this.fpCache.get(`${it.name}|${it.sig}`)
      if (!fp && settled) {
        fp = await this.fingerprint(it.files).catch(() => undefined)
        if (fp) this.fpCache.set(`${it.name}|${it.sig}`, fp)
      }
      if (fp) {
        const e = this.state.items[fp]
        if (e?.status === 'done') continue
        if (e?.status === 'error' && e.attempts >= MAX_ATTEMPTS) continue
        if (!e && await this.adoptExisting(it, fp)) continue
      }
      names.push(it.name)
      if (settled && fp) pending.push({ ...it, fp })
      else waiting++
    }
    for (const k of this.lastSeen.keys()) if (!seen.has(k)) this.lastSeen.delete(k)
    if (this.fpCache.size > 2000) this.fpCache.clear()
    this.pending = names
    this.waiting = waiting
    return pending
  }

  private known(it: Item): boolean {
    return Object.values(this.state.items).some((e) =>
      e.source === it.name && e.sig === it.sig && (e.status === 'done' || (e.status === 'error' && e.attempts >= MAX_ATTEMPTS)))
  }

  private async listItems(): Promise<Item[]> {
    const out: Item[] = []
    const entries = await fs.readdir(this.inputDir, { withFileTypes: true }).catch(() => [])
    for (const d of entries) {
      if (d.name.startsWith('.') || d.name.startsWith('~')) continue
      const full = path.join(this.inputDir, d.name)
      if (d.isFile() && isVideo(d.name)) {
        const st = await fs.stat(full).catch(() => null)
        if (st) out.push({ name: d.name, files: [full], mtimeMs: st.mtimeMs, sig: `${st.size}:${st.mtimeMs}` })
      } else if (d.isDirectory() && this.tool === 'porrismo') {
        const kids = (await fs.readdir(full).catch(() => [])).filter((f) => isVideo(f) && !f.startsWith('.')).sort()
        if (!kids.length) continue
        const files = kids.map((k) => path.join(full, k))
        const stats = await Promise.all(files.map((f) => fs.stat(f).catch(() => null)))
        if (stats.some((s) => !s)) continue
        out.push({
          name: d.name,
          files,
          mtimeMs: Math.max(...stats.map((s) => s!.mtimeMs)),
          sig: stats.map((s, i) => `${kids[i]}:${s!.size}:${s!.mtimeMs}`).join('|')
        })
      }
    }
    // Primero los que llegaron antes.
    return out.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name))
  }

  /** Windows bloquea el archivo mientras el Explorador lo está copiando. */
  private async unlocked(files: string[]): Promise<boolean> {
    for (const f of files) {
      try {
        const h = await fs.open(f, 'r+')
        await h.close()
      } catch (e: any) {
        if (e?.code === 'EBUSY' || e?.code === 'ENOENT') return false
      }
    }
    return true
  }

  /** Huella del contenido: tamaño + primer y último MB de cada video. */
  private async fingerprint(files: string[]): Promise<string> {
    const parts: string[] = []
    for (const f of files) {
      const h = createHash('sha1')
      const fh = await fs.open(f, 'r')
      try {
        const { size } = await fh.stat()
        h.update(String(size))
        const buf = Buffer.alloc(Math.min(FP_CHUNK, size))
        await fh.read(buf, 0, buf.length, 0)
        h.update(buf)
        if (size > FP_CHUNK) {
          await fh.read(buf, 0, buf.length, Math.max(0, size - FP_CHUNK))
          h.update(buf)
        }
      } finally {
        await fh.close()
      }
      parts.push(h.digest('hex'))
    }
    if (parts.length === 1) return parts[0]!
    return createHash('sha1').update(parts.sort().join(',')).digest('hex')
  }

  /** Si se perdió el registro pero el video final ya está en la carpeta, no se repite. */
  private async adoptExisting(it: Item, fp: string): Promise<boolean> {
    const out = this.outputName(it.name)
    if (!existsSync(path.join(this.outputDir, out))) return false
    // Si ese final ya es de otro video registrado (mismo nombre, otro contenido), este sí se edita.
    if (Object.values(this.state.items).some((e) => e.output === out)) return false
    this.state.items[fp] = { source: it.name, sig: it.sig, status: 'done', attempts: 1, output: out, at: new Date().toISOString() }
    await this.save()
    return true
  }

  private outputName(source: string): string {
    const base = isVideo(source) ? source.slice(0, -path.extname(source).length) : source
    return `${base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'video'} - ${LABEL[this.tool]}.mp4`
  }

  // ----------------------------------------------------------------- un video

  /** false = la configuración no sirve (p. ej. se borró la plantilla); se reintenta luego. */
  private async processItem(it: Item & { fp: string }): Promise<boolean> {
    const prev = this.state.items[it.fp]
    this.state.items[it.fp] = {
      source: it.name,
      sig: it.sig,
      status: 'processing',
      attempts: (prev?.attempts ?? 0) + 1,
      at: new Date().toISOString()
    }
    await this.save()
    this.current = { name: it.name, progress: 0, message: 'Preparando…' }
    console.log(`[Lote ${LABEL[this.tool]}] Editando ${it.name}`)

    try {
      const settings = this.state.settings ?? {}
      const produced = this.tool === 'slowmo'
        ? await this.runSlowMo(it, settings)
        : await this.runPorrismo(it, settings)
      this.current.message = 'Guardando en Videos Finales…'
      const out = await this.deliver(produced, this.outputName(it.name))
      this.state.items[it.fp] = { ...this.state.items[it.fp]!, status: 'done', output: out, error: undefined, at: new Date().toISOString() }
      await this.save()
      console.log(`[Lote ${LABEL[this.tool]}] Listo: ${out}`)
      return true
    } catch (err: any) {
      if (err instanceof BatchError) {
        // No es culpa del video: se deja como estaba y se pausa hasta que se corrija.
        if (prev) this.state.items[it.fp] = prev
        else delete this.state.items[it.fp]
        await this.save()
        this.blocked = err.message
        console.warn(`[Lote ${LABEL[this.tool]}] En espera: ${err.message}`)
        return false
      }
      const msg = String(err?.message ?? err ?? 'Error').slice(0, 500)
      this.state.items[it.fp] = { ...this.state.items[it.fp]!, status: 'error', error: msg, at: new Date().toISOString() }
      await this.save()
      console.error(`[Lote ${LABEL[this.tool]}] Falló ${it.name}: ${msg}`)
      return true
    } finally {
      this.current = null
    }
  }

  /** Mueve el resultado a Videos Finales sin pisar nada y sin dejar archivos a medias. */
  private async deliver(produced: string, wanted: string): Promise<string> {
    const ext = path.extname(wanted)
    const base = wanted.slice(0, -ext.length)
    let name = wanted
    for (let n = 2; existsSync(path.join(this.outputDir, name)); n++) name = `${base} (${n})${ext}`
    const dest = path.join(this.outputDir, name)
    await fs.mkdir(this.outputDir, { recursive: true })
    try {
      await fs.rename(produced, dest)
    } catch {
      const tmp = `${dest}.parcial`
      await fs.copyFile(produced, tmp)
      await fs.rename(tmp, dest)
      await fs.unlink(produced).catch(() => {})
    }
    return name
  }

  private async waitFor<J extends { status: string, progress: number, message?: string }>(get: () => J | undefined): Promise<J> {
    while (true) {
      const job = get()
      if (!job) throw new Error('Se perdió el trabajo en el servidor.')
      if (this.current) {
        this.current.progress = job.progress
        this.current.message = job.status === 'queued' ? 'En cola: hay otro video en proceso…' : (job.message ?? 'Editando…')
      }
      if (job.status !== 'queued' && job.status !== 'processing') return job
      await new Promise((r) => setTimeout(r, 1000))
    }
  }

  private async runSlowMo(it: Item, s: Record<string, any>): Promise<string> {
    const src = it.files[0]!
    if (s.music) {
      const music = path.join(slowmo.SLOWMO_MUSIC_DIR, path.basename(String(s.music)))
      if (!existsSync(music)) throw new BatchError(`La canción «${s.music}» ya no existe. Elige otra y actualiza los ajustes del lote.`)
    }
    this.current!.message = 'Copiando el video…'
    const { id, file } = await slowmo.reserveUpload(path.extname(src).toLowerCase())
    try {
      await fs.copyFile(src, file)
      await touch(file) // evita que la limpieza de archivos viejos lo borre
    } catch (e) {
      await fs.unlink(file).catch(() => {})
      throw e
    }
    slowmo.startJob(id, file, {
      music: s.music || undefined,
      musicStart: s.music && s.musicStart > 0 ? s.musicStart : undefined,
      zoom: num(s.zoom),
      fill: num(s.fill),
      outro: s.outro !== false,
      rewind: s.rewind !== false,
      track: s.track !== false
    })
    const job = await this.waitFor(() => slowmo.getJob(id))
    if (job.status !== 'done') throw new Error(job.message || 'No se pudo crear el slow motion.')
    return slowmo.jobOutputPath(id)
  }

  private async runPorrismo(it: Item, s: Record<string, any>): Promise<string> {
    const music = s.musicFile && existsSync(s.musicFile) ? String(s.musicFile) : undefined
    if (!s.template && !music) throw new BatchError('El lote de Porrismo necesita una plantilla o una canción. Actualiza los ajustes del lote.')
    if (s.template && !(await porrismo.listTemplates()).some((t) => t.id === s.template)) {
      throw new BatchError('La plantilla elegida para el lote ya no existe. Elige otra y actualiza los ajustes del lote.')
    }

    this.current!.message = 'Copiando el material…'
    const copied: string[] = []
    const names: Record<string, string> = {}
    const copy = async (src: string, shownName: string): Promise<string> => {
      const { id, file } = await porrismo.reserveUpload(path.extname(src).toLowerCase())
      copied.push(file)
      await fs.copyFile(src, file)
      await touch(file)
      names[id] = shownName
      return id
    }
    let job: porrismo.PorrismoJob
    try {
      const videos: string[] = []
      for (const f of it.files) videos.push(await copy(f, path.basename(f)))
      const musicId = music ? await copy(music, String(s.musicName || path.basename(music))) : undefined
      const refs: string[] = []
      for (const r of Array.isArray(s.refs) ? s.refs : []) {
        if (r?.file && existsSync(r.file)) refs.push(await copy(String(r.file), String(r.name || path.basename(r.file))))
      }
      job = await porrismo.startJob({
        videos,
        music: musicId,
        refs,
        template: s.template || undefined,
        description: typeof s.description === 'string' ? s.description : '',
        options: s.options ?? {},
        names
      })
    } catch (e) {
      await Promise.all(copied.map((f) => fs.unlink(f).catch(() => {})))
      if (e instanceof porrismo.PorrismoError) throw new BatchError(e.message)
      throw e
    }
    const done = await this.waitFor(() => porrismo.getJob(job.id))
    if (done.status !== 'done') throw new Error(done.message || 'No se pudo crear el video.')
    return porrismo.jobOutputPath(job.id)
  }
}

const isVideo = (name: string) => VIDEO_EXT.includes(path.extname(name).toLowerCase())
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const touch = (f: string) => fs.utimes(f, new Date(), new Date()).catch(() => {})

export { BatchError }

// ---------------------------------------------------------------- registro

const runners = new Map<BatchTool, BatchRunner>()

let starting: Promise<void> | null = null

/** ¿Algún lote está editando un video ahora mismo? */
export function batchBusy(): boolean {
  return [...runners.values()].some((r) => r.status().current)
}

/** Deja de tomar videos nuevos (la app se va a reiniciar para actualizarse). */
export function holdBatch(on = true): void {
  BatchRunner.hold = on
}

export async function getRunner(tool: string): Promise<BatchRunner | undefined> {
  await initBatch()
  return runners.get(tool as BatchTool)
}

/** Arranca los lotes una sola vez (desde el plugin o la primera llamada a la API). */
export function initBatch(): Promise<void> {
  starting ??= (async () => {
    for (const tool of BATCH_TOOLS) {
      const r = new BatchRunner(tool)
      runners.set(tool, r)
      await r.init().catch((e) => console.error(`[Lote ${LABEL[tool]}] No se pudo iniciar:`, e))
    }
  })()
  return starting
}

const UPLOAD_ID = /^[0-9a-f-]{36}\.[a-z0-9]{2,5}$/

/**
 * Referencias extra del lote de Porrismo (fotos o clips): se guardan aparte porque las
 * subidas se borran a las 6 h. Reemplaza las anteriores.
 */
export async function persistPorrismoRefs(uploads: { id: string, name?: string }[]): Promise<{ file: string, name: string }[]> {
  const dir = path.join(STATE_DIR, 'porrismo-referencias')
  const list = uploads.slice(0, 40)
  // Se valida todo antes de reemplazar, para no perder las anteriores si algo falla.
  for (const u of list) {
    if (!UPLOAD_ID.test(u.id)) throw new BatchError('Referencia inválida.')
    if (!existsSync(path.join(porrismo.PORRISMO_DIR, 'uploads', u.id))) {
      throw new BatchError('Una de las referencias subidas ya no existe; vuelve a subirla.')
    }
  }
  await fs.rm(dir, { recursive: true, force: true })
  if (!list.length) return []
  await fs.mkdir(dir, { recursive: true })
  const out: { file: string, name: string }[] = []
  for (const [i, u] of list.entries()) {
    const src = path.join(porrismo.PORRISMO_DIR, 'uploads', u.id)
    const dest = path.join(dir, `${i + 1}${path.extname(u.id)}`)
    await fs.rename(src, dest).catch(async () => {
      await fs.copyFile(src, dest)
      await fs.unlink(src).catch(() => {})
    })
    out.push({ file: dest, name: String(u.name || path.basename(dest)).slice(0, 120) })
  }
  return out
}

/** Canción del lote de Porrismo: se guarda aparte porque las subidas se borran a las 6 h. */
export async function persistPorrismoMusic(uploadId: string | null): Promise<string | null> {
  await fs.mkdir(STATE_DIR, { recursive: true })
  for (const f of await fs.readdir(STATE_DIR)) {
    if (f.startsWith('porrismo-cancion')) await fs.unlink(path.join(STATE_DIR, f)).catch(() => {})
  }
  if (!uploadId) return null
  if (!UPLOAD_ID.test(uploadId)) throw new BatchError('Canción inválida.')
  const src = path.join(porrismo.PORRISMO_DIR, 'uploads', uploadId)
  if (!existsSync(src)) throw new BatchError('La canción subida ya no existe; vuelve a subirla.')
  const dest = path.join(STATE_DIR, `porrismo-cancion${path.extname(uploadId)}`)
  await fs.rename(src, dest).catch(async () => {
    await fs.copyFile(src, dest)
    await fs.unlink(src).catch(() => {})
  })
  return dest
}
