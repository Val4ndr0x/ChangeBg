import path from 'node:path'
import { BatchError, getRunner, persistPorrismoMusic, persistPorrismoRefs } from '../../services/BatchService'

const num = (v: unknown, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined

/**
 * Guarda los ajustes de la pantalla para el lote y/o lo activa o pausa.
 * Cuerpo: { enabled?: boolean, settings?: {...} }
 * En Porrismo, settings.musicUpload = id de una canción ya subida (null = sin canción;
 * sin el campo = conservar la que había). Igual settings.refsUpload = [{ id, name }] para
 * las referencias extra.
 */
export default defineEventHandler(async (event) => {
  const tool = getRouterParam(event, 'tool') ?? ''
  const runner = await getRunner(tool)
  if (!runner) throw createError({ statusCode: 404, statusMessage: 'Herramienta desconocida' })
  const body = await readBody<{ enabled?: boolean, settings?: Record<string, any> }>(event)
  const raw = body?.settings && typeof body.settings === 'object' ? body.settings : undefined

  try {
    let settings: Record<string, any> | undefined
    if (raw && tool === 'slowmo') {
      settings = {
        music: typeof raw.music === 'string' && raw.music ? path.basename(raw.music) : '',
        musicStart: num(raw.musicStart, 0, 3600) ?? 0,
        zoom: num(raw.zoom, 0, 0.4),
        fill: num(raw.fill, 0.4, 0.9),
        outro: raw.outro !== false,
        rewind: raw.rewind !== false,
        track: raw.track !== false
      }
    } else if (raw && tool === 'porrismo') {
      const prev = runner.settings ?? {}
      let musicFile = prev.musicFile ?? null
      let musicName = prev.musicName ?? null
      if ('musicUpload' in raw) {
        musicFile = await persistPorrismoMusic(typeof raw.musicUpload === 'string' ? raw.musicUpload : null)
        musicName = musicFile && typeof raw.musicName === 'string' ? raw.musicName.slice(0, 120) : null
      }
      let refs = Array.isArray(prev.refs) ? prev.refs : []
      if (Array.isArray(raw.refsUpload)) {
        refs = await persistPorrismoRefs(raw.refsUpload
          .filter((r: any) => r && typeof r.id === 'string')
          .map((r: any) => ({ id: r.id, name: typeof r.name === 'string' ? r.name : undefined })))
      }
      settings = {
        template: typeof raw.template === 'string' && raw.template ? raw.template : null,
        description: typeof raw.description === 'string' ? raw.description.slice(0, 500) : '',
        options: raw.options && typeof raw.options === 'object' ? raw.options : {},
        musicFile,
        musicName,
        refs
      }
    }
    await runner.configure({ enabled: typeof body?.enabled === 'boolean' ? body.enabled : undefined, settings })
  } catch (e) {
    if (e instanceof BatchError) throw createError({ statusCode: 400, statusMessage: e.message })
    throw e
  }
  return runner.status()
})
