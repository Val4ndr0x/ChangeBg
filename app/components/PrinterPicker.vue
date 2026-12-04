<template>
  <section class="rounded-3xl bg-zinc-900 p-5 ring-1 ring-white/10">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 class="font-semibold text-white">Impresora</h3>
        <p class="mt-0.5 text-xs text-zinc-500">
          {{ isWindows
            ? 'Al pulsar «Imprimir», la foto sale directo en esta impresora (papel 10x15 si la impresora lo tiene).'
            : 'Impresora para la cola automática de impresión.' }}
        </p>
      </div>
      <button type="button" class="btn-ghost" :disabled="loading" @click="load">
        {{ loading ? 'Buscando…' : 'Actualizar' }}
      </button>
    </div>

    <div class="mt-4 flex flex-wrap gap-2">
      <select v-model="selected" class="field min-w-0 flex-1" :disabled="loading || busy || !!forcedByEnv" aria-label="Impresora" @change="save">
        <option :value="null">Predeterminada del sistema{{ defaultName ? ` (${defaultName})` : '' }}</option>
        <option v-for="p in printers" :key="p.name" :value="p.name">{{ p.name }}</option>
      </select>
      <button type="button" class="btn-ghost" :disabled="busy || loading" @click="testPrint">
        Imprimir prueba
      </button>
    </div>

    <p v-if="forcedByEnv" class="mt-2 text-xs text-zinc-500">Fijada por la variable PRINT_PRINTER_NAME: {{ forcedByEnv }}</p>
    <p v-if="onlyPdf" class="mt-2 text-xs text-amber-300">
      No hay ninguna impresora real instalada. Conecta la impresora, instala su driver y pulsa «Actualizar».
    </p>
    <p v-if="message" class="mt-2 text-xs" :class="message.ok ? 'text-emerald-400' : 'text-red-300'" role="status">{{ message.text }}</p>
  </section>
</template>

<script setup lang="ts">
interface PrinterInfo { name: string, isDefault: boolean }

const printers = ref<PrinterInfo[]>([])
const selected = ref<string | null>(null)
const forcedByEnv = ref<string | null>(null)
const isWindows = ref(false)
const loading = ref(false)
const busy = ref(false)
const message = ref<{ ok: boolean, text: string } | null>(null)

const defaultName = computed(() => printers.value.find((p) => p.isDefault)?.name)
const onlyPdf = computed(() => !loading.value && printers.value.length > 0 &&
  printers.value.every((p) => /pdf|xps|onenote|fax/i.test(p.name)))

const errText = (e: any, fallback: string) => e?.data?.statusMessage ?? e?.data?.message ?? fallback

async function load() {
  loading.value = true
  try {
    const r = await $fetch<{ platform: string, printers: PrinterInfo[], selected: string | null, forcedByEnv: string | null }>('/api/printers')
    printers.value = r.printers
    selected.value = r.selected
    forcedByEnv.value = r.forcedByEnv
    isWindows.value = r.platform === 'win32'
  } catch (e) {
    message.value = { ok: false, text: errText(e, 'No se pudieron listar las impresoras.') }
  } finally {
    loading.value = false
  }
}

async function save() {
  busy.value = true
  message.value = null
  try {
    await $fetch('/api/printers', { method: 'PUT', body: { printer: selected.value } })
    message.value = { ok: true, text: 'Impresora guardada ✓' }
  } catch (e) {
    message.value = { ok: false, text: errText(e, 'No se pudo guardar la impresora.') }
  } finally {
    busy.value = false
  }
}

async function testPrint() {
  busy.value = true
  message.value = null
  try {
    await $fetch('/api/printers/test', { method: 'POST' })
    message.value = { ok: true, text: 'Hoja de prueba enviada. El borde rojo debe llegar a las orillas del papel.' }
  } catch (e) {
    message.value = { ok: false, text: errText(e, 'No se pudo enviar la prueba.') }
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.field {
  @apply rounded-xl bg-black/40 px-3 py-2 text-sm text-white ring-1 ring-white/10 outline-none focus:ring-2 focus:ring-red-500 disabled:opacity-60;
}
.btn-ghost {
  @apply shrink-0 rounded-xl bg-white/[0.06] px-3 py-2 text-sm font-medium text-zinc-200 ring-1 ring-white/10 transition hover:text-white disabled:opacity-40;
}
</style>
