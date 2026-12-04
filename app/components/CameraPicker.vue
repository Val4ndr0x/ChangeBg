<template>
  <section class="rounded-3xl bg-zinc-900 p-5 ring-1 ring-white/10">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 class="font-semibold text-white">Cámara</h3>
        <p class="mt-0.5 text-xs text-zinc-500">Se guarda en este equipo. La usan todos los eventos al tomar la foto.</p>
      </div>
      <span
        class="inline-flex items-center gap-1.5 rounded-full bg-black/50 px-2.5 py-1 text-[11px] font-medium ring-1 ring-white/10"
        :class="source.kind === 'canon' ? 'text-sky-300' : 'text-zinc-300'"
      >
        <span class="h-1.5 w-1.5 rounded-full" :class="source.kind === 'canon' ? 'bg-sky-400' : 'bg-zinc-400'" aria-hidden="true" />
        {{ source.kind === 'canon' ? 'Canon EOS R50 V · WiFi' : 'Cámara del equipo' }}
      </span>
    </div>

    <div class="mt-4 grid gap-3 sm:grid-cols-2">
      <button
        type="button"
        class="opt"
        :class="source.kind === 'webcam' ? 'opt-on' : ''"
        :aria-pressed="source.kind === 'webcam'"
        @click="chooseWebcam"
      >
        <span class="font-medium text-white">Cámara del equipo</span>
        <span class="text-xs text-zinc-500">Webcam integrada o cámara por USB</span>
      </button>
      <button
        type="button"
        class="opt"
        :class="source.kind === 'canon' ? 'opt-on' : ''"
        :aria-pressed="source.kind === 'canon'"
        @click="chooseCanon"
      >
        <span class="font-medium text-white">Canon EOS R50 V por WiFi</span>
        <span class="text-xs text-zinc-500">Vista en vivo y disparo a resolución completa</span>
      </button>
    </div>

    <!-- Webcam: elegir cuál -->
    <div v-if="source.kind === 'webcam'" class="mt-4">
      <label class="text-xs font-medium text-zinc-400" for="webcam-select">Dispositivo</label>
      <div class="mt-1.5 flex gap-2">
        <select id="webcam-select" :value="source.deviceId ?? ''" class="field" @change="onWebcamChange">
          <option value="">Predeterminada del navegador</option>
          <option v-for="d in webcams" :key="d.deviceId" :value="d.deviceId">{{ d.label || 'Cámara sin nombre' }}</option>
        </select>
        <button type="button" class="btn-ghost" @click="detectWebcams">Detectar</button>
      </div>
      <p v-if="webcamMsg" class="mt-1.5 text-[11px] text-zinc-500">{{ webcamMsg }}</p>
    </div>

    <!-- Canon por WiFi -->
    <div v-else class="mt-4">
      <label class="text-xs font-medium text-zinc-400" for="canon-ip">IP de la cámara</label>
      <div class="mt-1.5 flex gap-2">
        <input
          id="canon-ip"
          v-model="ipDraft"
          inputmode="decimal"
          placeholder="192.168.1.20"
          class="field"
          @change="saveIp"
          @keydown.enter="testCanon"
        >
        <button type="button" class="btn-ghost" :disabled="testing || !ipDraft.trim()" @click="testCanon">
          {{ testing ? 'Probando…' : 'Probar conexión' }}
        </button>
      </div>
      <p v-if="testResult" class="mt-2 text-xs" :class="testResult.ok ? 'text-emerald-400' : 'text-red-300'" role="status">
        {{ testResult.text }}
      </p>

      <div v-if="testResult?.ok" class="mt-3 overflow-hidden rounded-2xl bg-black ring-1 ring-white/10">
        <img :src="previewUrl" alt="Vista en vivo de la Canon" class="mx-auto max-h-56 w-full object-contain">
      </div>

      <details class="mt-3 text-xs text-zinc-400">
        <summary class="cursor-pointer text-zinc-300">Cómo conectar la R50 V</summary>
        <ol class="mt-2 list-decimal space-y-1 pl-4">
          <li>Activa CCAPI en la cámara una sola vez con la herramienta de activación de Canon (programa Canon Developer, gratis).</li>
          <li>En la cámara: <em>Red › Conexión WiFi › Remote control (EOS Utility / CCAPI)</em> y únela a la misma red WiFi que este equipo.</li>
          <li>Escribe aquí la IP que muestra la pantalla de la cámara y pulsa «Probar conexión».</li>
          <li>Pon la cámara en modo foto (no video) y calidad JPEG. Para que la foto llegue más rápido usa JPEG «M» o «S1».</li>
          <li>Desactiva el apagado automático de la cámara durante el evento.</li>
        </ol>
      </details>
    </div>
  </section>
