<script lang="ts">
import type { GuestMatchWork } from '../services/api'

const TRIAL_KEY = 'paishe.guest-match.v1'
let lastWorks: GuestMatchWork[] | undefined

function restoreWorks(): GuestMatchWork[] {
  if (lastWorks) return lastWorks
  try {
    const stored = JSON.parse(sessionStorage.getItem(TRIAL_KEY) || '[]')
    return Array.isArray(stored) ? stored : []
  } catch {
    return []
  }
}
</script>

<script setup lang="ts">
import { ArrowUpRight, ImagePlus, Sparkles, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { getGuestMatches } from '../services/api'
import { isAuthed } from '../utils/session'

const props = defineProps<{ selectedId: string }>()
const emit = defineEmits<{ close: [] }>()
const router = useRouter()
const dialog = ref<HTMLDialogElement>()
const title = ref<HTMLElement>()
const mode = ref<'text' | 'image'>('text')
const text = ref('')
const image = shallowRef<File>()
const works = shallowRef(restoreWorks())
const status = ref<'idle' | 'loading' | 'empty' | 'error'>('idle')
const error = ref('')
const controller = new AbortController()
const input = computed(() => mode.value === 'text' ? text.value.trim() : image.value)

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => {
  controller.abort()
  dialog.value?.close()
})

function setMode(value: typeof mode.value) {
  mode.value = value
  status.value = 'idle'
  error.value = ''
  if (value === 'text') image.value = undefined
}

function selectImage(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  image.value = undefined
  status.value = 'idle'
  error.value = ''
  if (!file) return
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) error.value = '请选择 JPG、PNG 或 WebP 图片。'
  else if (file.size > 5 * 1024 * 1024) error.value = '参考图不能超过 5 MB。'
  if (error.value) field.value = ''
  else image.value = file
}

async function run() {
  const value = input.value
  if (!value || works.value.length || status.value === 'loading') return
  if (typeof value === 'string' && value.length < 2) {
    error.value = '请用至少两个字描述想拍的画面。'
    return
  }
  status.value = 'loading'
  error.value = ''
  try {
    const results = await getGuestMatches(value, controller.signal)
    if (controller.signal.aborted) return
    if (!results.length) {
      status.value = 'empty'
      return
    }
    works.value = lastWorks = results
    status.value = 'idle'
    image.value = undefined
    text.value = ''
    try {
      sessionStorage.setItem(TRIAL_KEY, JSON.stringify(results))
    } catch {
      // 浏览器禁用存储时，仍可在当前页面会话中完成登录往返。
    }
    await nextTick()
    title.value?.focus()
  } catch (cause) {
    if (controller.signal.aborted) return
    status.value = 'error'
    error.value = cause instanceof Error ? cause.message : '匹配服务暂时不可用，请稍后重试。'
  }
}

