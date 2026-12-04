<template>
  <div class="space-y-4 rounded-3xl bg-zinc-900 p-5 ring-1 ring-white/10">
    <div class="flex items-center justify-between gap-3">
      <h2 class="text-sm font-semibold text-zinc-200">Lote automático</h2>
      <span
        v-if="st"
        class="inline-flex items-center gap-1.5 text-xs font-medium"
        :class="st.enabled ? (st.blocked ? 'text-amber-400' : 'text-red-400') : 'text-zinc-500'"
      >
        <span v-if="st.enabled" class="h-1.5 w-1.5 rounded-full" :class="st.blocked ? 'bg-amber-400' : 'live-dot bg-red-500'" aria-hidden="true" />
        {{ st.enabled ? (st.blocked ? 'En espera' : 'Vigilando') : 'En pausa' }}
      </span>
    </div>

    <p class="text-xs leading-relaxed text-zinc-500">
      Deja los videos en crudo en la carpeta de entrada y se editan solos, uno por uno, con los ajustes de esta pantalla.
      <template v-if="folders">Cada subcarpeta con varios videos se vuelve un solo edit.</template>
      Los que ya se editaron no se repiten, aunque cierres la app.
    </p>

    <div v-if="st" class="space-y-2 text-xs">
      <div class="flex items-center gap-2">
        <span class="w-14 shrink-0 text-zinc-500">Entrada</span>
        <span class="min-w-0 flex-1 truncate text-zinc-300" :title="st.inputDir">{{ short(st.inputDir) }}</span>
        <button type="button" class="shrink-0 rounded-lg bg-zinc-800 px-2.5 py-1 ring-1 ring-white/10 hover:bg-zinc-700" @click="open('input')">Abrir</button>
      </div>
      <div class="flex items-center gap-2">
        <span class="w-14 shrink-0 text-zinc-500">Salida</span>
        <span class="min-w-0 flex-1 truncate text-zinc-300" :title="st.outputDir">{{ short(st.outputDir) }}</span>
        <button type="button" class="shrink-0 rounded-lg bg-zinc-800 px-2.5 py-1 ring-1 ring-white/10 hover:bg-zinc-700" @click="open('output')">Abrir</button>
      </div>
    </div>

    <template v-if="st?.enabled">
      <p v-if="st.blocked" class="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-300 ring-1 ring-amber-500/30" role="alert">{{ st.blocked }}</p>

      <div v-if="st.current" class="space-y-1.5" role="status">
        <p class="truncate text-sm text-zinc-200">{{ st.current.name }}</p>
        <div class="h-1.5 overflow-hidden rounded-full bg-zinc-800">
          <div class="h-full rounded-full bg-red-500 transition-[width] duration-500" :style="{ width: `${Math.round(st.current.progress * 100)}%` }" />
        </div>
        <p class="text-xs text-zinc-500">{{ st.current.message }} · {{ Math.round(st.current.progress * 100) }}%</p>
      </div>

      <p class="text-xs text-zinc-400">
        <span class="tabular-nums text-zinc-200">{{ queued }}</span> en cola
        · <span class="tabular-nums text-zinc-200">{{ st.doneCount }}</span> listos
        <template v-if="st.errors.length"> · <span class="tabular-nums text-red-400">{{ st.errors.length }}</span> con error</template>
        <template v-if="st.waiting"> · {{ st.waiting }} copiándose</template>
      </p>
    </template>

    <details v-if="st && (st.errors.length || st.recent.length)" class="text-xs">
      <summary class="cursor-pointer text-zinc-400 hover:text-zinc-200">Últimos resultados</summary>
      <ul class="mt-2 space-y-1">
        <li v-for="r in st.recent" :key="r.at + r.name" class="truncate text-zinc-400">✓ {{ r.output }}</li>
        <li v-for="e in st.errors" :key="e.at + e.name" class="text-red-300"><span class="font-medium">{{ e.name }}:</span> {{ e.error }}</li>
      </ul>
      <button v-if="st.errors.length" type="button" class="mt-2 text-red-400 hover:text-red-300" @click="retry">Reintentar los que fallaron</button>
    </details>

    <p v-if="err" class="text-xs text-red-300" role="alert">{{ err }}</p>
    <p v-else-if="missing && !st?.enabled" class="text-xs text-zinc-500">{{ missing }}</p>

    <div class="flex flex-wrap gap-2">
      <template v-if="st?.enabled">
        <button type="button" class="flex-1 rounded-2xl bg-zinc-800 py-2.5 text-sm font-medium ring-1 ring-white/10 transition hover:bg-zinc-700 disabled:opacity-40" :disabled="saving || !!missing" @click="save(true)">
          {{ saving ? 'Guardando…' : 'Usar los ajustes actuales' }}
        </button>
        <button type="button" class="rounded-2xl bg-zinc-800 px-4 py-2.5 text-sm font-medium text-zinc-300 ring-1 ring-white/10 transition hover:bg-zinc-700 disabled:opacity-40" :disabled="saving" @click="setEnabled(false)">
          Pausar
        </button>
      </template>
      <button v-else type="button" class="w-full rounded-2xl bg-red-500 py-2.5 text-sm font-semibold text-white transition hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-40" :disabled="saving || !!missing" @click="save(true)">
        {{ saving ? 'Guardando…' : 'Activar lote con estos ajustes' }}
      </button>
    </div>
    <p v-if="st?.savedAt" class="text-[11px] text-zinc-600">Ajustes del lote guardados el {{ new Date(st.savedAt).toLocaleString('es-CO') }}</p>
  </div>
