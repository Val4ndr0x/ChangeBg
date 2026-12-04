// Genera 5 marcos verticales (10x15 de pie, 1600x2400, ventana de foto transparente)
// basados en los diseños de marcos-variantes/, con los logos de
// logos2026diciembreLiga/ (IDERF + LPC) y su paleta de colores.
// Uso: node scripts/make-liga-dic2026-frames.mjs
import sharp from 'sharp'
import path from 'node:path'
import fs from 'node:fs/promises'

const W = 1600
const H = 2400
const OUT_DIR = path.resolve('marcos-variantes/liga-diciembre-2026')
const LOGOS = path.resolve('logos2026diciembreLiga/png')

// Paleta tomada de los logos IDERF + LPC
const C = {
  green: '#00A650', // anillo IDERF
  dgreen: '#0C8241', // hoja verde IDERF
  yellow: '#FFE500',
  blue: '#0057A8', // azul IDERF
  cyan: '#00AEEF', // "L" de LPC
  red: '#E4202A',
  navy: '#1E2A4A', // anillo LPC
  night: '#0A1630',
  white: '#FFFFFF'
}
const FONT = "font-family=\"'Arial Black', 'Montserrat', Arial, sans-serif\" font-weight=\"900\""

await fs.mkdir(OUT_DIR, { recursive: true })

// ---------- piezas ----------
const logo = (file, size) =>
  sharp(path.join(LOGOS, file)).resize({ width: size, height: size, fit: 'inside' }).png().toBuffer()
const logoMeta = async (buf) => (await sharp(buf).metadata())

// Barra «Síguenos / La Oveja Negra Creativa» recortada del marco vertical existente,
// con las esquinas redondeadas transparentes.
const BAR_SRC = path.resolve('marcos-variantes/5-vertical-tricolor.png')
const BAR_BOX = { left: 126, top: 2016, width: 1348, height: 358 }
async function siguenosBar(width) {
  const mask = Buffer.from(
    `<svg width="${BAR_BOX.width}" height="${BAR_BOX.height}"><rect x="0" y="0" width="${BAR_BOX.width}" height="${BAR_BOX.height}" rx="66" fill="#fff"/></svg>`
  )
  const raw = await sharp(BAR_SRC)
    .extract(BAR_BOX)
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer()
  const buf = await sharp(raw).resize({ width }).png().toBuffer()
  const { height } = await sharp(buf).metadata()
  return { buf, width, height }
}

function starPath(cx, cy, r, rot = -90) {
  const pts = []
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 === 0 ? r : r * 0.45
    const a = ((rot + i * 36) * Math.PI) / 180
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`)
  }
  return pts.join(' ')
}
const star = (cx, cy, r, fill, stroke = '#fff', sw = r * 0.14, rot = -90) =>
  `<polygon points="${starPath(cx, cy, r, rot)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`

// Estrellas pequeñas pseudoaleatorias (deterministas)
function sky(n, seed, colors, avoid) {
  let s = seed
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280)
  let out = ''
  for (let i = 0; i < n; i++) {
    const x = rnd() * W
    const y = rnd() * H
    if (avoid && x > avoid.x && x < avoid.x + avoid.w && y > avoid.y && y < avoid.y + avoid.h) continue
    const r = 4 + rnd() * 12
    const c = colors[Math.floor(rnd() * colors.length)]
    out += `<polygon points="${starPath(x, y, r, -90 + rnd() * 40)}" fill="${c}" opacity="${(0.45 + rnd() * 0.55).toFixed(2)}"/>`
  }
  return out
}

// Hueco transparente: se dibuja el fondo con una máscara que excluye la ventana.
const holeMask = (win) => `
  <mask id="hole">
    <rect width="${W}" height="${H}" fill="#fff"/>
    <rect x="${win.x}" y="${win.y}" width="${win.w}" height="${win.h}" rx="${win.r}" fill="#000"/>
  </mask>`

const four = [C.green, C.yellow, C.blue, C.red]

async function render(name, svg, overlays) {
  const file = path.join(OUT_DIR, name)
  await sharp(Buffer.from(svg))
    .composite(overlays)
    .png({ compressionLevel: 9 })
    .toFile(file)
  console.log(`✓ ${path.relative(process.cwd(), file)}`)
}

