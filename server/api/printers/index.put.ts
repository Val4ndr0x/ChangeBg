import { listPrinters, writePrintSettings } from '../../utils/printImage'

/** Guarda la impresora del photo booth (null = la predeterminada del sistema). */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ printer?: string | null }>(event)
  const printer = typeof body?.printer === 'string' && body.printer.trim() ? body.printer.trim() : null
  if (printer) {
    const names = (await listPrinters().catch(() => [])).map((p) => p.name)
    if (!names.includes(printer)) throw createError({ statusCode: 400, statusMessage: 'Esa impresora no está instalada en este equipo.' })
  }
  writePrintSettings({ printer })
  return { selected: printer }
})
