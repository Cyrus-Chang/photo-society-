<script setup lang="ts">
import { Camera, Check, ImagePlus, Minus, Plus, RotateCcw, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watchPostEffect } from 'vue'
import BaseModal from './BaseModal.vue'
import { loadImage, type LoadedImage } from '../utils/imageTools'
import { personalize, setAvatar } from '../utils/personalize'

const emit = defineEmits<{ close: [] }>()
const input = ref<HTMLInputElement>()
const canvas = ref<HTMLCanvasElement>()
const source = shallowRef<LoadedImage>()
const loading = ref(false)
const capturedPhoto = ref('')
const reviewing = computed(() => Boolean(capturedPhoto.value))
const usePhotoButton = ref<HTMLButtonElement>()
const shutterButton = ref<HTMLButtonElement>()
const error = ref('')
const saving = ref(false)
const zoom = ref(1)
const centerX = ref(0)
const centerY = ref(0)
const dragging = ref(false)
let readId = 0

// 用原图像素记录取景中心，预览画布直接作为快门输出，辅助线和遮罩不入图。
const side = computed(() => source.value ? Math.min(source.value.width, source.value.height) / zoom.value : 0)
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))
function position(x: number, y: number) {
  if (!source.value) return
  const half = side.value / 2
  centerX.value = clamp(x, half, source.value.width - half)
  centerY.value = clamp(y, half, source.value.height - half)
}

function reset() {
  zoom.value = 1
  if (source.value) position(source.value.width / 2, source.value.height / 2)
}

function draw() {
  const image = source.value
  const ctx = canvas.value?.getContext('2d')
  if (!image || !ctx) return
  const size = side.value
  ctx.fillStyle = '#0b0d10'
  ctx.fillRect(0, 0, 512, 512)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image.drawable, centerX.value - size / 2, centerY.value - size / 2, size, size, 0, 0, 512, 512)
}
watchPostEffect(draw)

async function openPhoto(file?: File) {
  if (reviewing.value) return
  const id = ++readId
  loading.value = true
  error.value = ''
  try {
    let image: LoadedImage
    if (file) image = await loadImage(file)
    else {
      const current = new Image()
      current.src = personalize.avatar
      await current.decode()
      image = { drawable: current, width: current.naturalWidth, height: current.naturalHeight, release: () => {} }
    }
    if (id !== readId || !image.width || !image.height) {
      image.release()
      if (id === readId) error.value = '无法读取照片尺寸，请换一张。'
      return
    }
    source.value?.release()
    source.value = image
    reset()
  } catch (cause) {
    if (id === readId) error.value = file && cause instanceof Error ? cause.message : '照片读取失败，请重新选择。'
  } finally {
    if (id === readId) loading.value = false
  }
}

function selectFile(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  field.value = ''
  if (file) void openPhoto(file)
}

function onDrop(event: DragEvent) {
  const file = event.dataTransfer?.files[0]
  if (file) void openPhoto(file)
}

function setZoom(value: number) {
  if (reviewing.value || loading.value) return
  zoom.value = clamp(Math.round(value * 100) / 100, 1, 5)
  position(centerX.value, centerY.value)
}

type Point = { x: number; y: number }
const pointers = new Map<number, Point>()
function gesture() {
  const [a, b = a] = pointers.values()
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) }
}

function startDrag(event: PointerEvent) {
  if (reviewing.value || loading.value || event.button !== 0 || pointers.size >= 2) return
  const target = event.currentTarget as HTMLElement
  target.focus({ preventScroll: true })
  target.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  dragging.value = true
}

function drag(event: PointerEvent) {
  if (!pointers.has(event.pointerId) || reviewing.value || loading.value) return
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const before = gesture()
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  const after = gesture()
  const anchorX = centerX.value + ((before.x - bounds.left) / bounds.width - 0.5) * side.value
  const anchorY = centerY.value + ((before.y - bounds.top) / bounds.height - 0.5) * side.value
  if (before.distance > 0) setZoom(zoom.value * after.distance / before.distance)
  position(anchorX - ((after.x - bounds.left) / bounds.width - 0.5) * side.value,
           anchorY - ((after.y - bounds.top) / bounds.height - 0.5) * side.value)
}

function endDrag(event: PointerEvent) {
  pointers.delete(event.pointerId)
  dragging.value = pointers.size > 0
}

