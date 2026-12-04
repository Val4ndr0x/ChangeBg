<template>
  <div class="lonc min-h-dvh bg-black text-zinc-100 antialiased">
    <header class="border-b border-white/10">
      <div class="mx-auto flex h-16 max-w-5xl items-center gap-3 px-6">
        <NuxtLink
          to="/"
          class="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.06] text-zinc-300 ring-1 ring-white/10 transition hover:text-white"
          aria-label="Volver a Herramientas"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" /></svg>
        </NuxtLink>
        <h1 class="text-lg font-semibold tracking-tight">Photo <span class="text-red-500">Booth</span></h1>
      </div>
    </header>

    <main class="mx-auto max-w-5xl px-6 py-8">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 class="text-2xl font-semibold tracking-tight text-white">Eventos</h2>
          <p class="mt-1 text-sm text-zinc-500">Elige el evento para abrir el photo booth con su diseño y su marco.</p>
        </div>
        <button
          type="button"
          class="inline-flex items-center gap-2 rounded-2xl bg-white px-4 py-2.5 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:opacity-40"
          :disabled="busy"
          @click="createEvent"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" d="M12 5v14M5 12h14" /></svg>
          Crear evento
        </button>
      </div>

      <p v-if="error" class="mt-6 rounded-2xl bg-red-500/10 p-4 text-sm text-red-300 ring-1 ring-red-500/30" role="alert">{{ error }}</p>

      <ul class="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <li v-for="p in events" :key="p.id" class="group relative">
          <button
            type="button"
            class="block w-full overflow-hidden rounded-3xl bg-zinc-900 text-left ring-1 transition disabled:cursor-wait"
            :class="p.id === activeId ? 'ring-2 ring-red-500' : 'ring-white/10 hover:ring-white/25'"
            :disabled="busy"
            @click="openEvent(p)"
          >
            <!-- Vista previa con los colores del evento -->
            <div
              class="relative flex h-36 items-center justify-center"
              :style="{ background: `linear-gradient(135deg, ${p.colors.background} 0%, ${p.colors.surface} 60%, ${p.colors.primary} 140%)` }"
            >
              <img :src="logoOf(p)" alt="" class="h-16 max-w-[60%] object-contain drop-shadow-lg">
              <img
                v-if="p.frameId"
                :src="`/frame-thumb/${p.frameId}.png`"
                alt=""
                class="absolute bottom-2 right-2 h-12 rounded-md bg-black/40 object-contain ring-1 ring-white/20"
                title="Marco del evento"
                @error="($event.target as HTMLImageElement).style.display = 'none'"
              >
              <div class="absolute bottom-2 left-2 flex gap-1">
                <span v-for="c in swatches(p)" :key="c" class="h-3 w-3 rounded-full ring-1 ring-black/30" :style="{ background: c }" />
              </div>
              <span
                v-if="p.id === activeId"
                class="absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-red-300"
              ><span class="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />En uso</span>
            </div>
            <div class="px-4 py-3">
              <p class="truncate font-medium text-white">{{ p.name }}</p>
              <p class="mt-0.5 truncate text-xs text-zinc-500">
                Diseño {{ templateName(p) }} · {{ frameName(p) }}
              </p>
            </div>
          </button>

          <div class="absolute right-2 top-2 flex gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
            <button type="button" class="action" :disabled="busy" :aria-label="`Editar diseño de ${p.name}`" title="Editar diseño" @click="openEvent(p, true)">
              <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" /></svg>
            </button>
            <button type="button" class="action" :disabled="busy" :aria-label="`Renombrar ${p.name}`" title="Renombrar" @click="renameEvent(p)">
              <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M4 20h4L19 9l-4-4L4 16v4z" /></svg>
            </button>
            <button type="button" class="action" :disabled="busy" :aria-label="`Duplicar ${p.name}`" title="Duplicar" @click="duplicateEvent(p)">
              <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path stroke-linecap="round" d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" /></svg>
            </button>
            <button
              v-if="p.id !== DEFAULT_PROFILE_ID"
              type="button" class="action hover:!text-red-400" :disabled="busy"
              :aria-label="`Eliminar ${p.name}`" title="Eliminar" @click="deleteEvent(p)"
            >
              <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
            </button>
          </div>
        </li>

        <!-- Crear evento -->
        <li>
          <button
            type="button"
            class="flex h-full min-h-[13.5rem] w-full flex-col items-center justify-center gap-2 rounded-3xl border border-dashed border-white/15 text-sm text-zinc-400 transition hover:border-white/30 hover:text-zinc-200 disabled:opacity-40"
            :disabled="busy"
            @click="createEvent"
          >
            <svg class="h-7 w-7" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" d="M12 5v14M5 12h14" /></svg>
            Crear evento
            <span class="text-xs text-zinc-600">Luego eliges su diseño, logo y marco</span>
          </button>
        </li>
      </ul>

      <div class="mt-10 grid gap-4 lg:grid-cols-2">
        <CameraPicker />
        <PrinterPicker />
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import defaultLogoUrl from '../../assets/img/logo.png'
import { DEFAULT_PROFILE_ID, defaultProfile, getTemplate, type BrandProfile } from '../../types/branding'

