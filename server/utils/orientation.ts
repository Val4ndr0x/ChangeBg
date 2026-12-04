import fs from 'node:fs/promises'
import sharp from 'sharp'
import type { PhotoOrientation } from '../../types/branding'
import { readBranding } from './branding'
import { DEFAULT_PORTRAIT_ID, getActiveFramePath, getFramePath } from './frames'

/** Proporción de la foto cuando no hay marco para ese formato (10x15). */
export const NO_FRAME_RATIO: Record<PhotoOrientation, number> = { landscape: 3 / 2, portrait: 2 / 3 }

export function parseOrientation(v: unknown): PhotoOrientation | null {
  return v === 'landscape' || v === 'portrait' ? v : null
}

async function orientationOf(framePath: string): Promise<PhotoOrientation | null> {
  try {
    const { width, height } = await sharp(framePath).metadata()
    if (!width || !height) return null
    return width >= height ? 'landscape' : 'portrait'
  } catch {
    return null
  }
}

/**
 * Elige el marco para el formato pedido: el marco activo si coincide; si no,
 * el «marco para el otro formato» del evento activo; si tampoco hay, sin marco.
 * Sin formato pedido, se usa el del marco activo.
 */
export async function resolveFrameFor(wanted: PhotoOrientation | null): Promise<{ framePath: string | null, orientation: PhotoOrientation }> {
  const active = await getActiveFramePath()
  const activeOrientation = (await orientationOf(active)) ?? 'landscape'
  if (!wanted || wanted === activeOrientation) return { framePath: active, orientation: activeOrientation }

  const branding = await readBranding().catch(() => null)
  const altId = branding?.profiles.find((p) => p.id === branding.active)?.altFrameId
  if (altId) {
    const alt = getFramePath(altId)
    const exists = await fs.access(alt).then(() => true, () => false)
    if (exists && (await orientationOf(alt)) === wanted) return { framePath: alt, orientation: wanted }
  }
  // Si se usa el marco original, en el otro formato va su versión horizontal/vertical.
  const builtIns = ['default', DEFAULT_PORTRAIT_ID].map(getFramePath)
  if (builtIns.includes(active)) {
    for (const p of builtIns) {
      if (p !== active && (await orientationOf(p)) === wanted) return { framePath: p, orientation: wanted }
    }
  }
  return { framePath: null, orientation: wanted }
}
