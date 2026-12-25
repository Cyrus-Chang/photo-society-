<script setup lang="ts">
import { ArrowLeft, ArrowRight, Camera, Users, X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import ShootDatePicker from '../components/ShootDatePicker.vue'
import MatchFields from '../components/MatchFields.vue'
import { ApiError, publishRequirement, uploadPostReference } from '../services/api'
import { session } from '../utils/session'
import { makeRequestKey } from '../utils/studioUploads'
import { CATEGORY_HINTS, POST_CATEGORIES, type MatchFormValue } from '../utils/matchOptions'
import { currentMatchForm, persistMatchForm } from '../utils/matchProfile'

const router = useRouter()
const form = reactive({
  kind: 'requirement' as 'requirement' | 'assistant',
  title: '',
  city: '',
  location: '',
  category: '',
  date: '',
  start: '',
  end: '',
  budgetMin: '',
  budgetMax: '',
  negotiable: false,
  spots: 1,
  description: ''
})
/** 客户匹配资料：只选不展示结果；发帖成功后写回本机，约拍页沿用同一份偏好。 */
const match = reactive<MatchFormValue>(currentMatchForm())
const photos = ref<{ file: File; key: string; preview: string; id?: string }[]>([])
const busy = ref(false)
const error = ref('')
const controller = new AbortController()
let attempt: { body: string; key: string } | undefined
const isAssistant = computed(() => form.kind === 'assistant')
const categoryHint = computed(() => CATEGORY_HINTS[form.category] || '')
const datePicker = ref<InstanceType<typeof ShootDatePicker>>()

function addPhotos(files: FileList | null) {
  if (!files?.length || busy.value) return
  error.value = ''
  if (photos.value.length + files.length > 6) {
    error.value = '最多可添加 6 张参考图。'
    return
  }
  for (const file of Array.from(files)) {
    if (!['image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
      error.value = '请选择 JPG 或 PNG 图片，每张不超过 10 MB。'
      continue
    }
    photos.value.push({ file, key: makeRequestKey(), preview: URL.createObjectURL(file) })
  }
}

function selectPhotos(event: Event) {
  const input = event.target as HTMLInputElement
  addPhotos(input.files)
  input.value = ''
}

function removePhoto(index: number) {
  URL.revokeObjectURL(photos.value[index].preview)
  photos.value.splice(index, 1)
}

onBeforeUnmount(() => {
  controller.abort()
  photos.value.forEach(photo => URL.revokeObjectURL(photo.preview))
})

/** v-model 绑在 reactive 对象上会尝试重新赋值 const；这里显式就地合并，保持引用稳定。 */
function updateMatchForm(value: MatchFormValue) {
  Object.assign(match, value)
}

/** 金额：非负、最多两位小数；返回数字或 null。 */
function amountOf(value: string): number | null {
  const text = value.trim()
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(text)) return null
  return Number(text)
}

async function submit() {
  if (busy.value) return
  const { date, start, end, budgetMin, budgetMax, negotiable, spots, kind, ...fields } = form
  const timeRange = { startAt: `${date}T${start}:00+08:00`, endAt: `${date}T${end}:00+08:00` }
  if (!fields.title || !fields.city || !fields.location || !fields.category || !fields.description) {
    error.value = '请填写标题、城市、地点、题材和拍摄要求。'
    return
  }
  if (!datePicker.value?.validate()) return
  if (start >= end || !Number.isFinite(Date.parse(timeRange.startAt)) || Date.parse(timeRange.startAt) <= Date.now()) {
    error.value = '请选择未来的拍摄时间，结束时间须晚于当天的开始时间。'
    return
  }
  let price = ''
  if (negotiable) {
    price = '面议'
  } else if (budgetMin.trim() || budgetMax.trim()) {
    const low = amountOf(budgetMin)
    const high = amountOf(budgetMax)
    if (low === null || high === null) {
      error.value = '预算请同时填写最低和最高两个非负数字（最多两位小数），或勾选「面议」。'
      return
    }
    if (low > high) {
      error.value = '最高预算不能低于最低预算。'
      return
    }
    price = low === high ? `¥ ${low}` : `¥ ${low}–${high}`
  }
  const helperCount = Number(spots)
  if (kind === 'assistant' && (!Number.isInteger(helperCount) || helperCount < 1 || helperCount > 20)) {
    error.value = '请填写 1–20 位招募人数。'
    return
  }
  busy.value = true
  error.value = ''
  try {
    const attachmentIds: string[] = []
    for (const photo of photos.value) {
      photo.id ??= (await uploadPostReference(photo.file, photo.key, controller.signal)).id
      attachmentIds.push(photo.id)
    }
    const payload = {
      ...fields,
      kind,
      price,
      spots: kind === 'assistant' ? helperCount : 0,
      timeRange,
      attachmentIds,
      authorMbti: match.mbti,
      authorZodiac: match.zodiac,
      authorWuxing: match.wuxing,
      preferIE: match.preferIE,
      preferCommStyle: match.preferCommStyle
    }
    const body = JSON.stringify(payload)
    if (attempt?.body !== body) attempt = { body, key: makeRequestKey() }
    const result = await publishRequirement(payload, attempt.key, controller.signal)
    if (!result?.id || result.status !== 'published') throw new Error()
    persistMatchForm(match)
    if (!controller.signal.aborted) await router.replace({ name: 'market', query: { postId: result.id } })
  } catch (cause) {
    const fields = cause instanceof ApiError && cause.details as Record<string, string> | undefined
    error.value = cause instanceof ApiError ? (fields && Object.values(fields)[0]) || cause.message
      : '暂时无法确认发布结果，请保留当前内容并重试。'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="publish-page">
    <RouterLink class="back-link" to="/market"><ArrowLeft :size="16" />返回接拍</RouterLink>
    <section class="publish-workspace" aria-label="发布到接拍">
      <form class="publish-form-card" @submit.prevent="submit">
        <fieldset class="publish-fields" :disabled="busy">
          <h1 class="publish-title">发布到接拍</h1>
          <div class="kind-switch" role="group" aria-label="帖子类型">
            <button type="button" :class="{ active: form.kind === 'requirement' }" :aria-pressed="form.kind === 'requirement'" @click="form.kind = 'requirement'">
              <Camera :size="20" aria-hidden="true" />
              <span><strong>找摄影师</strong><small>我想被拍，想找一位摄影师接单</small></span>
            </button>
            <button type="button" :class="{ active: form.kind === 'assistant' }" :aria-pressed="form.kind === 'assistant'" @click="form.kind = 'assistant'">
              <Users :size="20" aria-hidden="true" />
              <span><strong>找摄影助理</strong><small>我是摄影师，需要助理协助现场拍摄</small></span>
            </button>
          </div>
          <div class="publish-columns">
            <section class="form-section" aria-labelledby="publish-shoot-heading">
              <h2 id="publish-shoot-heading">{{ isAssistant ? '招募信息' : '拍摄信息' }}</h2>
              <label><span>{{ isAssistant ? '招募标题' : '需求标题' }}</span><input v-model.trim="form.title" required maxlength="120" :placeholder="isAssistant ? '例如，周六小寨古风夜景，找一位摄影助理' : '例如，想在小寨拍一组古风夜景人像'" /></label>
              <div class="two-fields">
                <label><span>城市</span><input v-model.trim="form.city" required maxlength="60" placeholder="例如，西安" /></label>
                <label><span>拍摄地点</span><input v-model.trim="form.location" required maxlength="160" placeholder="街区、地标或集合点" /></label>
              </div>
              <div class="two-fields" :class="{ 'is-single': !isAssistant }">
                <label>
                  <span>拍摄题材</span>
                  <select v-model="form.category" required>
                    <option value="" disabled>请选择题材</option>
                    <option v-for="item in POST_CATEGORIES" :key="item" :value="item">{{ item }}</option>
                  </select>
                </label>
                <label v-if="isAssistant">
                  <span>招募人数</span>
                  <input v-model.number="form.spots" type="number" min="1" max="20" step="1" required />
                </label>
              </div>
              <p v-if="categoryHint" class="category-hint">{{ form.category }}：{{ categoryHint }}</p>
              <div class="shoot-time">
                <ShootDatePicker ref="datePicker" v-model="form.date" label="拍摄日期（北京时间）" placeholder="选择拍摄日期" />
                <label><span>开始时间</span><input v-model="form.start" type="time" required /></label>
                <label><span>结束时间</span><input v-model="form.end" type="time" required /></label>
              </div>
              <fieldset class="budget-field">
                <legend>{{ isAssistant ? '报酬' : '预算' }}（选填）</legend>
                <div class="budget-inputs">
                  <label><span>最低（元）</span><input v-model.trim="form.budgetMin" inputmode="decimal" maxlength="10" placeholder="例如 600" :disabled="form.negotiable" /></label>
                  <span class="budget-sep" aria-hidden="true">—</span>
                  <label><span>最高（元）</span><input v-model.trim="form.budgetMax" inputmode="decimal" maxlength="10" placeholder="例如 900" :disabled="form.negotiable" /></label>
                  <label class="negotiable"><input v-model="form.negotiable" type="checkbox" />面议</label>
                </div>
                <small class="budget-hint">留空表示未标价；接拍页按最低报价归入预算区间筛选。</small>
              </fieldset>
            </section>
            <section class="form-section" aria-labelledby="publish-detail-heading">
              <h2 id="publish-detail-heading">需求详情</h2>
              <label><span>{{ isAssistant ? '助理职责与要求' : '拍摄要求' }}</span><textarea v-model.trim="form.description" required maxlength="4000" rows="5" :placeholder="isAssistant ? '例如，协助搭灯、打反光板和整理器材。也可写明经验要求和餐饮、交通安排。' : '几个人拍，喜欢什么风格，希望交付多少张照片？'" /></label>
              <label class="references" @dragover.prevent @drop.prevent="addPhotos($event.dataTransfer?.files ?? null)">
                <Camera :size="20" /><div>添加参考图（选填）<small>拖入或点击选择，最多 6 张 JPG / PNG，每张不超过 10 MB</small></div>
                <input class="sr-only" type="file" multiple accept="image/jpeg,image/png" @change="selectPhotos" />
              </label>
              <div v-if="photos.length" class="previews">
                <button v-for="(photo, index) in photos" :key="photo.key" type="button" :aria-label="`移除参考图 ${index + 1}`" @click="removePhoto(index)">
                  <img :src="photo.preview" alt="" /><X :size="16" />
                </button>
              </div>
              <section class="match-block" aria-label="匹配资料">
                <div class="match-block-head">
                  <strong>匹配资料（选填）</strong>
                  <span>只用于后端给{{ isAssistant ? '助理' : '摄影师' }}做推荐排序，不公开展示；约拍页也会沿用这里的偏好。</span>
                </div>
                <MatchFields :model-value="match" :target-label="isAssistant ? '助理' : '摄影师'" id-prefix="publish-match" @update:model-value="updateMatchForm" />
              </section>
            </section>
          </div>
          <p v-if="error" role="alert">{{ error }}</p>
          <div class="publish-form-footer">
            <span v-if="session.orderAccountId">{{ isAssistant ? '发布后，摄影助理可在接拍页应聘' : '发布后，摄影师即可查看并接单' }}</span>
            <span v-else>演示需求不会生成正式订单<RouterLink v-if="isAssistant" class="publish-login" :to="{ name: 'login', query: { redirect: '/publish', orderSession: '1' } }">登录拍社账号</RouterLink></span>
            <button class="button button-primary" type="submit">{{ busy ? '发布中…' : '发布到接拍' }} <ArrowRight :size="17" /></button>
          </div>
        </fieldset>
      </form>
    </section>
  </div>
</template>

<style scoped>
.publish-page { max-width: 1120px; margin-inline: auto; }
.publish-workspace { padding: 18px 0 48px; }
.publish-page .publish-workspace .publish-form-card {
  margin-top: 0;
  border: 1px solid rgba(237, 241, 244, .16);
  border-radius: 24px;
  background: radial-gradient(120% 90% at 12% 0%, rgba(233, 139, 107, .10), transparent 46%),
    linear-gradient(160deg, #12191f 0%, #0b1015 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .05);
}
.publish-title {
  margin: 0;
  font-family: 'Noto Serif SC', 'Songti SC', serif;
  font-size: clamp(26px, 3.2vw, 42px);
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -.03em;
}
.publish-fields {
  margin: 0;
  padding: clamp(16px, 3vw, 34px);
  min-width: 0;
  border: 0;
  gap: 26px;
  color-scheme: dark;
}
.publish-columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: clamp(20px, 3vw, 36px); }
.form-section { display: grid; align-content: start; gap: 16px; min-width: 0; }
.form-section + .form-section { border-inline-start: 1px solid var(--paper-200); padding-inline-start: clamp(20px, 3vw, 36px); }
.form-section h2 { margin: 0; padding-bottom: 12px; border-bottom: 1px solid var(--paper-200); font-size: 16px; font-weight: 600; color: var(--ink-800); }
.publish-fields label, .publish-fields input, .publish-fields select { min-width: 0; }
.form-section label > span, .budget-field legend { font-size: 13px; }
.form-section label > input:not([type='file'], [type='checkbox']), .form-section label > textarea, .publish-fields select {
  border-radius: 10px;
  background: rgba(238, 242, 245, .025);
  color: var(--ink-950);
}
.form-section :is(input, select, textarea):focus-visible { outline: 2px solid var(--coral); outline-offset: 2px; }
.form-section label > textarea { min-height: 126px; }
.publish-fields select {
  width: 100%;
  height: 45px;
  padding: 0 12px;
  border: 1px solid var(--paper-200);
  font-size: 13px;
  color-scheme: dark;
}
.kind-switch { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.kind-switch button {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 15px;
  border: 1px solid var(--paper-200);
  border-radius: 10px;
  background: transparent;
  color: var(--ink-700, #3a4548);
  text-align: left;
}
.kind-switch button > span { display: grid; gap: 3px; }
.kind-switch button svg { flex: none; color: var(--ink-500); }
.kind-switch button.active svg { color: var(--coral); }
.kind-switch button strong { font-size: 15px; font-weight: 650; }
.kind-switch button small { font-size: 12px; line-height: 1.5; color: var(--ink-500); }
.kind-switch button.active { border-color: var(--coral, #e9896b); background: rgba(233, 137, 107, .13); color: #ffdccc; }
.kind-switch button:focus-visible { outline: 2px solid var(--coral, #e9896b); outline-offset: 2px; }
.two-fields.is-single { grid-template-columns: 1fr; }
.category-hint { margin: -6px 0 0; font-size: 11px; line-height: 1.65; color: var(--coral-dark, #f2a080); }
.budget-field { margin: 0; padding: 0; border: 0; min-width: 0; }
.budget-field legend { padding: 0; margin-bottom: 8px; font-size: 12px; color: var(--ink-600, #555c5e); }
.budget-inputs { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto; align-items: end; gap: 8px; }
.budget-inputs label { display: grid; gap: 4px; min-width: 0; }
.budget-inputs label > span { font-size: 10.5px; color: var(--ink-500, #777c7c); }
.budget-sep { padding-bottom: 12px; color: var(--ink-400, #8b8f8b); }
.budget-inputs .negotiable { display: inline-flex; align-items: center; gap: 6px; min-height: 45px; padding: 0 10px; border: 1px solid var(--paper-200); cursor: pointer; font-size: 12px; white-space: nowrap; }
.budget-inputs .negotiable input { width: 15px; height: 15px; padding: 0; margin: 0; accent-color: var(--coral, #e9896b); }
.budget-hint { display: block; margin-top: 6px; font-size: 10.5px; color: var(--ink-500, #7b7f7c); }
.shoot-time { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.schedule-date { grid-column: 1 / -1; --date-surface: rgba(238, 242, 245, .025); }
.references { display: flex; align-items: center; gap: 12px; padding: 16px; border: 1px dashed var(--paper-200); border-radius: 8px; cursor: pointer; }
.references > svg { flex: none; color: var(--coral); }
.references:focus-within { outline: 2px solid var(--coral); }
.references small { display: block; color: var(--ink-500); }
.publish-fields .references input { width: 1px; height: 1px; padding: 0; border: 0; }
.previews { display: flex; gap: 10px; flex-wrap: wrap; }
.previews button { position: relative; padding: 0; }
.previews img { width: 72px; height: 72px; object-fit: cover; }
.previews svg { position: absolute; right: 0; top: 0; background: #101820; color: white; }
.match-block {
  padding: 14px;
  border: 1px solid var(--paper-200);
  border-radius: 10px;
  background: rgba(237, 241, 244, .025);
}
.match-block-head { display: grid; gap: 3px; margin-bottom: 12px; }
.match-block-head strong { font-size: 12px; color: var(--ink-800); }
.match-block-head span { font-size: 10.5px; line-height: 1.6; color: var(--ink-500); }
.publish-login, [role="alert"] { color: var(--coral-dark, #f2a080); }
.publish-login { margin-inline-start: 8px; text-decoration: underline; }
.publish-form-footer > span { font-size: 12px; }
@media (prefers-reduced-motion: no-preference) {
  .kind-switch button { transition: border-color .18s ease, background-color .18s ease; }
}
@media (max-width: 900px) {
  .publish-page { max-width: 660px; }
  .publish-columns { grid-template-columns: minmax(0, 1fr); }
  .form-section + .form-section { border-inline-start: 0; border-top: 1px solid var(--paper-200); padding: 20px 0 0; }
}
@media (max-width: 600px) {
  .kind-switch { grid-template-columns: 1fr; }
  .budget-inputs { grid-template-columns: 1fr; }
  .budget-sep { display: none; }
}
</style>
