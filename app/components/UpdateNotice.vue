<template>
  <!-- Versión instalada (va en el pie de página) -->
  <span class="inline-flex items-center gap-2">
    <span>Sistema LONC<template v-if="st?.current"> · versión del {{ fmtDate(st.current.date) }}</template></span>
    <button
      v-if="st?.enabled && !st.available.length"
      type="button"
      class="text-zinc-500 underline-offset-2 transition hover:text-zinc-300 hover:underline disabled:opacity-50"
      :disabled="checking"
      @click="load(true)"
    >{{ checking ? 'Buscando…' : 'Buscar actualizaciones' }}</button>
    <span v-if="justChecked && !st?.available.length && !st?.error" class="text-zinc-500">· Está al día</span>
  </span>

  <!-- Hay una actualización -->
  <Teleport to="body">
    <div
      v-if="st?.enabled && (st.available.length || st.error) && phase === 'idle'"
      class="fixed bottom-5 right-5 z-50 w-[min(24rem,calc(100vw-2.5rem))] space-y-3 rounded-3xl bg-zinc-900 p-5 text-sm text-zinc-200 shadow-2xl ring-1 ring-white/15"
      role="status"
    >
      <template v-if="st.available.length">
        <p class="font-semibold text-white">Hay una actualización de la app</p>
        <ul class="max-h-32 space-y-1 overflow-y-auto text-xs text-zinc-400">
          <li v-for="c in st.available" :key="c.hash">• {{ c.message }}</li>
        </ul>
        <p v-if="st.busy" class="text-xs text-amber-300">Hay videos editándose. Podrás actualizar cuando terminen.</p>
        <p v-else class="text-xs text-zinc-500">La app se cierra y se vuelve a abrir sola en unos minutos. Tus plantillas, marcos y videos no se tocan.</p>
        <p v-if="err" class="text-xs text-red-300" role="alert">{{ err }}</p>
        <div class="flex gap-2">
          <button type="button" class="flex-1 rounded-2xl bg-red-500 py-2.5 font-semibold text-white transition hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-40" :disabled="st.busy" @click="apply">
            Actualizar ahora
          </button>
          <button type="button" class="rounded-2xl bg-zinc-800 px-4 py-2.5 text-zinc-300 ring-1 ring-white/10 hover:bg-zinc-700" @click="st = { ...st, available: [], error: null }">
            Luego
          </button>
        </div>
      </template>
      <template v-else>
        <p class="text-xs text-amber-300">{{ st.error }}</p>
        <button type="button" class="text-xs text-zinc-400 hover:text-zinc-200" @click="st = { ...st, error: null }">Cerrar</button>
      </template>
    </div>

    <!-- Reiniciando -->
    <div v-if="phase !== 'idle'" class="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-6 text-center" role="alert" aria-live="assertive">
      <div class="max-w-sm space-y-4">
        <div class="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-zinc-700 border-t-red-500" aria-hidden="true" />
        <p class="text-lg font-semibold text-white">Instalando la actualización…</p>
        <p class="text-sm text-zinc-400">
          Tarda unos minutos. La app se abrirá sola cuando termine.<br>
          No cierres la ventana negra de LONC.
        </p>
        <p v-if="slow" class="text-xs text-zinc-500">Está tardando más de lo normal. Si la ventana negra muestra un error, ciérrala y abre LONC desde el icono del escritorio.</p>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
interface Commit { hash: string, date: string, message: string }
interface Status {
  enabled: boolean
  current: Commit | null
  available: Commit[]
  checkedAt: string | null
  error: string | null
  busy: boolean
}

const st = ref<Status | null>(null)
const checking = ref(false)
const justChecked = ref(false)
const err = ref('')
const phase = ref<'idle' | 'restarting'>('idle')
const slow = ref(false)

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' })

async function load(force = false) {
  checking.value = force
  try {
    st.value = await $fetch<Status>(`/api/update/status${force ? '?force=1' : ''}`)
    if (force) justChecked.value = true
  } catch {} finally {
    checking.value = false
  }
}

async function apply() {
  err.value = ''
  try {
    await $fetch('/api/update/apply', { method: 'POST' })
  } catch (e: any) {
    err.value = e?.data?.statusMessage || e?.message || 'No se pudo iniciar la actualización.'
    return
  }
  phase.value = 'restarting'
  waitForRestart()
}

// Espera a que el servidor se cierre y vuelva a responder; entonces recarga la página.
async function waitForRestart() {
  const started = Date.now()
  let wentDown = false
  while (true) {
    await new Promise((r) => setTimeout(r, 3000))
    if (Date.now() - started > 10 * 60 * 1000) slow.value = true
    try {
      await $fetch('/api/update/status?quick=1', { timeout: 4000 })
      if (wentDown) {
        location.reload()
        return
      }
    } catch {
      wentDown = true
    }
  }
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  load()
  // Si la app queda abierta varios días, se vuelve a mirar cada 30 min.
  timer = setInterval(() => { if (phase.value === 'idle') load() }, 30 * 60 * 1000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>