// ---------- 1. Clásico Liga ----------
{
  const win = { x: 90, y: 520, w: 1420, h: 1460, r: 44 }
  const iderf = await logo('iderf-circulo.png', 330)
  const lpc = await logo('lpc-circulo.png', 330)
  const bar = await siguenosBar(1100)
  const seg = W / 4
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>${holeMask(win)}
      <linearGradient id="bd" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${C.green}"/><stop offset="0.33" stop-color="${C.yellow}"/>
        <stop offset="0.66" stop-color="${C.blue}"/><stop offset="1" stop-color="${C.red}"/>
      </linearGradient>
    </defs>
    <g mask="url(#hole)">
      <rect width="${W}" height="${H}" fill="${C.night}"/>
      ${sky(70, 7, [C.yellow, C.green, C.cyan, '#ffffff'], win)}
      ${four.map((c, i) => `<rect x="${i * seg}" y="0" width="${seg}" height="22" fill="${c}"/><rect x="${i * seg}" y="${H - 22}" width="${seg}" height="22" fill="${c}"/>`).join('')}
    </g>
    <rect x="${win.x - 8}" y="${win.y - 8}" width="${win.w + 16}" height="${win.h + 16}" rx="${win.r + 8}" fill="none" stroke="url(#bd)" stroke-width="16"/>
    <text x="800" y="250" text-anchor="middle" ${FONT} font-size="74" fill="#fff" letter-spacing="3">TEMPORADA</text>
    <text x="800" y="345" text-anchor="middle" ${FONT} font-size="92" fill="${C.yellow}" letter-spacing="2">DIC 2026</text>
    <text x="800" y="420" text-anchor="middle" ${FONT} font-size="40" fill="${C.green}" letter-spacing="10">CUNDINAMARCA</text>
    ${star(135, 2140, 66, C.yellow)}${star(110, 2290, 32, C.green)}
    ${star(1465, 2140, 66, C.red)}${star(1490, 2290, 32, C.cyan)}
  </svg>`
  await render('1-clasico-liga.png', svg, [
    { input: iderf, left: 80, top: 80 },
    { input: lpc, left: W - 80 - 330, top: 80 },
    { input: bar.buf, left: Math.round((W - bar.width) / 2), top: H - bar.height - 70 }
  ])
}

// ---------- 2. Energía (rayas diagonales) ----------
{
  const win = { x: 90, y: 90, w: 1420, h: 1700, r: 36 }
  const lpc = await logo('lpc-circulo.png', 300)
  const iderf = await logo('iderf-circulo.png', 300)
  const bar = await siguenosBar(1040)
  const stripeW = 90
  let stripes = ''
  for (let i = -30; i < 60; i++) {
    stripes += `<rect x="${i * stripeW}" y="-400" width="${stripeW}" height="${H + 800}" fill="${four[((i % 4) + 4) % 4]}"/>`
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>${holeMask(win)}</defs>
    <g mask="url(#hole)">
      <g transform="rotate(35 800 1200)">${stripes}</g>
      <rect x="0" y="1880" width="${W}" height="${H - 1880}" fill="#050505"/>
      ${four.map((c, i) => `<rect x="${i * (W / 4)}" y="1866" width="${W / 4}" height="14" fill="${c}"/>`).join('')}
    </g>
    <rect x="${win.x - 12}" y="${win.y - 12}" width="${win.w + 24}" height="${win.h + 24}" rx="${win.r + 12}" fill="none" stroke="#050505" stroke-width="24"/>
    <text x="800" y="1975" text-anchor="middle" ${FONT} font-style="italic" font-size="64" fill="${C.yellow}">¡VIVE EL <tspan fill="#fff">MOMENTO!</tspan></text>
  </svg>`
  await render('2-energia-liga.png', svg, [
    { input: iderf, left: 30, top: 1640 },
    { input: lpc, left: W - 30 - 300, top: 1640 },
    { input: bar.buf, left: Math.round((W - bar.width) / 2), top: H - bar.height - 30 }
  ])
}

