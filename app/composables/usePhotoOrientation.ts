import type { PhotoOrientation } from '../../types/branding'

const STORAGE_KEY = 'lonc.photo-orientation'

/**
 * Formato de la foto elegido en el booth (horizontal / vertical), por equipo.
 * null = el formato del marco del evento.
 */
export function usePhotoOrientation() {
  const orientation = useState<PhotoOrientation | null>('photo-orientation', () => null)
  const loaded = useState('photo-orientation-loaded', () => false)

  const load = () => {
    if (loaded.value) return
    loaded.value = true
    try {
      const v = localStorage.getItem(STORAGE_KEY)
      if (v === 'landscape' || v === 'portrait') orientation.value = v
    } catch {}
  }
  if (import.meta.client && !loaded.value) {
    if (getCurrentInstance()) onMounted(load)
    else load()
  }

  function setOrientation(v: PhotoOrientation) {
    orientation.value = v
    try { localStorage.setItem(STORAGE_KEY, v) } catch {}
  }

  return { orientation, setOrientation }
}
