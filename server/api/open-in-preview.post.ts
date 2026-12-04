import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import path from 'node:path'
import { getOutputPath } from '../utils/tempFiles'
import { OUTPUT_DIR } from '../services/PrintQueue'

const execFileAsync = promisify(execFile)
const FILENAME_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i

// macOS: abre la foto en Vista Previa para imprimirla a mano.
async function openWithDefaultApp(filePath: string): Promise<void> {
  await execFileAsync('open', ['-a', 'Preview', filePath])
}

export default defineEventHandler(async (event) => {
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    throw createError({ statusCode: 400, statusMessage: 'Solo disponible en macOS o Windows' })
  }

  const body = await readBody<{ filename?: string }>(event)
  const filename = body?.filename

  if (!filename || !FILENAME_PATTERN.test(filename)) {
    throw createError({ statusCode: 400, statusMessage: 'Nombre de archivo inválido' })
  }

  const filePath = getOutputPath(filename)

  try {
    await fs.access(filePath)
  } catch {
    throw createError({ statusCode: 404, statusMessage: 'Imagen no encontrada' })
  }

  // Windows: imprime directo. Se copia a la carpeta de la cola de impresión
  // (public/output), que la imprime en orden en la impresora elegida.
  if (process.platform === 'win32') {
    try {
      await fs.mkdir(OUTPUT_DIR, { recursive: true })
      // Nombre único: permite reimprimir la misma foto.
      await fs.copyFile(filePath, path.join(OUTPUT_DIR, `${Date.now()}-${filename}`))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error desconocido'
      throw createError({ statusCode: 500, statusMessage: `No se pudo enviar a imprimir: ${message}` })
    }
    return { success: true, printed: true }
  }

  try {
    await openWithDefaultApp(filePath)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido'
    throw createError({ statusCode: 500, statusMessage: `No se pudo abrir el visor de imágenes: ${message}` })
  }

  return { success: true }
})
