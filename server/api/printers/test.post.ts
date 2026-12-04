import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { OUTPUT_DIR } from '../../services/PrintQueue'

/**
 * Hoja de prueba 10x15 (1800x1200 px a 300 ppp) con un borde para ver si la
 * impresora corta o deja márgenes. Pasa por la misma cola que las fotos.
 */
export default defineEventHandler(async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="1200">
    <rect width="1800" height="1200" fill="#ffffff"/>
    <rect x="12" y="12" width="1776" height="1176" fill="none" stroke="#e11d48" stroke-width="24"/>
    <rect x="90" y="90" width="1620" height="1020" fill="none" stroke="#111" stroke-width="4" stroke-dasharray="20 14"/>
    <text x="900" y="540" font-family="Arial, sans-serif" font-size="110" font-weight="700" text-anchor="middle" fill="#111">Prueba de impresión</text>
    <text x="900" y="680" font-family="Arial, sans-serif" font-size="56" text-anchor="middle" fill="#444">10 x 15 cm · el borde rojo debe tocar las orillas</text>
  </svg>`
  await fs.mkdir(OUTPUT_DIR, { recursive: true })
  const file = path.join(OUTPUT_DIR, `prueba-${Date.now()}.png`)
  await sharp(Buffer.from(svg)).png().toFile(file)
  return { success: true }
})
