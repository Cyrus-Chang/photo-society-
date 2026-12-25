<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, RotateCcw, Upload } from 'lucide-vue-next'
import BaseModal from './BaseModal.vue'
import { fileToCompressedDataUrl } from '../utils/imageTools'
import {
  WALLPAPER_PRESETS,
  closeWallpaperPicker,
  personalize,
  setWallpaper,
  wallpaperPickerOpen,
  type WallpaperChoice,
  type WallpaperPreset
} from '../utils/personalize'
import { isCertifiedPhotographer } from '../utils/session'

const busy = ref(false)
const error = ref('')
const uploadInput = ref<HTMLInputElement | null>(null)

const current = computed(() => personalize.wallpaper)

function isActive(id: string) {
  const value = current.value
  return value?.kind === 'preset' && value.id === id
}

function isCustomActive() {
  return current.value?.kind === 'custom'
}

function presetStyle(preset: WallpaperPreset) {
  return { backgroundImage: preset.kind === 'gradient' ? preset.value : `url("${preset.value}")` }
}

async function saveChoice(getChoice: () => WallpaperChoice | Promise<WallpaperChoice>) {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    if (!await setWallpaper(await getChoice())) error.value = '浏览器存储空间不足，无法保存壁纸。'
  } catch (err) {
    error.value = err instanceof Error ? err.message : '壁纸暂时无法保存，请重试。'
  } finally {
    busy.value = false
  }
}

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  await saveChoice(async () => ({ kind: 'custom', dataUrl: await fileToCompressedDataUrl(file, { maxEdge: 1920, quality: 0.8 }) }))
}
</script>

<template>
  <BaseModal :open="wallpaperPickerOpen" labelled-by="wp-title" size="lg" @close="closeWallpaperPicker">
    <div class="wp">
      <span class="wp-kicker">PERSONAL / WALLPAPER</span>
      <h2 id="wp-title">换一张壁纸</h2>
      <p class="wp-copy">{{ isCertifiedPhotographer ? '选好的壁纸会同步到你的公开主页。' : '用在个人信息和我的约拍，保存在当前浏览器。' }}</p>

      <div class="wp-grid">
        <button
          v-for="preset in WALLPAPER_PRESETS"
          :key="preset.id"
          class="wp-tile"
          :class="{ 'is-active': isActive(preset.id) }"
          type="button"
          :aria-pressed="isActive(preset.id)"
          :disabled="busy"
          @click="saveChoice(() => ({ kind: 'preset', id: preset.id }))"
        >
          <span class="wp-thumb" :style="presetStyle(preset)">
            <Check v-if="isActive(preset.id)" :size="14" aria-hidden="true" />
          </span>
          <span class="wp-meta"><strong>{{ preset.name }}</strong><small>{{ preset.note }}</small></span>
        </button>

        <button class="wp-tile" :class="{ 'is-active': isCustomActive() }" type="button" :aria-pressed="isCustomActive()" :disabled="busy" @click="uploadInput?.click()">
          <span class="wp-thumb wp-thumb--empty"><Upload :size="18" aria-hidden="true" /></span>
          <span class="wp-meta"><strong>{{ busy ? '正在处理…' : '上传自己的图' }}</strong><small>长边最长 1920 像素</small></span>
        </button>
      </div>

      <input ref="uploadInput" type="file" accept="image/*" hidden @change="onFile" />

      <p v-if="error" class="wp-error" role="status">{{ error }}</p>

      <div class="wp-foot">
        <button class="wp-reset" type="button" :disabled="busy" @click="saveChoice(() => null)"><RotateCcw :size="14" aria-hidden="true" />恢复默认</button>
        <button class="wp-done" type="button" @click="closeWallpaperPicker">好了</button>
      </div>
    </div>
  </BaseModal>
</template>

<style scoped>
.wp-kicker { font: 9px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .22em; color: #e98b6b; }
.wp h2 { margin: 10px 0 8px; font-family: 'Noto Serif SC', 'Songti SC', serif; font-size: clamp(24px, 3vw, 32px); font-weight: 600; line-height: 1.2; letter-spacing: -.03em; color: #eef2f5; }
.wp-copy { margin: 0 0 18px; color: rgba(238, 242, 245, .56); font-size: 12px; line-height: 1.75; }

.wp-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.wp-tile {
  display: grid; gap: 0; padding: 0; overflow: hidden; text-align: left;
  border: 1px solid rgba(238, 242, 245, .12); border-radius: 14px;
  background: rgba(238, 242, 245, .03); color: #eef2f5;
  transition: border-color .2s ease, transform .2s ease, background .2s ease;
}
.wp-tile:hover { border-color: rgba(233, 139, 107, .5); transform: translateY(-1px); }
.wp-tile.is-active { border-color: rgba(233, 139, 107, .92); background: rgba(233, 139, 107, .08); box-shadow: 0 0 0 1px rgba(233, 139, 107, .45); }
.wp-thumb { position: relative; display: grid; place-items: center; aspect-ratio: 16 / 10; background-color: #0d1218; background-position: center; background-size: cover; }
.wp-thumb svg { box-sizing: content-box; padding: 3px; border-radius: 50%; background: #e9896b; color: #12181c; }
.wp-thumb--empty { background: rgba(238, 242, 245, .05); color: rgba(238, 242, 245, .62); }
.wp-meta { display: grid; gap: 2px; padding: 8px 10px 10px; }
.wp-meta strong { font-size: 12px; font-weight: 500; }
.wp-meta small { font-size: 10px; color: rgba(238, 242, 245, .42); }

.wp-error { margin: 12px 0 0; color: #f0a48f; font-size: 11.5px; line-height: 1.6; }

.wp-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 20px; }
.wp-reset {
  display: inline-flex; align-items: center; gap: 7px; min-height: 40px; padding: 0 14px;
  border: 1px solid rgba(238, 242, 245, .16); border-radius: 999px; background: transparent;
  color: rgba(238, 242, 245, .7); font-size: 12px; transition: border-color .2s ease, color .2s ease;
}
.wp-reset:hover { border-color: rgba(238, 242, 245, .34); color: #eef2f5; }
.wp-done {
  min-height: 40px; padding: 0 22px; border: 0; border-radius: 999px;
  background: linear-gradient(135deg, #f2a080, #e98b6b 60%, #d9734f); color: #1b2225;
  font-size: 12px; font-weight: 700;
}

@media (max-width: 620px) {
  .wp-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wp-foot { flex-direction: column-reverse; align-items: stretch; }
  .wp-reset, .wp-done { justify-content: center; text-align: center; }
}
@media (prefers-reduced-motion: reduce) {
  .wp-tile:hover { transform: none; }
}
</style>