</template>

<script setup lang="ts">
interface BatchStatus {
  enabled: boolean
  configured: boolean
  savedAt: string | null
  inputDir: string
  outputDir: string
  current: { name: string, progress: number, message: string } | null
  pending: string[]
  pendingCount: number
  waiting: number
  blocked: string | null
  doneCount: number
  errors: { name: string, error: string, at: string }[]
  recent: { name: string, output?: string, at: string }[]
}

const props = defineProps<{
  tool: 'slowmo' | 'porrismo'
  /** Ajustes de la pantalla que usará el lote. */
  getSettings: () => Record<string, any> | Promise<Record<string, any>>
  /** Si falta algo para poder activar el lote, el motivo. */
  missing?: string
  /** Porrismo: cada subcarpeta es un edit. */
  folders?: boolean
}>()

const st = ref<BatchStatus | null>(null)
const saving = ref(false)
const err = ref('')
const url = `/api/lote/${props.tool}`
const errMsg = (e: any) => e?.data?.statusMessage || e?.statusMessage || e?.message || 'Ocurrió un error.'

// El que está en proceso también aparece en la lista de pendientes.
const queued = computed(() => Math.max(0, (st.value?.pendingCount ?? 0) - (st.value?.current ? 1 : 0) - (st.value?.waiting ?? 0)))
const short = (p: string) => p.replace(/^.*?[\\/](Videos[\\/])/i, '$1')

async function load() {
  try { st.value = await $fetch<BatchStatus>(url) } catch {}
}

async function save(enabled: boolean) {
  err.value = ''
  saving.value = true
  try {
    st.value = await $fetch<BatchStatus>(url, { method: 'PUT', body: { enabled, settings: await props.getSettings() } })
  } catch (e) {
    err.value = errMsg(e)
  } finally {
    saving.value = false
  }
}

async function setEnabled(enabled: boolean) {
  err.value = ''
  try { st.value = await $fetch<BatchStatus>(url, { method: 'PUT', body: { enabled } }) } catch (e) { err.value = errMsg(e) }
}

async function retry() {
  try { st.value = await $fetch<BatchStatus>(`${url}/retry`, { method: 'POST' }) } catch (e) { err.value = errMsg(e) }
}

async function open(which: 'input' | 'output') {
  await $fetch(`${url}/open`, { method: 'POST', body: { which } }).catch(() => {})
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  load()
  timer = setInterval(load, 2000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<style scoped>
.live-dot { animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: 0.35; } }
</style>
