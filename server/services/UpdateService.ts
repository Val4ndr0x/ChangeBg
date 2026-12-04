import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { batchBusy, holdBatch } from './BatchService'
import { hasActiveJobs as slowmoBusy } from './SlowMoService'
import { hasActiveJobs as porrismoBusy } from './PorrismoService'

const execFileAsync = promisify(execFile)

/**
 * Actualizaciones desde GitHub. La app no se actualiza a sí misma: cuando el cliente
 * pulsa "Actualizar", el servidor se cierra con el código 75 y el lanzador
 * (scripts/windows/abrir.ps1) baja el código, compila y la vuelve a abrir.
 */
export const UPDATE_EXIT_CODE = 75
const BRANCH = 'main'
const CHECK_EVERY_MS = 10 * 60 * 1000

/** Solo en el equipo del cliente, abierto con "Abrir LONC.bat". */
export const updatesEnabled = process.env.LONC_UPDATES === '1' && process.env.LONC_LAUNCHER === '1'

export interface Commit { hash: string, date: string, message: string }
export interface UpdateStatus {
  enabled: boolean
  current: Commit | null
  available: Commit[]
  checkedAt: string | null
  error: string | null
  busy: boolean
}

let last: { at: number, available: Commit[], error: string | null } | null = null
let checking: Promise<void> | null = null

async function git(args: string[], timeout = 30000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd: process.cwd(), timeout, windowsHide: true })
  return stdout.trim()
}

function parseLog(out: string): Commit[] {
  return out.split('\n').filter(Boolean).map((l) => {
    const [hash = '', date = '', ...msg] = l.split('\u001f')
    return { hash, date, message: msg.join('\u001f') }
  })
}

const LOG_FORMAT = '--format=%h%x1f%cI%x1f%s'

async function check(): Promise<void> {
  try {
    await git(['fetch', '--quiet', 'origin', BRANCH], 45000)
    const available = parseLog(await git(['log', LOG_FORMAT, `HEAD..origin/${BRANCH}`]))
    last = { at: Date.now(), available, error: null }
  } catch (e: any) {
    const msg = String(e?.stderr || e?.message || '')
    last = {
      at: Date.now(),
      available: last?.available ?? [],
      error: /could not read|Authentication|403|401/i.test(msg)
        ? 'El código de acceso a GitHub ya no sirve. Pide uno nuevo y vuelve a ejecutar "Instalar LONC.bat".'
        : 'No se pudo conectar para buscar actualizaciones (¿sin internet?).'
    }
  }
}

export function isBusy(): boolean {
  return batchBusy() || slowmoBusy() || porrismoBusy()
}

export async function getUpdateStatus(force = false, quick = false): Promise<UpdateStatus> {
  let current: Commit | null = null
  try { current = parseLog(await git(['log', '-1', LOG_FORMAT]))[0] ?? null } catch {}
  if (updatesEnabled && !quick && (force || !last || Date.now() - last.at > CHECK_EVERY_MS)) {
    checking ??= check().finally(() => { checking = null })
    await checking
  }
  return {
    enabled: updatesEnabled,
    current,
    available: updatesEnabled ? (last?.available ?? []) : [],
    checkedAt: last ? new Date(last.at).toISOString() : null,
    error: updatesEnabled ? (last?.error ?? null) : null,
    busy: isBusy()
  }
}

/** Cierra el servidor para que el lanzador instale la actualización y lo vuelva a abrir. */
export function requestUpdate(): void {
  holdBatch()
  setTimeout(() => process.exit(UPDATE_EXIT_CODE), 800)
}