// ---------- 3. Polaroid ----------
{
  const win = { x: 70, y: 70, w: 1460, h: 1800, r: 14 }
  const iderfH = await sharp(path.join(LOGOS, 'iderf-horizontal.png')).resize({ height: 190 }).png().toBuffer()
  const iderfHW = (await logoMeta(iderfH)).width
  const lpc = await logo('lpc-circulo.png', 240)
  const bar = await siguenosBar(720)
  const seg = win.w / 4
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>${holeMask(win)}</defs>
    <g mask="url(#hole)"><rect width="${W}" height="${H}" fill="#F8F8F4"/></g>
    ${four.map((c, i) => `<rect x="${win.x + i * seg}" y="1896" width="${seg}" height="14" fill="${c}"/>`).join('')}
    <text x="${win.x}" y="2335" ${FONT} font-size="44" fill="${C.navy}">Liga de Porrismo de Cundinamarca</text>
    <text x="${win.x + win.w}" y="2335" text-anchor="end" ${FONT} font-style="italic" font-size="44" fill="${C.dgreen}">Diciembre 2026</text>
  </svg>`
  await render('3-polaroid-liga.png', svg, [
    { input: lpc, left: win.x, top: 1950 },
    { input: iderfH, left: win.x + 260, top: 1975 },
    { input: bar.buf, left: win.x + win.w - bar.width, top: 1975 }
  ])
}

// ---------- 4. Noche de estrellas (neón verde) ----------
{
  const win = { x: 120, y: 420, w: 1360, h: 1560, r: 50 }
  const lpc = await logo('lpc-circulo.png', 330)
  const iderf = await logo('iderf-circulo.png', 300)
  const bar = await siguenosBar(980)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>${holeMask(win)}
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#14306A"/><stop offset="1" stop-color="#030812"/>
      </linearGradient>
      <filter id="glow" x="-10%" y="-10%" width="120%" height="120%">
        <feGaussianBlur stdDeviation="14" result="b"/>
        <feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
    </defs>
    <g mask="url(#hole)">
      <rect width="${W}" height="${H}" fill="url(#sky)"/>
      ${sky(180, 42, ['#ffffff', C.yellow, C.cyan, C.green, '#ffffff'], win)}
      <rect x="${win.x}" y="${win.y}" width="${win.w}" height="${win.h}" rx="${win.r}" fill="none" stroke="${C.green}" stroke-width="16" filter="url(#glow)"/>
    </g>
    <rect x="${win.x}" y="${win.y}" width="${win.w}" height="${win.h}" rx="${win.r}" fill="none" stroke="#B9FFD6" stroke-width="5"/>
    <text x="800" y="200" text-anchor="middle" ${FONT} font-style="italic" font-size="78" fill="#fff">¡VIVE EL</text>
    <text x="800" y="300" text-anchor="middle" ${FONT} font-style="italic" font-size="96" fill="${C.yellow}">MOMENTO!</text>
    <text x="1545" y="1200" text-anchor="middle" ${FONT} font-size="46" fill="${C.green}" letter-spacing="10" transform="rotate(90 1545 1200)">FUSAGASUGÁ</text>
    <text x="55" y="1200" text-anchor="middle" ${FONT} font-size="46" fill="${C.yellow}" letter-spacing="10" transform="rotate(-90 55 1200)">CUNDINAMARCA</text>
    ${star(130, 2200, 62, C.yellow)}${star(1470, 2200, 62, C.red)}${star(1390, 2300, 30, C.cyan)}${star(210, 2300, 30, C.green)}
  </svg>`
  await render('4-noche-de-estrellas-liga.png', svg, [
    { input: lpc, left: 40, top: 40 },
    { input: iderf, left: W - 40 - 300, top: 55 },
    { input: bar.buf, left: Math.round((W - bar.width) / 2), top: H - bar.height - 50 }
  ])
}

// ---------- 5. Vertical tetracolor ----------
{
  const win = { x: 100, y: 450, w: 1400, h: 1430, r: 46 }
  const lpc = await logo('lpc-circulo.png', 400)
  const iderf = await logo('iderf-circulo.png', 260)
  const bar = await siguenosBar(1340)
  const side = 56
  const seg = H / 4
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>${holeMask(win)}</defs>
    <g mask="url(#hole)">
      <rect width="${W}" height="${H}" fill="${C.night}"/>
      ${four.map((c, i) => `<rect x="0" y="${i * seg}" width="${side}" height="${seg}" fill="${c}"/><rect x="${W - side}" y="${i * seg}" width="${side}" height="${seg}" fill="${c}"/>`).join('')}
    </g>
    <rect x="${win.x - 6}" y="${win.y - 6}" width="${win.w + 12}" height="${win.h + 12}" rx="${win.r + 6}" fill="none" stroke="#fff" stroke-width="12"/>
    ${star(250, 190, 70, C.yellow)}${star(1350, 190, 70, C.red)}${star(170, 330, 34, C.green)}${star(1430, 330, 34, C.cyan)}
    <text x="800" y="1990" text-anchor="middle" ${FONT} font-style="italic" font-size="84" fill="${C.yellow}">¡VIVE EL <tspan fill="#fff">MOMENTO!</tspan></text>
  </svg>`
  await render('5-vertical-tetracolor-liga.png', svg, [
    { input: lpc, left: 480, top: 30 },
    { input: iderf, left: 900, top: 120 },
    { input: bar.buf, left: Math.round((W - bar.width) / 2), top: H - bar.height - 30 }
  ])
}
