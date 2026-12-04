<template>
  <div class="lonc min-h-dvh bg-black text-zinc-100 antialiased">
    <header class="border-b border-white/10">
      <div class="mx-auto flex h-16 max-w-5xl items-center gap-3 px-6">
        <NuxtLink
          v-if="!busy" to="/"
          class="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.06] text-zinc-300 ring-1 ring-white/10 transition hover:text-white"
          aria-label="Volver a Herramientas"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" /></svg>
        </NuxtLink>
        <h1 class="text-lg font-semibold tracking-tight">Editor de <span class="text-red-500">Porrismo</span></h1>
      </div>
    </header>

    <main class="mx-auto grid max-w-5xl gap-8 px-6 py-8 lg:grid-cols-[1.15fr_1fr]">
      <!-- ================= Entrada ================= -->
      <section class="space-y-8">
        <!-- 1. Material -->
        <div>
          <h2 class="text-sm font-semibold text-zinc-300">1. Material <span class="font-normal text-zinc-500">· videos sin editar de la deportista o la rutina</span></h2>
          <label
            class="mt-3 flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-3xl bg-zinc-900 px-6 py-6 text-center ring-1 ring-white/10 transition hover:ring-white/25"
            :class="[dragging ? 'ring-white/40' : '', busy ? 'pointer-events-none opacity-60' : '']"
            @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDropMaterial"
          >
            <svg class="h-7 w-7 text-zinc-500" fill="none" stroke="currentColor" stroke-width="1.6" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" /></svg>
            <span class="mt-2 text-sm text-zinc-300">Toca o arrastra uno o varios videos</span>
            <span class="text-xs text-zinc-600">MP4, MOV, M4V, WebM, MKV</span>
            <input type="file" accept="video/*" multiple class="sr-only" :disabled="busy" @change="onPickMaterial">
          </label>
          <ul v-if="material.length" class="mt-3 space-y-1.5">
            <li v-for="(f, i) in material" :key="f.name + f.size + i" class="flex items-center gap-3 rounded-xl bg-zinc-900/60 px-3 py-2 text-sm ring-1 ring-white/5">
              <span class="min-w-0 flex-1 truncate text-zinc-300">{{ f.name }}</span>
              <span class="shrink-0 tabular-nums text-xs text-zinc-500">{{ mb(f.size) }}</span>
              <button type="button" class="shrink-0 text-zinc-500 transition hover:text-red-400 disabled:opacity-30" :disabled="busy" :aria-label="`Quitar ${f.name}`" @click="material.splice(i, 1)">
                <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </li>
          </ul>
        </div>

        <!-- 2. Plantilla -->
        <div>
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="text-sm font-semibold text-zinc-300">2. Plantilla <span class="font-normal text-zinc-500">· copia sus cortes, música y cierre</span></h2>
          </div>
          <ul class="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-4">
            <li v-for="t in templates" :key="t.id" class="group relative">
              <button
                type="button"
                class="block w-full overflow-hidden rounded-2xl bg-zinc-900 text-left ring-2 transition disabled:cursor-not-allowed"
                :class="templateId === t.id ? 'ring-red-500' : 'ring-transparent hover:ring-white/25'"
                :disabled="busy" :aria-pressed="templateId === t.id"
                @click="templateId = t.id"
              >
                <div class="aspect-[9/16] bg-zinc-800">
                  <img :src="`/porrismo-thumb/${t.id}.jpg`" alt="" class="h-full w-full object-cover" loading="lazy" @error="($event.target as HTMLImageElement).style.visibility = 'hidden'">
                </div>
                <div class="px-2 py-1.5">
                  <p class="truncate text-xs font-medium text-zinc-200">{{ t.name }}</p>
                  <p class="text-[11px] text-zinc-500">{{ t.duration.toFixed(1) }} s · {{ t.height >= t.width ? 'vertical' : 'horizontal' }}</p>
                </div>
              </button>
              <div v-if="!busy" class="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                <button type="button" class="rounded-full bg-black/70 p-1.5 text-zinc-300 hover:text-white" :aria-label="`Renombrar ${t.name}`" @click="renameTemplate(t)">
                  <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M4 20h4L19 9l-4-4L4 16v4z" /></svg>
                </button>
                <button type="button" class="rounded-full bg-black/70 p-1.5 text-zinc-300 hover:text-red-400" :aria-label="`Eliminar ${t.name}`" @click="removeTemplate(t)">
                  <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                </button>
              </div>
            </li>

            <!-- Nueva plantilla -->
            <li>
              <label
                class="flex aspect-[9/16] cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/15 px-2 text-center text-xs text-zinc-400 transition hover:border-white/30 hover:text-zinc-200"
                :class="busy || tplUploading ? 'pointer-events-none opacity-50' : ''"
              >
                <template v-if="tplUploading">
                  <span>Guardando… {{ Math.round(tplProgress * 100) }}%</span>
                </template>
                <template v-else>
                  <svg class="h-6 w-6" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" d="M12 5v14M5 12h14" /></svg>
                  Nueva plantilla<br><span class="text-zinc-600">sube uno de tus edits</span>
                </template>
                <input type="file" accept="video/*" class="sr-only" :disabled="busy || tplUploading" @change="onTemplateFile">
              </label>
            </li>
          </ul>
          <label class="mt-3 flex items-center gap-2 text-sm text-zinc-400">
            <input v-model="noTemplate" type="checkbox" class="accent-red-500" :disabled="busy"> Sin plantilla: cortar al ritmo de una canción
          </label>
          <p v-if="noTemplate" class="mt-1 text-xs text-zinc-500">Sube la canción en «Ajustes avanzados».</p>
        </div>

        <!-- 3. Cierre -->
        <div>
          <h2 class="text-sm font-semibold text-zinc-300">3. Cierre <span class="font-normal text-zinc-500">· imagen o video con tu logo que va al final de cada video</span></h2>
          <div class="mt-3 flex items-center gap-4">
            <div class="aspect-[9/16] w-24 shrink-0 overflow-hidden rounded-2xl bg-zinc-900 ring-1 ring-white/10">
              <img v-if="endcard" :src="`/porrismo-cierre?v=${encodeURIComponent(endcard.createdAt)}`" alt="Cierre guardado" class="h-full w-full object-cover" @error="($event.target as HTMLImageElement).style.visibility = 'hidden'">
              <div v-else class="flex h-full items-center justify-center px-2 text-center text-[11px] text-zinc-600">Sin cierre</div>
            </div>
            <div class="min-w-0 flex-1 space-y-2">
              <template v-if="endcard">
                <p class="truncate text-sm text-zinc-200">{{ endcard.name }}</p>
                <p class="text-xs text-zinc-500">{{ endcard.kind === 'image' ? 'Imagen' : `Video · ${endcard.duration.toFixed(1)} s` }}</p>
              </template>
              <p v-else class="text-xs text-zinc-500">Se guarda y se usa en todos los videos hasta que lo cambies.</p>
              <div class="flex flex-wrap items-center gap-2">
                <label
                  class="cursor-pointer rounded-xl bg-zinc-800 px-3 py-1.5 text-xs ring-1 ring-white/10 transition hover:bg-zinc-700"
                  :class="busy || endUploading ? 'pointer-events-none opacity-50' : ''"
                >
                  {{ endUploading ? `Guardando… ${Math.round(endProgress * 100)}%` : endcard ? 'Cambiar' : 'Subir cierre' }}
                  <input type="file" accept="image/*,video/*" class="sr-only" :disabled="busy || endUploading" @change="onEndcardFile">
                </label>
                <button v-if="endcard && !busy" type="button" class="text-xs text-zinc-500 hover:text-red-400" @click="removeEndcard">Eliminar</button>
              </div>
            </div>
          </div>
          <template v-if="endcard">
            <label class="mt-3 flex items-center gap-2 text-sm text-zinc-300">
              <input v-model="o.custom_endcard" type="checkbox" class="accent-red-500" :disabled="busy"> Poner este cierre al final del video
            </label>
            <div v-if="o.custom_endcard && endcard.kind === 'image'" class="mt-2 pl-6">
              <label class="text-xs text-zinc-400" for="endd">Duración del cierre: {{ o.endcard_dur.toFixed(1) }} s</label>
              <input id="endd" v-model.number="o.endcard_dur" type="range" min="1" max="10" step="0.5" class="w-full accent-red-500" :disabled="busy">
            </div>
          </template>
        </div>
      </section>

      <!-- ================= Ajustes y resultado ================= -->
      <section class="space-y-6">
        <div class="space-y-5 rounded-3xl bg-zinc-900 p-5 ring-1 ring-white/10">
          <div>
            <label class="text-sm font-medium" for="darken">Oscuridad del fondo: {{ o.darken }}%</label>
            <input id="darken" v-model.number="o.darken" type="range" min="0" max="90" step="5" class="mt-2 w-full accent-red-500" :disabled="busy">
            <p class="text-xs text-zinc-500">0 = normal · 35 = suave · 75 = muy oscuro. La deportista no se oscurece.</p>
          </div>
          <div>
            <label class="flex items-center gap-2 text-sm font-medium">
              <input v-model="o.rewind" type="checkbox" class="accent-red-500" :disabled="busy"> Efecto rewind en las piruetas
            </label>
            <div v-if="o.rewind" class="mt-2 pl-6">
              <label class="text-xs text-zinc-400" for="rws">Velocidad del rewind: {{ o.rewind_speed }}×</label>
              <input id="rws" v-model.number="o.rewind_speed" type="range" min="2" max="5" step="1" class="w-full accent-red-500" :disabled="busy">
            </div>
          </div>
          <label class="flex items-center gap-2 text-sm font-medium" :class="noTemplate ? 'opacity-40' : ''">
            <input v-model="o.match_color" type="checkbox" class="accent-red-500" :disabled="busy || noTemplate"> Igualar los colores a los de la plantilla
          </label>
          <label class="flex items-center gap-2 text-sm font-medium" :class="noTemplate || usingOwnEndcard ? 'opacity-40' : ''">
            <input v-model="o.use_endcard" type="checkbox" class="accent-red-500" :disabled="busy || noTemplate || usingOwnEndcard"> Poner el cierre con logo de la plantilla
          </label>
          <p v-if="usingOwnEndcard && !noTemplate" class="-mt-3 pl-6 text-xs text-zinc-500">Se usa tu cierre (paso 3) en su lugar.</p>

          <!-- Avanzados -->
          <details class="group rounded-2xl bg-zinc-950/60 ring-1 ring-white/5" :open="noTemplate || undefined">
            <summary class="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium text-zinc-300">
              Ajustes avanzados
              <svg class="h-4 w-4 text-zinc-500 transition group-open:rotate-180" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 9l6 6 6-6" /></svg>
            </summary>
            <div class="space-y-5 px-4 pb-4">
              <fieldset :disabled="busy">
                <legend class="text-sm font-medium">Cómo elegir las tomas</legend>
                <div class="mt-2 space-y-1.5 text-sm text-zinc-300">
                  <label v-for="opt in ORDERS" :key="opt.value" class="flex items-center gap-2" :class="opt.value === 'plantilla' && noTemplate ? 'opacity-40' : ''">
                    <input v-model="o.order" type="radio" :value="opt.value" class="accent-red-500" :disabled="opt.value === 'plantilla' && noTemplate"> {{ opt.label }}
                  </label>
                </div>
              </fieldset>

              <div class="space-y-3">
                <p class="text-sm font-medium">Pesos</p>
                <div v-for="w in WEIGHTS" :key="w.key">
                  <label class="text-xs text-zinc-400" :for="w.key">{{ w.label }}: {{ o[w.key].toFixed(1) }}</label>
                  <input :id="w.key" v-model.number="o[w.key]" type="range" min="0" :max="w.max" step="0.1" class="w-full accent-red-500" :disabled="busy">
                </div>
              </div>

              <div>
                <p class="text-sm font-medium">Canción <span class="font-normal text-zinc-500">· si no, usa la de la plantilla</span></p>
                <div class="mt-2 flex items-center gap-2">
                  <span class="min-w-0 flex-1 truncate text-xs text-zinc-400">{{ music?.name ?? 'Ninguna' }}</span>
                  <button v-if="music" type="button" class="text-xs text-zinc-500 hover:text-red-400" :disabled="busy" @click="music = null">Quitar</button>
                  <label class="cursor-pointer rounded-xl bg-zinc-800 px-3 py-1.5 text-xs ring-1 ring-white/10 transition hover:bg-zinc-700">
                    {{ music ? 'Cambiar' : 'Subir' }}
                    <input type="file" accept="audio/*,video/*" class="sr-only" :disabled="busy" @change="music = pick($event)[0] ?? music">
                  </label>
                </div>
              </div>

              <div>
                <p class="text-sm font-medium">Referencias extra <span class="font-normal text-zinc-500">· fotos o clips de lo que quieres que salga</span></p>
                <div class="mt-2 flex items-center gap-2">
                  <span class="min-w-0 flex-1 truncate text-xs text-zinc-400">{{ refs.length ? `${refs.length} archivo(s)` : 'Ninguna' }}</span>
                  <button v-if="refs.length" type="button" class="text-xs text-zinc-500 hover:text-red-400" :disabled="busy" @click="refs = []">Quitar</button>
                  <label class="cursor-pointer rounded-xl bg-zinc-800 px-3 py-1.5 text-xs ring-1 ring-white/10 transition hover:bg-zinc-700">
                    Agregar
                    <input type="file" accept="image/*,video/*" multiple class="sr-only" :disabled="busy" @change="refs = [...refs, ...pick($event)]">
                  </label>
                </div>
                <label class="mt-3 block text-xs text-zinc-400" for="desc">Descripción (mejor en inglés, separa con comas)</label>
                <input id="desc" v-model="description" type="text" placeholder="handstand, toe touch jump, smiling close-up with medal" class="mt-1 w-full rounded-xl bg-zinc-800 px-3 py-2 text-sm ring-1 ring-white/10 placeholder:text-zinc-600" :disabled="busy">
              </div>

              <div class="space-y-3" :class="noTemplate ? '' : 'opacity-50'">
                <p class="text-sm font-medium">Sin plantilla <span class="font-normal text-zinc-500">· cortes según los beats</span></p>
                <div>
                  <label class="text-xs text-zinc-400" for="bpc">Beats por corte: {{ o.beats_per_cut }}</label>
                  <input id="bpc" v-model.number="o.beats_per_cut" type="range" min="1" max="8" step="1" class="w-full accent-red-500" :disabled="busy">
                </div>
                <label class="flex items-center gap-2 text-xs text-zinc-300"><input v-model="o.copy_pacing" type="checkbox" class="accent-red-500" :disabled="busy"> Copiar el ritmo de corte de las referencias en video</label>
                <label class="flex items-center gap-2 text-xs text-zinc-300"><input v-model="o.vary" type="checkbox" class="accent-red-500" :disabled="busy"> Cortes más rápidos en las partes intensas</label>
                <div>
                  <label class="text-xs text-zinc-400" for="maxd">Duración máxima: {{ o.max_dur }} s</label>
                  <input id="maxd" v-model.number="o.max_dur" type="range" min="5" max="300" step="5" class="w-full accent-red-500" :disabled="busy">
                </div>
                <div class="flex items-center gap-2">
                  <label class="text-xs text-zinc-400" for="mst">Empezar la canción en el segundo</label>
                  <input id="mst" v-model.number="o.music_start" type="number" min="0" step="0.5" class="w-20 rounded-lg bg-zinc-800 px-2 py-1 text-xs ring-1 ring-white/10" :disabled="busy">
                </div>
              </div>

              <button type="button" class="text-xs text-zinc-500 underline-offset-2 hover:text-zinc-300 hover:underline" :disabled="busy" @click="resetOptions">Restablecer valores</button>
            </div>
          </details>

          <button
            class="w-full rounded-2xl bg-white py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="!canStart" @click="start"
          >
            {{ busy ? 'Procesando…' : 'Crear video' }}
          </button>
          <p v-if="!busy && missing" class="-mt-2 text-center text-xs text-zinc-500">{{ missing }}</p>
        </div>

        <BatchPanel tool="porrismo" folders :get-settings="batchSettings" :missing="batchMissing" />

        <div v-if="busy" class="space-y-2" role="status">
          <div class="h-2 overflow-hidden rounded-full bg-zinc-800">
            <div class="h-full rounded-full bg-red-500 transition-[width] duration-500" :style="{ width: `${Math.round(progress * 100)}%` }" />
          </div>
          <div class="flex items-center justify-between gap-3">
            <p class="text-sm text-zinc-400">{{ statusText }}</p>
            <button v-if="jobId" type="button" class="shrink-0 text-xs text-zinc-500 hover:text-red-400" @click="cancel">Cancelar</button>
          </div>
          <p class="text-xs text-zinc-600">Puede tardar varios minutos según la cantidad de material.</p>
        </div>

        <p v-if="error" class="rounded-2xl bg-red-500/10 p-4 text-sm text-red-300 ring-1 ring-red-500/30" role="alert">{{ error }}</p>

        <div v-if="result" class="space-y-3">
          <video :src="result.url" class="mx-auto max-h-[60dvh] rounded-3xl ring-1 ring-white/10" controls autoplay playsinline />
          <a
            :href="`${result.url}?download=1`"
            class="block rounded-2xl bg-red-500 py-3 text-center text-sm font-semibold text-white transition hover:bg-red-400"
          >Descargar MP4</a>
          <details class="rounded-2xl bg-zinc-900 ring-1 ring-white/10">
            <summary class="cursor-pointer px-4 py-3 text-sm text-zinc-300">Detalles y tomas elegidas</summary>
            <div class="space-y-3 px-4 pb-4">
              <pre v-if="result.log" class="whitespace-pre-wrap text-xs leading-relaxed text-zinc-400">{{ result.log }}</pre>
              <div v-if="result.rows?.length" class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                  <thead class="text-zinc-500">
                    <tr><th class="py-1 pr-2">#</th><th class="pr-2">Video</th><th class="pr-2">Inicio</th><th class="pr-2">Dur. (s)</th><th class="pr-2">Movimiento</th><th>Puntaje</th></tr>
                  </thead>
                  <tbody class="text-zinc-300">
                    <tr v-for="r in result.rows" :key="String(r[0])" class="border-t border-white/5">
                      <td v-for="(c, j) in r" :key="j" class="py-1 pr-2" :class="j === 1 ? 'max-w-[10rem] truncate' : 'tabular-nums'">{{ c }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </details>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
useHead({
  title: 'LONC · Editor de Porrismo',
  htmlAttrs: { style: 'background-color:#000' },
  link: [{ rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap' }]
})

interface Template { id: string, name: string, ext: string, duration: number, width: number, height: number }
interface Endcard { name: string, ext: string, kind: 'image' | 'video', duration: number, width: number, height: number, createdAt: string }
interface Job {
  id: string
  status: 'queued' | 'processing' | 'done' | 'error' | 'canceled'
  progress: number
  message?: string
  rows?: (string | number)[][]
  log?: string
}

const ORDERS = [
  { value: 'plantilla', label: 'Imitar cada plano de la plantilla' },
  { value: 'cronologico', label: 'Orden de la rutina' },
  { value: 'energia', label: 'Mejores escenas en lo más fuerte de la canción' }
] as const
const WEIGHTS = [
  { key: 'w_trick', label: 'Piruetas (saltos, patadas, ruedas, giros)', max: 6 },
  { key: 'w_shot', label: 'Parecido al plano de la plantilla', max: 5 },
  { key: 'w_ref', label: 'Parecido a las referencias extra', max: 3 },
  { key: 'w_mov', label: 'Movimiento', max: 3 },
  { key: 'w_sharp', label: 'Nitidez', max: 3 }
] as const

// Mismos valores por defecto que el editor original.
const DEFAULTS = {
  darken: 35,
  rewind: true,
  rewind_speed: 3,
  match_color: true,
  use_endcard: true,
  order: 'plantilla' as 'plantilla' | 'cronologico' | 'energia',
  w_trick: 3.0,
  w_shot: 1.0,
  w_ref: 1.0,
  w_mov: 1.0,
  w_sharp: 0.5,
  beats_per_cut: 2,
  copy_pacing: true,
  vary: true,
  max_dur: 60,
  music_start: 0,
  custom_endcard: true,
  endcard_dur: 3
}
const OPTS_KEY = 'porrismo-opciones'
const JOB_KEY = 'porrismo-trabajo'

const o = reactive({ ...DEFAULTS })
const resetOptions = () => Object.assign(o, DEFAULTS)

const material = ref<File[]>([])
const music = ref<File | null>(null)
const refs = ref<File[]>([])
const description = ref('')
const dragging = ref(false)

const templates = ref<Template[]>([])
const templateId = ref<string | null>(null)
const noTemplate = ref(false)
const tplUploading = ref(false)
const tplProgress = ref(0)

const endcard = ref<Endcard | null>(null)
const endUploading = ref(false)
const endProgress = ref(0)
const usingOwnEndcard = computed(() => !!endcard.value && o.custom_endcard)

const phase = ref<'idle' | 'uploading' | 'queued' | 'processing'>('idle')
const progress = ref(0)
const note = ref('')
const jobId = ref<string | null>(null)
const error = ref<string | null>(null)
const result = ref<{ url: string, rows?: Job['rows'], log?: string } | null>(null)
const busy = computed(() => phase.value !== 'idle')

const missing = computed(() => {
  if (!material.value.length) return 'Sube al menos un video del material.'
  if (noTemplate.value ? !music.value : !templateId.value) {
    return noTemplate.value ? 'Sube una canción en «Ajustes avanzados».' : 'Elige una plantilla.'
  }
  return ''
})
const canStart = computed(() => !busy.value && !missing.value)
const statusText = computed(() =>
  phase.value === 'uploading' ? `Subiendo material… ${Math.round(progress.value * 100)}%`
    : phase.value === 'queued' ? 'En cola: hay otro video en proceso…'
      : `${note.value || 'Procesando'} · ${Math.round(progress.value * 100)}%`)

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`
const ext = (f: File) => (f.name.match(/\.[^.]+$/)?.[0] ?? '').toLowerCase()
const errMsg = (e: any) => e?.data?.statusMessage || e?.statusMessage || e?.message || 'Ocurrió un error inesperado.'
function pick(e: Event): File[] {
  const input = e.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  return files
}

const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(f.name)
function addMaterial(files: File[]) {
  const vids = files.filter(isVideo)
  if (vids.length < files.length) error.value = 'Algunos archivos no son videos y se ignoraron.'
  material.value = [...material.value, ...vids]
  result.value = null
}
const onPickMaterial = (e: Event) => addMaterial(pick(e))
function onDropMaterial(e: DragEvent) {
  dragging.value = false
  if (!busy.value) addMaterial([...(e.dataTransfer?.files ?? [])])
}

watch(noTemplate, (on) => {
  if (on && o.order === 'plantilla') o.order = 'cronologico'
  if (!on && o.order === 'cronologico') o.order = 'plantilla'
})

// --- Subida en crudo con progreso (XHR: $fetch no informa el avance de la subida)
function upload(url: string, file: File, onProgress: (loaded: number) => void): Promise<any> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (ev) => onProgress(ev.loaded)
    xhr.onload = () => {
      let data: any = null
      try { data = JSON.parse(xhr.responseText) } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data)
      else reject(new Error(data?.statusMessage || data?.message || `Error ${xhr.status} al subir ${file.name}`))
    }
    xhr.onerror = () => reject(new Error(`Se cortó la conexión al subir ${file.name}.`))
    xhr.send(file)
  })
}

// --- Plantillas
async function loadTemplates() {
  try {
    templates.value = (await $fetch<{ templates: Template[] }>('/api/porrismo/templates')).templates
    if (templateId.value && !templates.value.some((t) => t.id === templateId.value)) templateId.value = null
    if (!templateId.value && templates.value[0]) templateId.value = templates.value[0].id
  } catch {}
}

async function onTemplateFile(e: Event) {
  const f = pick(e)[0]
  if (!f) return
  const suggested = f.name.replace(/\.[^.]+$/, '')
  const name = window.prompt('Nombre de la plantilla', suggested)
  if (name === null) return
  error.value = null
  tplUploading.value = true
  tplProgress.value = 0
  try {
    const params = new URLSearchParams({ ext: ext(f), name: name.trim() || suggested })
    const t = await upload(`/api/porrismo/templates?${params}`, f, (l) => { tplProgress.value = l / f.size })
    await loadTemplates()
    templateId.value = t.id
    noTemplate.value = false
  } catch (err) {
    error.value = errMsg(err)
  } finally {
    tplUploading.value = false
  }
}

async function renameTemplate(t: Template) {
  const name = window.prompt('Nuevo nombre', t.name)?.trim()
  if (!name || name === t.name) return
  try {
    await $fetch(`/api/porrismo/templates/${t.id}`, { method: 'PATCH', body: { name } })
    await loadTemplates()
  } catch (err) {
    error.value = errMsg(err)
  }
}

async function removeTemplate(t: Template) {
  if (!window.confirm(`¿Eliminar la plantilla «${t.name}»?`)) return
  try {
    await $fetch(`/api/porrismo/templates/${t.id}`, { method: 'DELETE' })
    await loadTemplates()
  } catch (err) {
    error.value = errMsg(err)
  }
}

// --- Cierre (final con logo de cada video)
async function loadEndcard() {
  try {
    endcard.value = (await $fetch<{ endcard: Endcard | null }>('/api/porrismo/endcard')).endcard
  } catch {}
}

async function onEndcardFile(e: Event) {
  const f = pick(e)[0]
  if (!f) return
  if (!f.type.startsWith('image/') && !isVideo(f)) {
    error.value = 'El cierre debe ser una imagen o un video.'
    return
  }
  error.value = null
  endUploading.value = true
  endProgress.value = 0
  try {
    const params = new URLSearchParams({ ext: ext(f), name: f.name.replace(/\.[^.]+$/, '') })
    endcard.value = await upload(`/api/porrismo/endcard?${params}`, f, (l) => { endProgress.value = l / f.size })
    o.custom_endcard = true
  } catch (err) {
    error.value = errMsg(err)
  } finally {
    endUploading.value = false
  }
}

async function removeEndcard() {
  if (!window.confirm('¿Eliminar el cierre guardado?')) return
  try {
    await $fetch('/api/porrismo/endcard', { method: 'DELETE' })
    endcard.value = null
  } catch (err) {
    error.value = errMsg(err)
  }
}

// --- Lote automático: usa la plantilla, el cierre y los ajustes de esta pantalla.
const batchMissing = computed(() => noTemplate.value
  ? (music.value ? '' : 'Para el lote sin plantilla, sube una canción en «Ajustes avanzados».')
  : (templateId.value ? '' : 'Elige una plantilla para el lote.'))
async function batchSettings() {
  let musicUpload: string | null = null
  if (music.value) {
    const f = music.value
    musicUpload = (await upload(`/api/porrismo/upload?ext=${encodeURIComponent(ext(f))}`, f, () => {})).id
  }
  const refsUpload: { id: string, name: string }[] = []
  for (const f of refs.value) {
    refsUpload.push({ id: (await upload(`/api/porrismo/upload?ext=${encodeURIComponent(ext(f))}`, f, () => {})).id, name: f.name })
  }
  return {
    template: noTemplate.value ? null : templateId.value,
    description: description.value,
    options: { ...o, darken: o.darken / 100, custom_endcard: usingOwnEndcard.value },
    musicUpload,
    musicName: music.value?.name,
    refsUpload
  }
}

// --- Crear el video
async function start() {
  if (!canStart.value) return
  error.value = null
  result.value = null
  progress.value = 0
  note.value = ''
  phase.value = 'uploading'
  try {
    const files = [...material.value, ...(music.value ? [music.value] : []), ...refs.value]
    const total = files.reduce((s, f) => s + f.size, 0) || 1
    let done = 0
    const ids: string[] = []
    for (const f of files) {
      const { id } = await upload(`/api/porrismo/upload?ext=${encodeURIComponent(ext(f))}`, f, (l) => {
        progress.value = (done + l) / total
      })
      done += f.size
      ids.push(id)
    }
    const nVid = material.value.length
    const job = await $fetch<Job>('/api/porrismo', {
      method: 'POST',
      body: {
        videos: ids.slice(0, nVid),
        music: music.value ? ids[nVid] : undefined,
        refs: ids.slice(nVid + (music.value ? 1 : 0)),
        template: noTemplate.value ? undefined : templateId.value,
        description: description.value,
        names: Object.fromEntries(ids.map((id, i) => [id, files[i]!.name])),
        options: { ...o, darken: o.darken / 100, custom_endcard: usingOwnEndcard.value }
      }
    })
    localStorage.setItem(JOB_KEY, job.id)
    await follow(job)
  } catch (err) {
    error.value = errMsg(err)
    phase.value = 'idle'
  }
}

/** Sigue un trabajo hasta que termine (también al volver a la página). */
async function follow(job: Job) {
  jobId.value = job.id
  progress.value = job.progress
  try {
    while (job.status === 'queued' || job.status === 'processing') {
      phase.value = job.status
      progress.value = job.progress
      note.value = job.message ?? ''
      await new Promise((r) => setTimeout(r, 1500))
      job = await $fetch<Job>(`/api/porrismo/${job.id}`)
    }
    if (job.status === 'error') throw new Error(job.message || 'No se pudo crear el video.')
    if (job.status === 'canceled') error.value = 'Se canceló el video.'
    if (job.status === 'done') result.value = { url: `/porrismo-output/${job.id}`, rows: job.rows, log: job.log }
  } catch (err) {
    error.value = errMsg(err)
  } finally {
    localStorage.removeItem(JOB_KEY)
    jobId.value = null
    phase.value = 'idle'
  }
}

async function cancel() {
  if (!jobId.value || !window.confirm('¿Cancelar este video?')) return
  await $fetch(`/api/porrismo/${jobId.value}`, { method: 'DELETE' }).catch(() => {})
}

onMounted(async () => {
  try { Object.assign(o, JSON.parse(localStorage.getItem(OPTS_KEY) ?? '{}')) } catch {}
  watch(o, (v) => localStorage.setItem(OPTS_KEY, JSON.stringify(v)), { deep: true })
  await Promise.all([loadTemplates(), loadEndcard()])
  // Si se salió de la página con un video en proceso, se retoma.
  const pending = localStorage.getItem(JOB_KEY)
  if (pending) {
    const job = await $fetch<Job>(`/api/porrismo/${pending}`).catch(() => null)
    if (job) follow(job)
    else localStorage.removeItem(JOB_KEY)
  }
})
</script>

<style scoped>
.lonc { font-family: 'Inter', system-ui, -apple-system, sans-serif; }
</style>
