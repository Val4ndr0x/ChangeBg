import { listPrinters, readPrintSettings } from '../../utils/printImage'

/** Impresoras instaladas en este equipo y la elegida para el photo booth. */
export default defineEventHandler(async () => {
  const printers = await listPrinters().catch(() => [])
  return {
    platform: process.platform,
    printers,
    selected: readPrintSettings().printer,
    forcedByEnv: process.env.PRINT_PRINTER_NAME || null
  }
})