function nextStep(id: string) {
  if (isAuthed.value) return { name: 'work', params: { id } }
  const redirect = router.resolve({ name: 'home', query: { trial: '1', work: id } }).fullPath
  return { name: 'login', query: { redirect } }
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="guest-match" aria-labelledby="guest-match-title" @close="emit('close')" @wheel.stop>
      <button class="guest-close" type="button" aria-label="关闭访客试用" @click="dialog?.close()"><X :size="20" /></button>
      <h2 id="guest-match-title" ref="title" tabindex="-1">{{ works.length ? '这次匹配的作品' : '试一次作品匹配' }}</h2>
      <template v-if="works.length">
        <p v-if="!isAuthed">喜欢哪一张？登录后回到本次结果，即可继续约拍。</p>
        <ol class="guest-works" aria-label="推荐的公开作品">
          <li v-for="work in works" :key="work.id" :class="{ selected: work.id === props.selectedId }">
            <img :src="work.imageUrl" :alt="work.title" />
            <div>
              <h3>{{ work.title }}</h3>
              <p>{{ work.reason }}</p>
              <RouterLink class="guest-next" :to="nextStep(work.id)" :autofocus="work.id === props.selectedId">
                {{ isAuthed ? '查看作品与约拍' : '登录后继续' }} <ArrowUpRight :size="15" aria-hidden="true" />
              </RouterLink>
            </div>
          </li>
        </ol>
      </template>
      <template v-else>
        <p>用一句需求或一张参考图，看看最多三张相近的公开作品。</p>
        <form class="guest-form" :aria-busy="status === 'loading'" @submit.prevent="run">
          <div class="guest-modes" role="group" aria-label="匹配方式">
            <button type="button" :aria-pressed="mode === 'text'" :disabled="status === 'loading'" @click="setMode('text')">一句需求</button>
            <button type="button" :aria-pressed="mode === 'image'" :disabled="status === 'loading'" @click="setMode('image')"><ImagePlus :size="15" aria-hidden="true" />参考图</button>
          </div>
          <label v-if="mode === 'text'" class="guest-field">
            <span>想拍什么样的照片？</span>
            <textarea v-model="text" rows="3" maxlength="160" placeholder="例如：想拍一组灯笼夜景里的古风人像" :disabled="status === 'loading'" />
          </label>
          <label v-else class="guest-field">
            <span>选一张参考图</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" :disabled="status === 'loading'" aria-describedby="guest-image-note" @change="selectImage" />
            <small id="guest-image-note">JPG、PNG 或 WebP，最大 5 MB。图片仅用于本次匹配。</small>
          </label>
          <button type="submit" class="guest-submit" :disabled="status === 'loading' || !input">
            <Sparkles :size="16" aria-hidden="true" />{{ status === 'loading' ? '正在匹配…' : '匹配公开作品' }}
          </button>
        </form>
        <p v-if="status === 'loading'" class="sr-only" role="status">正在查找相近的公开作品。</p>
        <p v-if="status === 'empty'" class="guest-feedback" role="status">这次没有找到相近的公开作品。换个描述或换张参考图，再试一次。</p>
        <p v-if="error" class="guest-feedback" role="alert">{{ error }}</p>
      </template>
    </dialog>
  </Teleport>
</template>

<style scoped>
.guest-match {
  box-sizing: border-box;
  width: min(680px, calc(100% - 32px));
  max-height: calc(100dvh - 32px);
  padding: clamp(20px, 4vw, 34px);
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid #625044;
  border-radius: 16px;
  color: #f2eee7;
  background: #131b22;
}
.guest-match::backdrop { background: rgba(5, 9, 13, .8); }
.guest-match h2 { margin: 0 40px 6px 0; font: 500 clamp(23px, 4vw, 34px)/1.2 var(--display, serif); }
.guest-match p { margin: 0; color: #d0c6bb; }
.guest-close { position: absolute; top: 14px; right: 14px; display: grid; place-items: center; width: 38px; height: 38px; border: 1px solid #625044; border-radius: 50%; color: inherit; background: transparent; cursor: pointer; }
.guest-form, .guest-field { display: grid; gap: 10px; }
.guest-form { margin-top: 22px; gap: 16px; }
.guest-modes { display: flex; flex-wrap: wrap; gap: 8px; }
.guest-modes button, .guest-submit, .guest-next { display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 6px 13px; border-radius: 8px; font: inherit; cursor: pointer; }
.guest-modes button { border: 1px solid #6b625a; color: inherit; background: transparent; }
.guest-modes button[aria-pressed='true'] { border-color: #e5a383; color: #ffd1b9; background: #362a28; }
.guest-field textarea, .guest-field input { min-width: 0; width: 100%; box-sizing: border-box; padding: 10px; border: 1px solid #6b625a; border-radius: 8px; background: #0e161d; color: inherit; font: inherit; }
.guest-field textarea { resize: vertical; }
.guest-field small { color: #d0c6bb; }
.guest-submit { justify-self: start; border: 0; color: #161014; background: #e5a383; font-weight: 650; }
.guest-match button:disabled { opacity: .65; cursor: default; }
.guest-match :focus-visible { outline: 2px solid #ffc7a9; outline-offset: 3px; }
.guest-match .guest-feedback { margin-top: 16px; color: #ffd1b9; }
.guest-works { display: grid; gap: 10px; margin: 18px 0 0; padding: 0; list-style: none; }
.guest-works li { display: grid; grid-template-columns: minmax(0, 130px) minmax(0, 1fr); gap: 12px; align-items: center; padding: 8px; border: 1px solid #474541; border-radius: 10px; }
.guest-works li.selected { border-color: #e5a383; }
.guest-works img { width: 100%; height: 104px; object-fit: cover; border-radius: 6px; }
.guest-works h3 { margin: 0 0 4px; font-size: 16px; }
.guest-works p { font-size: 13px; }
.guest-next { padding-inline: 0; color: #ffc7a9; font-size: 14px; }
@media (max-width: 480px) {
  .guest-works li { grid-template-columns: 80px minmax(0, 1fr); }
}
</style>
