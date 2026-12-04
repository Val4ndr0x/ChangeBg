/**
 * Qué cámara usa el photo booth en ESTE equipo (se guarda en el navegador,
 * así una laptop de administración no le cambia la cámara al booth).
 */
export type CameraSource =
  | { kind: 'webcam', deviceId: string | null }
  | { kind: 'canon', ip: string }

const STORAGE_KEY = 'lonc.camera-source'

function read(): CameraSource {
  if (import.meta.client) {
    try {
      const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
      if (v?.kind === 'canon' && typeof v.ip === 'string') return { kind: 'canon', ip: v.ip }
      if (v?.kind === 'webcam') return { kind: 'webcam', deviceId: typeof v.deviceId === 'string' ? v.deviceId : null }
    } catch {}
  }
  return { kind: 'webcam', deviceId: null }
}

export function useCameraSource() {
  const source = useState<CameraSource>('camera-source', () => ({ kind: 'webcam', deviceId: null }))
  const loaded = useState('camera-source-loaded', () => false)
  const load = () => {
    if (loaded.value) return
    source.value = read()
    loaded.value = true
  }
  // Se lee al montar para no romper la hidratación (el servidor no ve localStorage).
  if (import.meta.client && !loaded.value) {
    if (getCurrentInstance()) onMounted(load)
    else load()
  }

  function setSource(s: CameraSource) {
    source.value = s
    if (import.meta.client) localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
  }

  const canonQuery = (ip: string) => `ip=${encodeURIComponent(ip.trim())}`

  return { source, setSource, canonQuery }
}

/** Giro y espejo de la imagen de la cámara (por si la cámara está montada de lado o al revés). */
export interface CameraTransform {
  rotation: 0 | 90 | 180 | 270
  mirror: boolean
}

const TRANSFORM_KEY = 'lonc.camera-transform'

export function useCameraTransform() {
  const transform = useState<CameraTransform>('camera-transform', () => ({ rotation: 0, mirror: false }))
  const loaded = useState('camera-transform-loaded', () => false)

  const load = () => {
    if (loaded.value) return
    loaded.value = true
    try {
      const v = JSON.parse(localStorage.getItem(TRANSFORM_KEY) ?? 'null')
      if (v && [0, 90, 180, 270].includes(v.rotation)) transform.value = { rotation: v.rotation, mirror: !!v.mirror }
    } catch {}
  }
  if (import.meta.client && !loaded.value) {
    if (getCurrentInstance()) onMounted(load)
    else load()
  }

  function set(t: CameraTransform) {
    transform.value = t
    try { localStorage.setItem(TRANSFORM_KEY, JSON.stringify(t)) } catch {}
  }
  const rotate = () => set({ ...transform.value, rotation: ((transform.value.rotation + 90) % 360) as CameraTransform['rotation'] })
  const toggleMirror = () => set({ ...transform.value, mirror: !transform.value.mirror })

  return { transform, rotate, toggleMirror }
}