function nudge(event: KeyboardEvent) {
  const move: Record<string, [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
  const direction = move[event.key]
  if (!direction || reviewing.value || loading.value) return
  event.preventDefault()
  const amount = side.value * (event.shiftKey ? 0.08 : 0.01)
  position(centerX.value + direction[0] * amount, centerY.value + direction[1] * amount)
}

async function capture() {
  if (!source.value || !canvas.value || loading.value || reviewing.value) return
  try {
    draw()
    const photo = canvas.value.toDataURL('image/jpeg', 0.9)
    if (!photo.startsWith('data:image/jpeg')) throw new Error('无法生成预览')
    error.value = ''
    capturedPhoto.value = photo
    await nextTick()
    usePhotoButton.value?.focus()
  } catch {
    error.value = '拍摄失败，请换一张照片试试。'
  }
}

async function retake() {
  capturedPhoto.value = ''
  error.value = ''
  await nextTick()
  shutterButton.value?.focus()
}

async function savePhoto() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    if (await setAvatar(capturedPhoto.value)) emit('close')
    else error.value = '浏览器存储空间不足，无法保存头像。'
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '头像暂时无法保存，请重试。'
  } finally {
    saving.value = false
  }
}

onMounted(() => { if (personalize.avatar) void openPhoto() })
onBeforeUnmount(() => {
  readId++
  source.value?.release()
})
</script>

<template>
  <BaseModal open size="camera" labelled-by="camera-title" @close="emit('close')">
    <section class="camera" :class="{ captured: reviewing }" @dragover.prevent @drop.prevent="onDrop">
      <div class="scene-header">
        <h2 id="camera-title">拍摄头像</h2>
        <button type="button" class="close" aria-label="退出拍摄" @click="emit('close')"><X :size="20" /></button>
      </div>
      <div class="camera-body">
        <img class="camera-shell" src="/camera-back.webp" alt="" draggable="false" />
        <div class="screen">
          <div class="screen-status" aria-hidden="true">
            <span>{{ reviewing ? '回放' : '实时取景' }}</span>
            <span v-if="source && !reviewing">{{ zoom.toFixed(2) }}×</span>
          </div>
          <div v-if="source" class="finder" :class="{ dragging }" :tabindex="reviewing ? undefined : 0"
            role="group" :aria-label="reviewing ? '头像成片' : '相机背屏，方向键可移动照片'"
            aria-describedby="camera-help" @pointerdown="startDrag" @pointermove="drag"
            @lostpointercapture="endDrag" @pointercancel="endDrag" @pointerup="endDrag"
            @wheel.prevent="setZoom(zoom - $event.deltaY * 0.002)" @keydown="nudge">
            <canvas v-if="!reviewing" ref="canvas" width="512" height="512" />
            <img v-if="reviewing" :src="capturedPhoto" alt="拍摄完成的头像" />
            <div class="lens" aria-hidden="true"><span v-if="!reviewing" /></div>
          </div>
          <button v-else type="button" class="empty-finder" :disabled="loading" @click="input?.click()">
            <ImagePlus :size="24" />{{ loading ? '正在读取…' : '放入照片' }}
          </button>
        </div>
        <button ref="shutterButton" type="button" class="shutter" aria-label="按下快门"
          :disabled="!source || loading || reviewing" @click="capture"><Camera :size="20" aria-hidden="true" /></button>
        <div v-if="source && !reviewing" class="camera-dial" role="group" aria-label="变焦拨轮">
          <button type="button" aria-label="放大" :disabled="zoom >= 5 || loading" @click="setZoom(zoom + 0.1)"><Plus :size="16" /></button>
          <button type="button" aria-label="缩小" :disabled="zoom <= 1 || loading" @click="setZoom(zoom - 0.1)"><Minus :size="16" /></button>
        </div>
      </div>
      <input ref="input" hidden type="file" accept="image/*" aria-label="选择头像照片" @change="selectFile" />
      <p id="camera-help" role="status">{{ reviewing ? '回看成片，满意后设为头像。' : source ? '拖动背屏里的照片构图。滚轮、双指或机身拨轮可以变焦。' : '选一张照片，或把照片拖进相机背屏。' }}</p>
      <p v-if="error" class="camera-error" role="alert">{{ error }}</p>
      <div v-if="reviewing" class="camera-actions">
        <button type="button" @click="retake"><RotateCcw :size="16" />重拍</button>
        <button ref="usePhotoButton" type="button" class="use-photo" :disabled="saving" @click="savePhoto"><Check :size="17" />{{ saving ? '正在保存…' : '设为头像' }}</button>
      </div>
      <div v-else-if="source" class="camera-actions">
        <button type="button" :disabled="loading" @click="input?.click()"><ImagePlus :size="16" />换一张</button>
        <button type="button" :disabled="loading" @click="reset"><RotateCcw :size="16" />重置构图</button>
      </div>
    </section>
  </BaseModal>
</template>

