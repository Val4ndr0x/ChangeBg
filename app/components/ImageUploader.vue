<template>
  <div
    class="relative flex flex-col items-center justify-center w-full min-h-[320px] rounded-3xl border-2 border-dashed transition-colors cursor-pointer"
    :class="[
      isDragOver
        ? 'border-brand-primary bg-brand-primary/5 ring-4 ring-brand-primary/10'
        : hasError
          ? 'border-brand-accent bg-brand-accent/5'
          : 'border-brand-secondary/40 hover:border-brand-secondary bg-brand-surface/50'
    ]"
    @dragover.prevent="isDragOver = true"
    @dragleave.prevent="isDragOver = false"
    @drop.prevent="onDrop"
    @click="openFilePicker"
  >
    <input
      ref="fileInput"
      type="file"
      accept="image/png,image/jpeg,image/webp"
      class="hidden"
      @change="onFileSelected"
    />

    <template v-if="!previewUrl && !isCameraActive">
      <div class="flex flex-col items-center gap-4 p-8 text-center">
        <div class="relative w-16 h-16 rounded-full bg-brand-bg flex items-center justify-center ring-2 ring-brand-secondary/40">
          <svg class="w-7 h-7 text-brand-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
          <span class="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-brand-secondary ring-2 ring-brand-bg" />
        </div>
        <div>
          <p class="font-display text-lg font-bold text-white"><BrandText k="uploaderTitle" /></p>
          <p class="mt-1 text-sm text-zinc-400"><BrandText k="uploaderSubtitle" /></p>
        </div>
        <div class="orient-toggle" role="group" aria-label="Formato de la foto" @click.stop>
          <button
            v-for="o in ORIENTATIONS"
            :key="o.value"
            type="button"
            class="orient-btn"
            :class="currentOrientation === o.value ? 'orient-on' : ''"
            :aria-pressed="currentOrientation === o.value"
            :disabled="isCountingDown || isShooting"
            @click.stop="chooseOrientation(o.value)"
          >
            <span class="orient-icon" :class="o.value === 'landscape' ? 'w-5 h-3.5' : 'w-3.5 h-5'" aria-hidden="true" />
            {{ o.label }}
          </button>
        </div>
        <button
          type="button"
          class="inline-flex items-center gap-2 btn-primary rounded-xl bg-brand-primary px-6 py-3 font-display font-bold text-brand-bg shadow-lg shadow-brand-primary/20 transition hover:brightness-105"
          :disabled="disabled"
          @click.stop="startCamera"
        >
          <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
            <path d="M12 1l2.6 8.4L23 12l-8.4 2.6L12 23l-2.6-8.4L1 12l8.4-2.6z" />
          </svg>
          <BrandText k="cameraButton" />
        </button>
        <p v-if="cameraError" class="text-sm font-medium text-brand-accent">{{ cameraError }}</p>
        <p class="text-xs text-zinc-500"><BrandText k="uploadHint" /></p>
      </div>
    </template>

    <div v-else-if="isCameraActive" class="relative w-full p-4" @click.stop @dragover.prevent @drop.prevent>
      <div class="mb-3 flex flex-col items-center gap-1">
        <div class="orient-toggle" role="group" aria-label="Formato de la foto" @click.stop>
          <button
            v-for="o in ORIENTATIONS"
            :key="o.value"
            type="button"
            class="orient-btn"
            :class="currentOrientation === o.value ? 'orient-on' : ''"
            :aria-pressed="currentOrientation === o.value"
            :disabled="isCountingDown || isShooting"
            @click.stop="chooseOrientation(o.value)"
          >
            <span class="orient-icon" :class="o.value === 'landscape' ? 'w-5 h-3.5' : 'w-3.5 h-5'" aria-hidden="true" />
            {{ o.label }}
          </button>
        </div>
        <div class="mt-1 flex gap-2">
          <button type="button" class="cam-tool" :disabled="isCountingDown || isShooting" title="Girar la imagen 90°" @click.stop="rotateCamera">
            <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h5M20 20v-5h-5M5.6 15A7 7 0 0018.4 17M18.4 9A7 7 0 005.6 7" /></svg>
            Girar{{ camTransform.rotation ? ` (${camTransform.rotation}°)` : '' }}
          </button>
          <button
            type="button" class="cam-tool" :class="camTransform.mirror ? 'cam-tool-on' : ''"
            :aria-pressed="camTransform.mirror" :disabled="isCountingDown || isShooting"
            title="Voltear la imagen (espejo)" @click.stop="toggleMirror"
          >
            <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3v18M8 7L3 12l5 5V7zM16 7l5 5-5 5V7z" /></svg>
            Espejo
          </button>
        </div>
        <p v-if="!hasFrameForOrientation" class="text-xs text-zinc-500">Este evento no tiene marco {{ currentOrientation === 'portrait' ? 'vertical' : 'horizontal' }}: la foto saldrá sin marco.</p>
      </div>
      <div
        class="relative mx-auto w-full overflow-hidden rounded-2xl bg-black ring-1 ring-brand-secondary/30"
        :style="videoContainerStyle"
      >
        <!-- Canon por WiFi: vista en vivo MJPEG desde el servidor -->
        <img
          v-if="canonLiveUrl"
          ref="liveRef"
          :src="canonLiveUrl"
          alt="Vista en vivo de la cámara"
          class="block w-full h-full object-contain"
          :class="videoDims ? '' : 'min-h-[240px]'"
          :style="mediaStyle"
          @load="onLiveLoaded"
          @error="onLiveError"
        >
        <video
          v-else
          ref="videoRef"
          autoplay
          playsinline
          :muted="true"
          class="block w-full h-full object-contain"
          :style="mediaStyle"
          @loadedmetadata="onVideoLoaded"
        />
        <div
          v-if="canonLiveUrl && !videoDims"
          class="absolute inset-0 flex items-center justify-center text-sm text-zinc-400 pointer-events-none"
        >
          Conectando con la cámara…
        </div>
        <div
          v-if="isShooting"
          class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-brand-bg/70 backdrop-blur-sm pointer-events-none"
        >
          <span class="h-10 w-10 animate-spin rounded-full border-4 border-brand-primary/30 border-t-brand-primary" aria-hidden="true" />
          <span class="text-sm font-medium text-white">Recibiendo la foto de la cámara…</span>
        </div>
        <div v-if="videoDims" class="absolute inset-0 pointer-events-none">
          <div
            class="absolute border-2 border-brand-primary rounded-xl guide-mask"
            :style="guideStyle"
          />
        </div>

        <div
          v-if="countdown !== null"
          class="absolute inset-0 flex items-center justify-center bg-brand-bg/60 backdrop-blur-sm pointer-events-none"
        >
          <span class="font-display text-8xl font-black text-brand-primary drop-shadow-lg">{{ countdown }}</span>
        </div>
      </div>

      <p v-if="canonLiveUrl && !cameraError" class="mt-3 text-center text-xs text-zinc-500">
        También puedes disparar con el botón de la cámara.
      </p>
      <p v-if="cameraError" class="mt-3 text-sm font-medium text-brand-accent text-center">{{ cameraError }}</p>

      <div class="mt-4 flex items-center justify-center gap-3">
        <button
          type="button"
          class="inline-flex items-center gap-2 rounded-xl bg-brand-bg px-6 py-2.5 text-sm font-bold text-zinc-300 ring-1 ring-zinc-600 transition hover:text-white"
          @click="stopCamera"
        >
          Cancelar
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-2 btn-primary rounded-xl bg-brand-primary px-8 py-2.5 font-display font-bold text-brand-bg shadow-lg shadow-brand-primary/20 transition hover:brightness-105"
          :disabled="isCountingDown || isShooting || !videoDims"
          @click="capturePhoto"
        >
          <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
            <path d="M12 1l2.6 8.4L23 12l-8.4 2.6L12 23l-2.6-8.4L1 12l8.4-2.6z" />
          </svg>
          <BrandText k="shutterButton" />
        </button>
      </div>
    </div>

    <div v-else class="relative w-full h-full p-4">
      <img
        :src="previewUrl"
        alt="Tu foto"
        class="w-full max-h-[400px] object-contain rounded-xl"
      />
      <button
        type="button"
        class="absolute top-6 right-6 w-8 h-8 rounded-full bg-brand-bg/90 flex items-center justify-center text-brand-accent hover:bg-brand-bg ring-1 ring-brand-accent/40 transition-colors"
        :disabled="disabled"
        @click.stop="resetImage"
      >
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>

    <div
      v-if="hasError"
      class="absolute bottom-0 left-0 right-0 px-4 py-3 bg-brand-accent/10 border-t border-brand-accent/25 rounded-b-3xl"
    >
      <p class="text-sm font-medium text-brand-accent">{{ errorMessage }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
const props = defineProps<{
  previewUrl: string | null
  errorMessage: string | null
  disabled: boolean
}>()

const emit = defineEmits<{
  fileSelected: [file: File]
  reset: []
}>()

const { texts: t, brand } = useBranding()

const fileInput = ref<HTMLInputElement | null>(null)
const isDragOver = ref(false)
const hasError = computed(() => props.errorMessage !== null)

const videoRef = ref<HTMLVideoElement | null>(null)
const streamRef = ref<MediaStream | null>(null)
const isCameraActive = ref(false)
const cameraError = ref<string | null>(null)
const videoDims = ref<{ vw: number; vh: number } | null>(null)
const countdown = ref<number | null>(null)
let countdownTimer: ReturnType<typeof setInterval> | null = null

const isCountingDown = computed(() => countdown.value !== null)

// Cámara elegida en Photo Booth: webcam/USB o Canon EOS R50 por WiFi (CCAPI).
const { source: cameraSource, canonQuery } = useCameraSource()
const liveRef = ref<HTMLImageElement | null>(null)
const canonLiveUrl = ref<string | null>(null)
const isShooting = ref(false)
let liveDimsTimer: ReturnType<typeof setInterval> | null = null
/** Lado mayor máximo de la foto de la Canon (24 MP es demasiado para procesar e imprimir 10x15). */
const CANON_MAX_SIDE = 3000

const FALLBACK_FRAME_RATIO = 3 / 4
const ORIENTATIONS = [
  { value: 'landscape', label: 'Horizontal' },
  { value: 'portrait', label: 'Vertical' }
] as const
const frameRatio = ref(FALLBACK_FRAME_RATIO)

// Horizontal / vertical: cambia la guía de la cámara, el recorte y el marco final.
const { orientation: chosenOrientation, setOrientation } = usePhotoOrientation()
/** Formato que se está usando (el elegido, o el del marco del evento si no se eligió). */
const currentOrientation = ref<'landscape' | 'portrait'>('landscape')
const hasFrameForOrientation = ref(true)

async function loadFrameRatio() {
  try {
    const q = chosenOrientation.value ? `?orientation=${chosenOrientation.value}` : ''
    const info = await $fetch<{ aspectRatio: number, orientation: 'landscape' | 'portrait', hasFrame: boolean }>(`/api/frame-info${q}`)
    if (info?.aspectRatio > 0) frameRatio.value = info.aspectRatio
    if (info?.orientation) currentOrientation.value = info.orientation
    hasFrameForOrientation.value = info?.hasFrame !== false
  } catch {
    frameRatio.value = FALLBACK_FRAME_RATIO
  }
}

function chooseOrientation(o: 'landscape' | 'portrait') {
  if (countdown.value !== null || isShooting.value) return
  setOrientation(o)
}

// Se recarga cuando se sube o cambia el marco (ver FrameManager.vue) o el formato.
const frameVersion = useState('frame-version', () => 0)
watch(frameVersion, loadFrameRatio)
watch(chosenOrientation, loadFrameRatio)
onMounted(loadFrameRatio)

// Giro / espejo de la cámara (si está montada de lado o al revés).
const { transform: camTransform, rotate: rotateCamera, toggleMirror } = useCameraTransform()
const sideways = computed(() => camTransform.value.rotation === 90 || camTransform.value.rotation === 270)

/** Tamaño de la imagen ya girada (lo que se ve y lo que se guarda). */
const viewDims = computed(() => {
  if (!videoDims.value) return null
  const { vw, vh } = videoDims.value
  return sideways.value ? { vw: vh, vh: vw } : { vw, vh }
})

/** Estilo del <video>/<img> para mostrarlo girado/espejado dentro del recuadro. */
const mediaStyle = computed(() => {
  const { rotation, mirror } = camTransform.value
  const flip = mirror ? 'scaleX(-1) ' : ''
  if (!videoDims.value || !sideways.value) {
    return rotation || mirror ? { transform: `${flip}rotate(${rotation}deg)` } : {}
  }
  const { vw, vh } = videoDims.value
  return {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: `${(vw / vh) * 100}%`,
    height: `${(vh / vw) * 100}%`,
    // Tailwind pone max-width:100% a <video>/<img>: sin esto la caja queda cuadrada
    // y la imagen girada se ve chiquita con bordes negros.
    maxWidth: 'none',
    maxHeight: 'none',
    transform: `translate(-50%, -50%) ${flip}rotate(${rotation}deg)`
  }
})

/** Dibuja la imagen de la cámara ya girada/espejada en un canvas del tamaño final. */
function drawTransformed(source: CanvasImageSource, sw: number, sh: number): HTMLCanvasElement {
  const { rotation, mirror } = camTransform.value
  const swap = rotation === 90 || rotation === 270
  const canvas = document.createElement('canvas')
  canvas.width = swap ? sh : sw
  canvas.height = swap ? sw : sh
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.translate(canvas.width / 2, canvas.height / 2)
  if (mirror) ctx.scale(-1, 1)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.drawImage(source, -sw / 2, -sh / 2, sw, sh)
  return canvas
}

const videoContainerStyle = computed(() => {
  if (!viewDims.value) return {}
  const { vw, vh } = viewDims.value
  return {
    aspectRatio: `${vw} / ${vh}`,
    maxHeight: '420px',
    maxWidth: `${Math.round(420 * (vw / vh))}px`
  }
})

const guideStyle = computed(() => {
  if (!viewDims.value) return {}
  const { vw, vh } = viewDims.value
  const a = vw / vh
  const target = frameRatio.value

  if (a >= target) {
    const w = (target / a) * 100
    const left = (100 - w) / 2
    return { left: `${left}%`, width: `${w}%`, top: '0%', height: '100%' }
  }

  const h = (a / target) * 100
  const top = (100 - h) / 2
  return { top: `${top}%`, height: `${h}%`, left: '0%', width: '100%' }
})

function openFilePicker() {
  if (props.disabled || isCameraActive.value) return
  fileInput.value?.click()
}

function onDrop(event: DragEvent) {
  isDragOver.value = false
  if (props.disabled || isCameraActive.value) return
  const file = event.dataTransfer?.files?.[0]
  if (file) emit('fileSelected', file)
}

function onFileSelected(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (file) {
    emit('fileSelected', file)
    target.value = ''
  }
}

function resetImage() {
  emit('reset')
}

function startCanon(ip: string) {
  if (!ip.trim()) {
    cameraError.value = 'Falta la IP de la Canon. Configúrala en Photo Booth › Cámara.'
    return
  }
  cameraError.value = null
  videoDims.value = null
  isCameraActive.value = true
  canonLiveUrl.value = `/api/camera/canon/liveview?${canonQuery(ip)}&t=${Date.now()}`
  // Con MJPEG, algunos navegadores no disparan «load»: se revisa el tamaño del primer cuadro.
  if (liveDimsTimer) clearInterval(liveDimsTimer)
  liveDimsTimer = setInterval(onLiveLoaded, 250)
  listenCanonShutter(ip)
}

/**
 * Mientras se ve la Canon, si alguien presiona el disparador de la propia cámara,
 * la foto llega aquí y sigue el mismo camino que la del botón «Tomar foto».
 */
let shutterAbort: AbortController | null = null
async function listenCanonShutter(ip: string) {
  shutterAbort?.abort()
  const ctrl = new AbortController()
  shutterAbort = ctrl
  while (!ctrl.signal.aborted && canonLiveUrl.value) {
    try {
      const res = await fetch(`/api/camera/canon/shot?${canonQuery(ip)}`, { signal: ctrl.signal, cache: 'no-store' })
      if (ctrl.signal.aborted) break
      if (res.status === 200) {
        const blob = await res.blob()
        // Si la app está disparando o en cuenta regresiva, esa foto ya la maneja captureCanon.
        if (!isShooting.value && countdown.value === null) {
          await processCanonPhoto(blob)
          break
        }
      } else if (res.status !== 204) {
        await new Promise((r) => setTimeout(r, 3000))
      }
    } catch {
      if (ctrl.signal.aborted) break
      await new Promise((r) => setTimeout(r, 3000))
    }
  }
}

function onLiveLoaded() {
  const img = liveRef.value
  if (img && img.naturalWidth > 0) {
    videoDims.value = { vw: img.naturalWidth, vh: img.naturalHeight }
    if (liveDimsTimer) clearInterval(liveDimsTimer)
    liveDimsTimer = null
  }
}

function onLiveError() {
  if (isShooting.value || !canonLiveUrl.value) return
  cameraError.value = 'Se perdió la vista en vivo de la Canon. Revisa que siga encendida y conectada al WiFi.'
}

async function startCamera() {
  if (props.disabled) return

  if (cameraSource.value.kind === 'canon') {
    startCanon(cameraSource.value.ip)
    return
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    cameraError.value = 'Tu navegador no permite acceso a la cámara.'
    return
  }

  const deviceId = cameraSource.value.kind === 'webcam' ? cameraSource.value.deviceId : null
  try {
    // Reusa la cámara si sigue abierta (ver useWebcamStream.ts): evita la pantalla negra.
    streamRef.value = await acquireWebcam(deviceId)

    isCameraActive.value = true
    cameraError.value = null
    videoDims.value = null

    await nextTick()
    if (videoRef.value) {
      videoRef.value.srcObject = streamRef.value
    }
  } catch {
    cameraError.value = 'No se pudo acceder a la cámara. Verifica los permisos del navegador.'
  }
}

function onVideoLoaded() {
  const video = videoRef.value
  if (video && video.videoWidth > 0) {
    videoDims.value = { vw: video.videoWidth, vh: video.videoHeight }
  }
}

function capturePhoto() {
  if (countdown.value !== null) return
  const seconds = brand.value.countdown
  if (seconds <= 0) {
    doCapturePhoto()
    return
  }
  countdown.value = seconds
  countdownTimer = setInterval(() => {
    if (countdown.value === null) return
    if (countdown.value <= 1) {
      if (countdownTimer) clearInterval(countdownTimer)
      countdownTimer = null
      countdown.value = null
      doCapturePhoto()
    } else {
      countdown.value -= 1
    }
  }, 1000)
}

/** Recorta al centro con la proporción del marco (y opcionalmente reduce el tamaño). */
function cropToFrame(vw: number, vh: number, maxSide = Infinity) {
  const target = frameRatio.value
  let cropX = 0
  let cropY = 0
  let cropW = vw
  let cropH = vh
  if (vw / vh >= target) {
    cropW = Math.round(vh * target)
    cropX = Math.round((vw - cropW) / 2)
  } else {
    cropH = Math.round(vw / target)
    cropY = Math.round((vh - cropH) / 2)
  }
  const scale = Math.min(1, maxSide / Math.max(cropW, cropH))
  return { cropX, cropY, cropW, cropH, outW: Math.round(cropW * scale), outH: Math.round(cropH * scale) }
}

async function captureCanon(ip: string) {
  isShooting.value = true
  cameraError.value = null
  try {
    const blob = await $fetch<Blob>(`/api/camera/canon/capture?${canonQuery(ip)}`, { method: 'POST', responseType: 'blob' })
    await processCanonPhoto(blob)
  } catch (e: any) {
    let msg: string | undefined = e?.data?.statusMessage ?? e?.data?.message
    // Con responseType 'blob' el error del servidor llega como Blob con JSON.
    if (!msg && e?.data instanceof Blob) {
      try { msg = JSON.parse(await e.data.text())?.statusMessage } catch {}
    }
    cameraError.value = msg ?? 'No se pudo tomar la foto con la Canon. Intenta de nuevo.'
  } finally {
    isShooting.value = false
  }
}

/** Gira, recorta al marco y entrega la foto de la Canon (del botón de la app o del disparador). */
async function processCanonPhoto(blob: Blob) {
  isShooting.value = true
  try {
    // Se ignora el giro EXIF: se aplica el mismo giro que se ve en la vista en vivo.
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'none' } as ImageBitmapOptions)
    const full = drawTransformed(bitmap, bitmap.width, bitmap.height)
    bitmap.close()
    const c = cropToFrame(full.width, full.height, CANON_MAX_SIDE)
    const canvas = document.createElement('canvas')
    canvas.width = c.outW
    canvas.height = c.outH
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(full, c.cropX, c.cropY, c.cropW, c.cropH, 0, 0, c.outW, c.outH)
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.95))
    if (!out) throw new Error('canvas')
    stopCamera()
    emit('fileSelected', new File([out], `canon-${Date.now()}.jpg`, { type: 'image/jpeg' }))
  } catch {
    cameraError.value = 'No se pudo leer la foto de la Canon. Intenta de nuevo.'
  } finally {
    isShooting.value = false
  }
}

