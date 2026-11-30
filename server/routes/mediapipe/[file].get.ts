import path from 'node:path'
import { sendFileRange } from '../../utils/sendFileRange'

// Archivos de MediaPipe que usa el navegador para detectar poses (module Slow Motion).
// Se sirven desde este equipo para que funcione sin internet.
const WASM_DIR = path.resolve('node_modules/@mediapipe/tasks-vision/wasm')
const MODEL_DIR = path.resolve('server/models')

const FILES: Record<string, { dir: string, type: string }> = {
  'vision_wasm_internal.js': { dir: WASM_DIR, type: 'text/javascript' },
  'vision_wasm_internal.wasm': { dir: WASM_DIR, type: 'application/wasm' },
  'vision_wasm_nosimd_internal.js': { dir: WASM_DIR, type: 'text/javascript' },
  'vision_wasm_nosimd_internal.wasm': { dir: WASM_DIR, type: 'application/wasm' },
  'pose_landmarker_full.task': { dir: MODEL_DIR, type: 'application/octet-stream' }
}

export default defineEventHandler((event) => {
  const name = getRouterParam(event, 'file') ?? ''
  const entry = FILES[name]
  if (!entry) throw createError({ statusCode: 404 })
  setHeader(event, 'Cache-Control', 'public, max-age=86400')
  return sendFileRange(event, path.join(entry.dir, name), entry.type)
})
