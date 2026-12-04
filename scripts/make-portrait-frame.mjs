// Crea la versión vertical (10x15 de pie, 1600x2400) del marco original horizontal
// public/frames/frame.png reacomodando sus piezas, sin deformarlas:
//   - costados: la franja izquierda y la derecha del marco (estrellas, siluetas, bordes)
//   - arriba al centro: el logo LPC
//   - abajo al centro: la barra «Síguenos / La Oveja Negra Creativa»
// Uso: node scripts/make-portrait-frame.mjs
import sharp from 'sharp'
import path from 'node:path'

const SRC = path.resolve('public/frames/frame.png')
const OUT = path.resolve('public/frames/frame-portrait.png')

const W = 1600
const H = 2400
const SIDE = W / 2 // ancho de cada costado tomado del marco original

const src = sharp(SRC)
const { width: sw, height: sh } = await src.metadata()
if (sh !== H) throw new Error(`Se esperaba un marco de ${H}px de alto (es de ${sh}px)`)

const crop = (left, top, width, height) =>
  sharp(SRC).extract({ left, top, width, height }).png().toBuffer()

// Piezas del original (coordenadas en el PNG de 3579x2400).
const leftSide = await crop(0, 0, SIDE, H)
const rightSide = await crop(sw - SIDE, 0, SIDE, H)
const logoBox = { left: 1520, top: 30, width: 540, height: 530 }
const logo = await crop(logoBox.left, logoBox.top, logoBox.width, logoBox.height)
const barBox = { left: 1100, top: 2010, width: 1490, height: 330 }
const barWidth = 1060
const bar = await sharp(SRC).extract(barBox).resize({ width: barWidth }).png().toBuffer()
const barHeight = Math.round((barBox.height / barBox.width) * barWidth)

await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([
    { input: leftSide, left: 0, top: 0 },
    { input: rightSide, left: SIDE, top: 0 },
    { input: logo, left: Math.round((W - logoBox.width) / 2), top: logoBox.top },
    { input: bar, left: Math.round((W - barWidth) / 2), top: H - barHeight - 60 }
  ])
  .png({ compressionLevel: 9 })
  .toFile(OUT)

console.log(`✓ ${path.relative(process.cwd(), OUT)} (${W}x${H})`)