function doCapturePhoto() {
  if (cameraSource.value.kind === 'canon' && canonLiveUrl.value) {
    captureCanon(cameraSource.value.ip)
    return
  }

  const video = videoRef.value
  if (!video || video.videoWidth === 0) return

  // Primero se gira/espeja como se ve en pantalla, luego se recorta al marco.
  const full = drawTransformed(video, video.videoWidth, video.videoHeight)
  const { cropX, cropY, cropW, cropH } = cropToFrame(full.width, full.height)

  const canvas = document.createElement('canvas')
  canvas.width = cropW
  canvas.height = cropH

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.drawImage(full, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH)

  canvas.toBlob((blob) => {
    if (!blob) return
    const file = new File([blob], `camara-${Date.now()}.jpg`, { type: 'image/jpeg' })
    stopCamera()
    emit('fileSelected', file)
  }, 'image/jpeg', 1)
}

function stopCamera() {
  if (countdownTimer) clearInterval(countdownTimer)
  countdownTimer = null
  countdown.value = null
  // No se apaga la webcam: solo se suelta del <video>. Se libera al salir del booth.
  if (videoRef.value) videoRef.value.srcObject = null
  streamRef.value = null
  if (liveDimsTimer) clearInterval(liveDimsTimer)
  liveDimsTimer = null
  shutterAbort?.abort()
  shutterAbort = null
  // Quitar el src cierra la conexión MJPEG y el servidor deja de pedir cuadros.
  if (liveRef.value) liveRef.value.src = ''
  canonLiveUrl.value = null
  isCameraActive.value = false
  videoDims.value = null
}

