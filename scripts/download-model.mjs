import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const MODEL_DIR = resolve(__dirname, '..', 'server', 'models')

const MODELS = [
  {
    name: 'BiRefNet (recorte de persona)',
    file: 'birefnet.onnx',
    url: 'https://github.com/ZhengPeng7/BiRefNet/releases/download/v1/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx'
  },
  {
    name: 'MODNet (recorte ligero, modo para PCs modestos)',
    file: 'modnet.onnx',
    url: 'https://huggingface.co/Xenova/modnet/resolve/main/onnx/model.onnx'
  },
  {
    name: 'YuNet (detección de rostro)',
    file: 'face_detection_yunet.onnx',
    url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx'
  },
  {
    name: 'MediaPipe Pose (poses de cuerpo entero, Slow Motion)',
    file: 'pose_landmarker_full.task',
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task'
  }
]

async function downloadModel(model) {
  const MODEL_PATH = resolve(MODEL_DIR, model.file)

  console.log(`\nDownloading ${model.name}...`)
  console.log(`URL: ${model.url}`)
  console.log(`Destination: ${MODEL_PATH}`)

  const response = await fetch(model.url)

  if (!response.ok) {
    throw new Error(`Download failed (HTTP ${response.status})`)
  }

  const total = Number(response.headers.get('content-length') ?? 0)
  let downloaded = 0
  let lastLog = 0

  const reader = response.body.getReader()
  const chunks = []

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    downloaded += value.length

    const pct = total ? Math.round((downloaded / total) * 100) : 0
    const now = Date.now()
    if (now - lastLog > 2000) {
      const mb = (downloaded / 1024 / 1024).toFixed(1)
      const totalMB = total ? (total / 1024 / 1024).toFixed(1) : '?'
      console.log(`  ${mb}MB / ${totalMB}MB (${pct}%)`)
      lastLog = now
    }
  }

  const buffer = Buffer.concat(chunks)
  writeFileSync(MODEL_PATH, buffer)

  const totalMB = (buffer.length / 1024 / 1024).toFixed(1)
  console.log(`✓ ${model.name} downloaded: ${totalMB}MB`)
}

async function main() {
  mkdirSync(MODEL_DIR, { recursive: true })

  for (const model of MODELS) {
    await downloadModel(model)
  }

  console.log('\n✓ All models downloaded')
}

main().catch((err) => {
  console.error('Failed to download model:', err.message)
  process.exit(1)
})