</template>

<script setup lang="ts">
const { source, setSource, canonQuery } = useCameraSource()

const webcams = ref<MediaDeviceInfo[]>([])
const webcamMsg = ref<string | null>(null)
const ipDraft = ref('')
const lastIp = ref('')
const testing = ref(false)
const testResult = ref<{ ok: boolean, text: string } | null>(null)
const previewNonce = ref(0)

const previewUrl = computed(() => `/api/camera/canon/liveview?${canonQuery(ipDraft.value)}&n=${previewNonce.value}`)

watch(source, (s) => {
  if (s.kind === 'canon') { ipDraft.value = s.ip; lastIp.value = s.ip }
}, { immediate: true })
// Si cambia la IP, la prueba anterior ya no vale (y se corta la vista previa).
watch(ipDraft, (v) => { if (v.trim() !== lastIp.value.trim()) testResult.value = null })

function chooseWebcam() {
  if (source.value.kind !== 'webcam') setSource({ kind: 'webcam', deviceId: null })
  testResult.value = null
}

function chooseCanon() {
  if (source.value.kind !== 'canon') setSource({ kind: 'canon', ip: ipDraft.value || lastIp.value })
}

function onWebcamChange(e: Event) {
  setSource({ kind: 'webcam', deviceId: (e.target as HTMLSelectElement).value || null })
}

async function listWebcams() {
  const all = await navigator.mediaDevices?.enumerateDevices?.() ?? []
  webcams.value = all.filter((d) => d.kind === 'videoinput' && d.deviceId)
}

/** Las etiquetas solo aparecen tras dar permiso, por eso se pide un instante la cámara. */
async function detectWebcams() {
  webcamMsg.value = null
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
    s.getTracks().forEach((t) => t.stop())
    await listWebcams()
    webcamMsg.value = webcams.value.length ? `${webcams.value.length} cámara(s) encontradas.` : 'No se encontraron cámaras.'
  } catch {
    webcamMsg.value = 'No se pudo acceder a la cámara. Revisa los permisos del navegador.'
  }
}

function saveIp() {
  lastIp.value = ipDraft.value.trim()
  setSource({ kind: 'canon', ip: lastIp.value })
}

async function testCanon() {
  if (!ipDraft.value.trim()) return
  saveIp()
  testing.value = true
  testResult.value = null
  try {
    const info = await $fetch<{ model: string }>(`/api/camera/canon/status?${canonQuery(ipDraft.value)}`)
    testResult.value = { ok: true, text: `Conectada: ${info.model}` }
    previewNonce.value++
  } catch (e: any) {
    testResult.value = { ok: false, text: e?.data?.statusMessage ?? e?.data?.message ?? 'No se pudo conectar con la cámara.' }
  } finally {
    testing.value = false
  }
}

onMounted(() => { listWebcams().catch(() => {}) })
</script>

<style scoped>
.opt {
  @apply flex flex-col items-start gap-0.5 rounded-2xl bg-black/30 px-4 py-3 text-left ring-1 ring-white/10 transition hover:ring-white/25;
}
.opt-on {
  @apply ring-2 ring-red-500;
}
.field {
  @apply w-full rounded-xl bg-black/40 px-3 py-2 text-sm text-white ring-1 ring-white/10 outline-none focus:ring-2 focus:ring-red-500;
}
.btn-ghost {
  @apply shrink-0 rounded-xl bg-white/[0.06] px-3 py-2 text-sm font-medium text-zinc-200 ring-1 ring-white/10 transition hover:text-white disabled:opacity-40;
}
</style>