/** Si la cámara ya se usó en esta sesión, al volver se abre sola la vista en vivo. */
function resumeIfWarm() {
  if (cameraSource.value.kind === 'webcam' && hasWarmWebcam() && !props.previewUrl && !props.disabled && !isCameraActive.value) {
    startCamera()
  }
}

onMounted(resumeIfWarm)
watch(() => props.previewUrl, (url) => { if (!url) nextTick(resumeIfWarm) })

onUnmounted(() => {
  stopCamera()
})
</script>

<style scoped>
.cam-tool {
  @apply inline-flex items-center gap-1.5 rounded-lg bg-brand-bg/80 px-3 py-1.5 text-xs font-semibold text-zinc-300 ring-1 ring-brand-secondary/30 transition hover:text-white disabled:opacity-40;
}
.cam-tool-on {
  @apply text-brand-primary ring-brand-primary/60;
}
.orient-toggle {
  @apply inline-flex gap-1 rounded-xl bg-brand-bg/80 p-1 ring-1 ring-brand-secondary/30;
}
.orient-btn {
  @apply inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold text-zinc-400 transition hover:text-white disabled:opacity-40;
}
.orient-on {
  @apply bg-brand-primary text-brand-bg hover:text-brand-bg;
}
.orient-icon {
  @apply inline-block rounded-[3px] border-2 border-current;
}
.guide-mask {
  box-shadow: 0 0 0 9999px rgb(var(--brand-bg) / 0.45);
}
</style>
