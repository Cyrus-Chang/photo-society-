<script setup lang="ts">
import { ImagePlus, Plus, Trash2, X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import BaseModal from '../../components/BaseModal.vue'
import { resolveWorkImage } from '../../utils/media'
import { isCertifiedPhotographer, session } from '../../utils/session'
import { uploadLabels, useStudioUploads } from '../../utils/studioUploads'
import type { PhotographerStudioStore } from './usePhotographerStudio'

const props = defineProps<{ store: PhotographerStudioStore }>()
const emit = defineEmits<{ (event: 'unauthorized'): void }>()

const uploadOpen = ref(false)
const uploadInput = ref<HTMLInputElement | null>(null)
const batchBusy = ref(false)
const selectedStyles = ref<string[]>([])
const selectedTypes = ref<string[]>([])
const place = ref('')
const city = ref('')
const pendingHide = ref('')
const styleOptions = ['蓝调', '暖调', '纪实', '夜景', '旅行', '高饱和', '自然光', '生活感']
const typeOptions = ['人像', '建筑', '风景', '活动', '街头', '静物', '美食', '户外']
const indexStatus: Record<string, string> = {
  pending: '等待加入搜索',
  indexed: '已加入搜索',
  failed: '搜索更新失败，将自动重试'
}

const portfolio = computed(() => props.store.studio.value?.portfolio ?? [])
const legacyWorks = computed(() => props.store.studio.value?.legacyWorks ?? [])
const publishedCount = computed(() => items.value.filter((item) => item.state === 'published').length)
const canPublish = computed(() => items.value.some((item) => item.state === 'queued' || item.state === 'failed'))

const { items, notice, append, save, cancel, reset } = useStudioUploads(
  (work) => { props.store.addWork(work) },
  () => emit('unauthorized')
)

function selectFiles(event: Event) {
  const input = event.target as HTMLInputElement
  append(Array.from(input.files ?? []))
  input.value = ''
}

function currentTags() {
  return { styles: [...selectedStyles.value], types: [...selectedTypes.value], location: place.value.trim(), city: city.value.trim() }
}

function closeUpload() {
  uploadOpen.value = false
}

function openUpload() {
  uploadOpen.value = true
}

async function saveAll() {
  if (batchBusy.value) return
  batchBusy.value = true
  const tags = currentTags()
  try {
    for (const item of [...items.value]) {
      if (items.value.includes(item)) await save(item, tags)
    }
    if (items.value.length && items.value.every((item) => item.state === 'published')) {
      reset()
      uploadOpen.value = false
    }
  } finally {
    batchBusy.value = false
  }
}

async function confirmHide(id: string, title: string) {
  pendingHide.value = ''
  const ok = await props.store.hideWork({ id, title })
  if (!ok) pendingHide.value = ''
}
</script>

<template>
  <section class="pf-panel" aria-labelledby="profile-portfolio-heading">
    <div class="pf-head">
      <span>04</span>
      <h2 id="profile-portfolio-heading">我的作品集</h2>
      <small>上传新作品与管理已发布作品</small>
    </div>

    <div v-if="!session.orderAccountId" class="pf-card">
      <p>登录拍社账号并完成摄影师认证后，可以在这里上传和管理公开作品。</p>
      <RouterLink class="button button-primary" :to="{ name: 'login', query: { redirect: '/profile#portfolio', orderSession: '1' } }">登录拍社</RouterLink>
    </div>

    <div v-else-if="!isCertifiedPhotographer" class="pf-card">
      <p>摄影师认证通过后，作品集上传与下架会出现在这里。</p>
      <p class="pf-hint">请在摄影师工作台提交认证。</p>
    </div>

    <template v-else>
      <p v-if="store.state.value === 'loading'" class="pf-state" role="status">正在读取作品集…</p>
      <div v-else-if="store.state.value === 'failed'" class="pf-card pf-card--failed" role="alert">
        <p>{{ store.error.value || '暂时无法读取作品集，请稍后重试。' }}</p>
        <button class="button button-ghost" type="button" @click="store.load()">重新读取</button>
      </div>

      <template v-else-if="store.state.value === 'ready'">
        <div class="pf-toolbar">
          <span class="pf-count">{{ portfolio.length }} 件已发布作品</span>
          <button class="button button-ghost button-small pf-upload-btn" type="button" @click="openUpload">
            <ImagePlus :size="15" />上传作品
          </button>
        </div>

        <p v-if="store.actionError.value" class="pf-alert" role="alert">{{ store.actionError.value }}</p>
        <p v-if="store.notice.value" class="pf-notice" role="status">{{ store.notice.value }}</p>

        <p v-if="!portfolio.length && !legacyWorks.length" class="pf-empty">
          还没有已发布的作品。点「上传作品」选择图片，校验通过后即可发布到公开主页。
        </p>

        <ul v-else class="pf-grid">
          <li v-for="work in portfolio" :key="work.id" class="pf-item">
            <RouterLink class="pf-cover" :to="{ name: 'work', params: { id: work.id } }">
              <img :src="resolveWorkImage(work.imageUrl)" :alt="work.title" loading="lazy" />
            </RouterLink>
            <div class="pf-item-body">
              <RouterLink class="pf-title" :to="{ name: 'work', params: { id: work.id } }">{{ work.title }}</RouterLink>
              <small class="pf-status">{{ indexStatus[work.indexStatus] || '' }}</small>
              <div v-if="pendingHide === work.id" class="pf-confirm" role="group" :aria-label="`确认下架 ${work.title}`">
                <span>确认从公开主页下架？</span>
                <button class="button button-ghost button-small" type="button" :disabled="store.hiding.value"
                  @click="confirmHide(work.id, work.title)">{{ store.hiding.value ? '下架中…' : '确认下架' }}</button>
                <button class="button button-ghost button-small" type="button" @click="pendingHide = ''">取消</button>
              </div>
              <button v-else class="pf-hide" type="button" :disabled="store.hiding.value"
                :aria-label="`下架 ${work.title}`" @click="pendingHide = work.id">
                <Trash2 :size="12" />下架
              </button>
            </div>
          </li>
          <li v-for="work in legacyWorks" :key="work.id" class="pf-item">
            <RouterLink class="pf-cover" :to="{ name: 'work', params: { id: work.id } }">
              <img :src="resolveWorkImage(work.imageUrl)" :alt="work.title" loading="lazy" />
            </RouterLink>
            <div class="pf-item-body">
              <RouterLink class="pf-title" :to="{ name: 'work', params: { id: work.id } }">{{ work.title }}</RouterLink>
              <small class="pf-status">已公开的历史作品</small>
            </div>
          </li>
        </ul>

        <p class="pf-hint">下架后作品会从公开主页和搜索结果中隐藏，无法在本页恢复。</p>
      </template>
    </template>

    <BaseModal :open="uploadOpen" labelled-by="profile-upload-title" :close-on-backdrop="false" size="xl" @close="closeUpload">
      <div class="pf-upload">
        <header class="pf-upload-row">
          <div>
            <h2 id="profile-upload-title">上传并发布作品</h2>
            <p>最多 6 张 · JPG 或 PNG · 单张 10 MiB</p>
          </div>
          <button type="button" class="button button-ghost button-small" aria-label="关闭上传弹窗" @click="closeUpload"><X :size="18" /></button>
        </header>
        <input ref="uploadInput" aria-label="选择作品图片" class="sr-only" type="file" accept="image/jpeg,image/png" multiple @change="selectFiles" />
        <button class="button button-ghost pf-pick" type="button" :disabled="items.length >= 6" @click="uploadInput?.click()">
          <Plus :size="16" />{{ items.length ? '继续选图' : '选择图片' }}
        </button>
        <p v-if="notice" class="pf-alert" role="status">{{ notice }}</p>
        <ul v-if="items.length" class="pf-upload-list">
          <li v-for="item in items" :key="item.key" class="pf-upload-row pf-upload-item">
            <img v-if="item.preview" :src="item.preview" :alt="item.file.name" />
            <div class="pf-upload-info">
              <label v-if="item.state !== 'invalid'"><span class="sr-only">作品标题</span>
                <input v-model="item.title" maxlength="100" :disabled="!!item.publication || item.state === 'uploading'" placeholder="作品标题" />
              </label>
              <strong v-else>{{ item.file.name }}</strong>
              <p role="status">{{ item.progress === 100 && item.state === 'uploading' ? '正在校验并保存图片' : uploadLabels[item.state] }}</p>
              <progress v-if="item.state === 'uploading'" :value="item.progress" max="100" :aria-label="item.file.name + '上传进度'" />
              <p v-if="item.error" class="pf-alert" role="alert">{{ item.error }}</p>
            </div>
            <div class="pf-upload-actions">
              <button v-if="item.state === 'failed'" class="button button-ghost button-small" type="button" @click="save(item, currentTags())">重试</button>
              <button v-if="item.state !== 'publishing'" class="button button-ghost button-small" type="button"
                :disabled="item.state === 'cancelling'" @click="cancel(item)">{{ item.state === 'published' ? '移出队列' : '取消' }}</button>
            </div>
          </li>
        </ul>
        <div v-if="items.length" class="pf-tags">
          <div><span>风格标签</span><div class="pf-tag-options"><label v-for="tag in styleOptions" :key="tag"><input v-model="selectedStyles" type="checkbox" :value="tag" />{{ tag }}</label></div></div>
          <div><span>类型标签</span><div class="pf-tag-options"><label v-for="tag in typeOptions" :key="tag"><input v-model="selectedTypes" type="checkbox" :value="tag" />{{ tag }}</label></div></div>
          <div class="pf-location"><label>拍摄城市 <input v-model="city" maxlength="40" /></label><label>拍摄地点 <input v-model="place" maxlength="120" /></label></div>
        </div>
        <footer class="pf-upload-row pf-upload-footer">
          <span>{{ publishedCount }} / {{ items.length }} 张已发布</span>
          <button class="button button-primary" type="button" :disabled="batchBusy || !canPublish" @click="saveAll">{{ batchBusy ? '处理中…' : '上传并发布' }}</button>
        </footer>
      </div>
    </BaseModal>
  </section>
</template>

<style scoped>
.pf-panel { display: grid; gap: 18px; min-width: 0; }
.pf-head { display: flex; align-items: baseline; gap: 8px; }
.pf-head span { font: 9.5px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .08em; color: #e9896b; }
.pf-head h2 { margin: 0; font-size: 14px; font-weight: 500; letter-spacing: .02em; color: #eef2f5; }
.pf-head small { margin-left: auto; color: rgba(238, 242, 245, .46); font-size: 9.5px; }

.pf-card {
  display: grid; gap: 12px; justify-items: start;
  padding: 18px;
  border: 1px solid rgba(255, 255, 255, .15);
  border-radius: 18px;
  background:
    radial-gradient(120% 140% at 0% 0%, rgba(108, 188, 176, .12), transparent 60%),
    linear-gradient(160deg, rgba(255, 255, 255, .085), rgba(255, 255, 255, .028));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .14);
}
.pf-card p { margin: 0; color: rgba(238, 242, 245, .62); font-size: 11.5px; line-height: 1.7; }
.pf-card--failed { border-color: rgba(233, 139, 107, .45); }
.pf-card--failed p { color: #ffbc9f; }
.pf-state { margin: 0; color: rgba(238, 242, 245, .56); font-size: 11.5px; }
.pf-hint { margin: 0; color: rgba(238, 242, 245, .42); font-size: 10px; line-height: 1.6; }
.pf-alert { margin: 0; color: #ffbc9f; font-size: 11.5px; line-height: 1.6; }
.pf-notice { margin: 0; color: #8fc9a8; font-size: 11.5px; line-height: 1.6; }

.pf-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.pf-count { color: rgba(238, 242, 245, .56); font-size: 11px; }
.pf-upload-btn { display: inline-flex; align-items: center; gap: 6px; border-radius: 999px; border-color: rgba(255, 255, 255, .18); background: rgba(255, 255, 255, .05); }

.pf-empty {
  margin: 0; padding: 26px 18px;
  border: 1px dashed rgba(255, 255, 255, .2);
  border-radius: 16px;
  color: rgba(238, 242, 245, .5);
  font-size: 11.5px;
  line-height: 1.7;
  text-align: center;
}

.pf-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; }
.pf-item {
  display: grid;
  border: 1px solid rgba(255, 255, 255, .13);
  border-radius: 16px;
  overflow: hidden;
  background: linear-gradient(160deg, rgba(255, 255, 255, .075), rgba(255, 255, 255, .025));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .12);
}
.pf-cover { display: block; aspect-ratio: 4 / 3; background: #0d1218; }
.pf-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.pf-item-body { display: grid; gap: 6px; padding: 11px 12px 12px; min-width: 0; }
.pf-title { color: #eef2f5; font-size: 12px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-decoration: none; }
.pf-title:hover { color: #ffd9c9; }
.pf-status { color: rgba(238, 242, 245, .44); font-size: 9.5px; }
.pf-hide {
  display: inline-flex; align-items: center; gap: 5px; justify-self: start;
  min-height: 30px; padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, .14); border-radius: 999px;
  background: transparent; color: rgba(238, 242, 245, .56); font-size: 10.5px;
  cursor: pointer; transition: border-color .2s ease, color .2s ease, background .2s ease;
}
.pf-hide:hover { border-color: rgba(233, 139, 107, .6); color: #ffd9c9; background: rgba(233, 139, 107, .1); }
.pf-hide:disabled { opacity: .45; cursor: not-allowed; }
.pf-confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pf-confirm span { width: 100%; color: rgba(238, 242, 245, .62); font-size: 10.5px; }
.pf-confirm .button { border-radius: 999px; }

/* 上传弹窗内部：沿用 StudioPage 的既有布局 */
.pf-upload { max-height: min(82vh, 760px); overflow: auto; }
.pf-upload h2 { margin: 0; font-size: 18px; font-weight: 600; }
.pf-upload-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.pf-upload-row p { margin: 4px 0 0; color: rgba(238, 242, 245, .56); font-size: 11px; }
.pf-pick { display: inline-flex; align-items: center; gap: 6px; margin-top: 14px; border-radius: 999px; }
.pf-upload-list { list-style: none; display: grid; gap: 10px; margin: 14px 0 0; padding: 0; }
.pf-upload-item { border-bottom: 1px solid rgba(255, 255, 255, .16); padding: 10px 0; }
.pf-upload-item img { width: 64px; height: 64px; object-fit: cover; border-radius: 8px; }
.pf-upload-info { flex: 1; min-width: 140px; }
.pf-upload-info input, .pf-location input { padding: 8px; border: 1px solid rgba(255, 255, 255, .24); border-radius: 8px; background: transparent; color: inherit; width: 100%; }
.pf-upload-actions, .pf-location { display: flex; flex-wrap: wrap; gap: 8px; }
.pf-upload-footer { margin-top: 20px; }
.pf-upload-footer span { color: rgba(238, 242, 245, .56); font-size: 11px; }
.pf-tags { display: grid; gap: 10px; margin-top: 14px; }
.pf-tags > div > span { display: block; margin-bottom: 4px; color: rgba(238, 242, 245, .56); font-size: 10.5px; }
.pf-tag-options { display: flex; flex-wrap: wrap; gap: 4px; }
.pf-tag-options label { display: flex; align-items: center; gap: 4px; padding: 3px 6px; font-size: 11px; }
@media (max-width: 620px) {
  .pf-head { flex-wrap: wrap; }
  .pf-head small { margin-left: 0; width: 100%; }
  .pf-grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
}
@media (prefers-reduced-motion: reduce) {
  .pf-hide { transition: none; }
}
</style>
