<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { readSessionAccount } from '../services/api'
import { getPhotographerCertification, submitPhotographerCertification, type PhotographerCertification } from '../services/studio'
import { resumeSession } from '../utils/session'

const status = ref<PhotographerCertification>()
const files = ref<File[]>([])
const consent = ref(false)
const busy = ref(false)
const error = ref('')
const controller = new AbortController()
const canApply = computed(() => status.value && !['pending_review', 'approved'].includes(status.value.status))

function errorText(failure: unknown) {
  return failure instanceof Error && !['TypeError', 'TimeoutError'].includes(failure.name)
    ? failure.message : '暂时无法处理摄影师认证，请重试。'
}

async function refresh() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    status.value = await getPhotographerCertification(controller.signal)
    if (status.value.status === 'approved' && !controller.signal.aborted) {
      const account = await readSessionAccount()
      if (!controller.signal.aborted) resumeSession(account)
    }
  } catch (failure) {
    if (!controller.signal.aborted) error.value = errorText(failure)
  } finally {
    busy.value = false
  }
}

function selectWorks(event: Event) {
  const target = event.currentTarget as HTMLInputElement
  files.value = Array.from(target.files ?? [])
  error.value = ''
  if (files.value.length !== 3 || files.value.some(file => file.size > 2 * 1024 * 1024)) {
    error.value = '请选择 3 张 JPG 或 PNG 作品，单张最多 2 MiB。'
    files.value = []
    target.value = ''
  }
}

function encode(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('无法读取图片，请重新选择。'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.readAsDataURL(file)
  })
}

async function apply() {
  if (busy.value || !canApply.value || !consent.value || files.value.length !== 3) return
  busy.value = true
  error.value = ''
  try {
    const samples = await Promise.all(files.value.map(encode))
    status.value = await submitPhotographerCertification(samples, controller.signal)
    files.value = []
  } catch (failure) {
    if (!controller.signal.aborted) error.value = errorText(failure)
  } finally {
    busy.value = false
  }
}

onMounted(refresh)
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <section class="certification" aria-labelledby="certification-heading">
    <h2 id="certification-heading">摄影师认证</h2>
    <p v-if="status?.status === 'pending_review'" role="status">AI 初审通过（{{ status.score }} 分），正在等待人工审核。</p>
    <p v-else-if="status?.status === 'below_threshold'" role="status">AI 初审为 {{ status.score }} 分，及格线 {{ status.passScore }} 分。可以更换作品再提交。</p>
    <p v-else-if="status?.status === 'needs_changes'" role="status">人工审核需要补充资料。{{ status.reviewerNote }}</p>
    <p v-else-if="status?.status === 'approved'" role="status">认证已通过，正在打开工作台。</p>
    <p v-else-if="!status && busy" role="status">正在读取认证状态…</p>
    <form v-if="canApply" @submit.prevent="apply">
      <p>上传 3 张原创作品。AI 初审平均分达到 70 分后，进入人工审核。</p>
      <label>选择作品（JPG / PNG，单张最多 2 MiB）
        <input :key="status?.id" type="file" accept="image/jpeg,image/png" multiple :disabled="busy" @change="selectWorks" />
      </label>
      <label class="certification-consent"><input v-model="consent" type="checkbox" :disabled="busy" />我有权提交这些作品，并同意用于 AI 评分和人工审核。</label>
      <button type="submit" class="button button-primary" :disabled="busy || !consent || files.length !== 3">{{ busy ? 'AI 初审中…' : '提交认证' }}</button>
    </form>
    <button v-else-if="!status || status.status === 'pending_review' || error" type="button" class="button button-ghost" :disabled="busy" @click="refresh">刷新审核状态</button>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.certification, .certification form { display: grid; gap: 12px; justify-items: start; }
.certification form label { display: grid; gap: 6px; }
.certification input[type=file] { max-width: 100%; }
.certification form .certification-consent { display: flex; align-items: baseline; gap: 8px; }
.certification p { margin: 0; }
</style>
