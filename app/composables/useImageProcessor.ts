import type { ApiResponse, BackgroundMode, Engine } from '../../types/image'

const ENGINE_KEY = 'changebg-engine'

export function useImageProcessor() {
  const isProcessing = ref(false)
  const error = ref<string | null>(null)
  const resultUrl = ref<string | null>(null)
  const previewUrl = ref<string | null>(null)
  const selectedFile = ref<File | null>(null)
  /** Aviso tras pulsar «Imprimir» (Windows imprime directo). */
  const printNotice = ref<{ ok: boolean, text: string } | null>(null)
  const backgroundMode = ref<BackgroundMode>('original-overlay')
  // Modo ligero por defecto: el de alta calidad puede colgar PCs de 8 GB.
  const engine = ref<Engine>('ligero')
  // Horizontal / vertical, elegido en la pantalla de la cámara.
  const { orientation: photoOrientation } = usePhotoOrientation()

  onMounted(() => {
    try {
      if (localStorage.getItem(ENGINE_KEY) === 'calidad') engine.value = 'calidad'
    } catch {}
  })

  watch(engine, (value) => {
    try {
      localStorage.setItem(ENGINE_KEY, value)
    } catch {}
  })

  async function process(): Promise<void> {
    if (!selectedFile.value) return

    isProcessing.value = true
    error.value = null
    resultUrl.value = null

    try {
      const formData = new FormData()
      formData.append('image', selectedFile.value)
      formData.append('mode', backgroundMode.value)
      formData.append('engine', engine.value)
      if (photoOrientation.value) formData.append('orientation', photoOrientation.value)

      if (backgroundMode.value !== 'black') {
        formData.append('originalImage', selectedFile.value)
      }

      const response = await fetch('/api/remove-background', {
        method: 'POST',
        body: formData
      })

      const result: ApiResponse = await response.json()

      if (!result.success) {
        throw new Error(result.message)
      }

      resultUrl.value = result.url
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Error inesperado'
    } finally {
      isProcessing.value = false
    }
  }

  function setFile(file: File): string | null {
    selectedFile.value = file
    error.value = null
    resultUrl.value = null

    if (previewUrl.value) {
      URL.revokeObjectURL(previewUrl.value)
    }

    const allowed = ['image/jpeg', 'image/png', 'image/webp']
    if (!allowed.includes(file.type)) {
      error.value = `Formato no soportado: ${file.type}. Usa JPG, PNG o WebP.`
      return null
    }

    if (file.size > 30 * 1024 * 1024) {
      error.value = `Archivo demasiado grande (${(file.size / 1024 / 1024).toFixed(1)}MB). Máximo: 30MB.`
      return null
    }

    previewUrl.value = URL.createObjectURL(file)
    return previewUrl.value
  }

  function download(filename = 'recuerdo'): void {
    if (!resultUrl.value) return
    const safeName = filename.replace(/[\\/:*?"<>|]+/g, '').trim() || 'recuerdo'
    const link = document.createElement('a')
    link.href = resultUrl.value
    link.download = `${safeName.replace(/\.png$/i, '')}.png`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  async function print(): Promise<void> {
    if (!resultUrl.value) return

    const filename = resultUrl.value.split('/').pop()
    printNotice.value = null

    try {
      const res = await $fetch<{ printed?: boolean }>('/api/open-in-preview', {
        method: 'POST',
        body: { filename }
      })
      if (res?.printed) printNotice.value = { ok: true, text: 'Enviada a la impresora ✓' }
    } catch (e: any) {
      printNotice.value = { ok: false, text: e?.data?.statusMessage ?? 'No se pudo enviar la foto a imprimir.' }
    }
  }

  function reset(): void {
    if (previewUrl.value) {
      URL.revokeObjectURL(previewUrl.value)
    }
    previewUrl.value = null
    resultUrl.value = null
    error.value = null
    isProcessing.value = false
    selectedFile.value = null
    printNotice.value = null
  }

  onUnmounted(() => {
    if (previewUrl.value) {
      URL.revokeObjectURL(previewUrl.value)
    }
  })

  return {
    isProcessing,
    error,
    resultUrl,
    previewUrl,
    selectedFile,
    backgroundMode,
    engine,
    process,
    setFile,
    download,
    print,
    printNotice,
    reset
  }
}
