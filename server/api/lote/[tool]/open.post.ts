import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import { getRunner } from '../../../services/BatchService'

// Abre la carpeta de entrada o de salida del lote en el Explorador / Finder.
export default defineEventHandler(async (event) => {
  const runner = await getRunner(getRouterParam(event, 'tool') ?? '')
  if (!runner) throw createError({ statusCode: 404, statusMessage: 'Herramienta desconocida' })
  const body = await readBody<{ which?: string }>(event)
  const dir = body?.which === 'output' ? runner.outputDir : runner.inputDir
  await fs.mkdir(dir, { recursive: true })
  const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  spawn(cmd, [dir], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
  return { ok: true }
})