<style scoped>
.camera { color: #f4f1ea; width: min(100%, max(320px, (100dvh - 165px) * 1.5)); margin: 0 auto; }
.scene-header { display: flex; align-items: center; justify-content: space-between; margin: 0 0 10px; }
.scene-header h2 { margin: 0; font-size: clamp(16px, 2.5vw, 23px); font-weight: 600; }
.camera button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; color: inherit; background: transparent; }
.camera button:disabled { opacity: .45; cursor: default; }
.close { width: 42px; height: 42px; border-radius: 50%; }
.close:hover { background: #ffffff14; }
.camera-body {
  position: relative; isolation: isolate; width: 100%; aspect-ratio: 3 / 2;
  filter: drop-shadow(0 24px 24px #0009);
  --screen-left: 10.55%; --screen-top: 32.2%; --screen-width: 61.6%; --screen-height: 60.4%;
}
.camera-shell { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; border-radius: 16px; }
.screen {
  position: absolute; left: var(--screen-left); top: var(--screen-top); width: var(--screen-width); height: var(--screen-height);
  display: grid; grid-template-rows: auto minmax(0, 1fr); justify-items: center; overflow: hidden;
  padding: 0 3px 3px; border-radius: 3px; background: #080d10; color: #edf5ed;
}
.screen-status { width: 100%; display: flex; justify-content: space-between; padding: 2px 5px; font: 500 clamp(8px, 1.5vw, 13px)/1.2 ui-monospace, monospace; }
.finder {
  position: relative; height: 100%; max-width: 100%; aspect-ratio: 1; overflow: hidden;
  touch-action: none; cursor: grab; user-select: none;
}
.finder.dragging { cursor: grabbing; }
.captured .finder { cursor: default; }
.finder :is(canvas, img) { display: block; width: 100%; height: 100%; pointer-events: none; }
.lens { position: absolute; inset: 0; border-radius: 50%; box-shadow: 0 0 0 100vmax #04090dbf, inset 0 0 0 1px #fff9ead9; overflow: hidden; pointer-events: none; }
.lens span { position: absolute; inset: 33.333%; opacity: 0; }
.lens span::before, .lens span::after { content: ""; position: absolute; border: 0 solid #ffffff73; }
.lens span::before { inset: -100% 0; border-width: 0 1px; }
.lens span::after { inset: 0 -100%; border-width: 1px 0; }
.dragging .lens span, .finder:focus-visible .lens span { opacity: 1; }
.camera .empty-finder { flex-direction: column; align-self: stretch; width: 100%; font-size: clamp(11px, 2vw, 15px); }
.camera .empty-finder:hover { color: #f5b297; }
.camera .shutter {
  position: absolute; top: 15.5%; left: 84.2%; transform: translate(-50%, -50%); border-radius: 50%;
  width: 8.7%; min-width: 34px; aspect-ratio: 2 / 1; min-height: 28px; border: 1px solid #a8afad;
  background: radial-gradient(ellipse at 42% 25%, #50565a, #22272a 68%, #0a0d10);
  box-shadow: 0 3px 0 #090b0c, 0 0 0 4px #15191c, inset 0 1px 2px #ffffff55;
}
.camera .shutter:not(:disabled):hover { color: #ffc8af; border-color: #eab797; }
.camera .shutter:not(:disabled):active { transform: translate(-50%, -46%); }
.camera-dial {
  position: absolute; top: 68.6%; left: 83.7%; transform: translate(-50%, -50%);
  width: clamp(36px, 10%, 80px); aspect-ratio: 1; display: grid;
  border-radius: 50%; background: #24282b; border: 1px solid #959a966b;
  box-shadow: 0 0 0 3px #151719, inset 0 0 8px #000; overflow: hidden;
}
.camera-dial button + button { border-top: 1px solid #ffffff30; }
.camera-dial button:enabled:hover { background: #fff2; }
.camera p { margin: 8px 0; text-align: center; font-size: 13px; color: #c9cdd1; }
.camera .camera-error { color: #ffb097; }
.camera-actions { display: flex; align-items: center; justify-content: center; gap: 12px; margin-top: 12px; }
.camera-actions button { min-height: 40px; padding: 0 14px; border: 1px solid #ffffff2b; border-radius: 99px; font-size: 13px; }
.camera-actions button:enabled:hover { border-color: #f0a680; }
.camera-actions .use-photo { background: #f5ab88; color: #181410; font-weight: 600; }
.captured .screen::after { content: ""; position: absolute; inset: 0; pointer-events: none; background: #020405; animation: shutter .36s ease-out both; }
@keyframes shutter { 0% { opacity: 0; } 22%, 48% { opacity: 1; } 100% { opacity: 0; } }
@media (prefers-reduced-motion: no-preference) {
  .camera-body { animation: raise-camera .38s cubic-bezier(.2,.75,.25,1) both; }
  @keyframes raise-camera { from { transform: translateY(52px) scale(.94) rotate(-2deg); opacity: 0; } }
}
@media (prefers-reduced-motion: reduce) { .captured .screen::after { display: none; } }
</style>