useHead({
  title: 'LONC · Photo Booth',
  htmlAttrs: { style: 'background-color:#000' },
  link: [{ rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap' }]
})

const branding = useBranding()
const { state, save } = branding
await callOnce('branding', branding.load)
const busy = ref(false)
const error = ref<string | null>(null)
const frames = ref<{ id: string, name: string }[]>([])

const events = computed(() => state.value?.profiles ?? [])
const activeId = computed(() => state.value?.active)

const logoOf = (p: BrandProfile) => (p.logo ? `/brand-logo/${p.logo}` : defaultLogoUrl)
const swatches = (p: BrandProfile) => [p.colors.primary, p.colors.secondary, p.colors.accent]
const templateName = (p: BrandProfile) => getTemplate(p.template).name
const frameName = (p: BrandProfile) =>
  p.frameId ? (frames.value.find((f) => f.id === p.frameId)?.name ?? 'Marco propio') : 'Marco actual'

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v))
/** crypto.randomUUID solo existe en https/localhost; esto funciona también por IP en la red local. */
function uuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6]! & 0x0f) | 0x40
  b[8] = (b[8]! & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

async function run(task: () => Promise<void>) {
  busy.value = true
  error.value = null
  try {
    await task()
  } catch (e: any) {
    error.value = e?.data?.message ?? e?.data?.statusMessage ?? 'Ocurrió un error inesperado.'
  } finally {
    busy.value = false
  }
}

/** Activa el evento (el servidor pone su marco) y abre el photo booth. */
async function openEvent(p: BrandProfile, design = false) {
  await run(async () => {
    if (state.value && state.value.active !== p.id) await save({ active: p.id, profiles: state.value.profiles })
    await navigateTo({ path: '/change-bg', query: design ? { diseno: '1' } : undefined })
  })
}

async function createEvent() {
  const name = window.prompt('Nombre del evento', `Evento ${events.value.length + 1}`)?.trim()
  if (!name || !state.value) return
  const p: BrandProfile = { ...defaultProfile(), id: uuid(), name: name.slice(0, 60) }
  await run(() => save({ active: p.id, profiles: [...state.value!.profiles, p] }))
  // Recién creado: abre directo el panel de diseño para personalizarlo.
  if (!error.value) await navigateTo({ path: '/change-bg', query: { diseno: '1' } })
}

async function renameEvent(p: BrandProfile) {
  const name = window.prompt('Nuevo nombre', p.name)?.trim()
  if (!name || name === p.name || !state.value) return
  await run(() => save({
    active: state.value!.active,
    profiles: state.value!.profiles.map((x) => (x.id === p.id ? { ...x, name: name.slice(0, 60) } : x))
  }))
}

async function duplicateEvent(p: BrandProfile) {
  if (!state.value) return
  const copy: BrandProfile = { ...clone(p), id: uuid(), name: `${p.name} (copia)`.slice(0, 60) }
  await run(() => save({ active: state.value!.active, profiles: [...state.value!.profiles, copy] }))
}

async function deleteEvent(p: BrandProfile) {
  if (!state.value || p.id === DEFAULT_PROFILE_ID) return
  if (!window.confirm(`¿Eliminar el evento «${p.name}»? No se puede deshacer.`)) return
  await run(() => save({
    active: state.value!.active === p.id ? DEFAULT_PROFILE_ID : state.value!.active,
    profiles: state.value!.profiles.filter((x) => x.id !== p.id)
  }))
}

onMounted(async () => {
  // Siempre recarga: otro equipo pudo crear eventos mientras tanto.
  await branding.load()
  try {
    frames.value = (await $fetch<{ frames: { id: string, name: string }[] }>('/api/frames')).frames
  } catch {}
})
</script>

<style scoped>
.lonc { font-family: 'Inter', system-ui, -apple-system, sans-serif; }
.action {
  @apply rounded-full bg-black/70 p-1.5 text-zinc-300 transition hover:text-white disabled:opacity-40;
}
</style>
