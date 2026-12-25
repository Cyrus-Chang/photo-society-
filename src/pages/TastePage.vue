<script setup lang="ts">
/**
 * 审美画像 · 多图找摄影师（2026-12-17，任务 11）
 *
 * 与单图「以图搜图」(StyleFinder) 并存互补：这里是第二条路——
 * 多张参考图 + 喜欢/排除 + 分项偏好（色调 / 氛围 / 构图），得到摄影师推荐。
 *
 * 诚实口径（任务红线）：
 * - 只有「氛围」走 CLIP 整体相似 + 风格标签，「色调」走 color24 色彩特征；
 * - 「构图」现有特征不理解，界面如实标注不参与排序，只作为不确定项展示；
 * - AI 认不出的氛围词会追问，不硬翻不编造；
 * - 识别时图片只是**请求期间**发到本机 AI 服务提特征，服务端不留图；
 *   画像（派生特征）默认只在内存，勾选同意后才按**当前账号**存进本机
 *   localStorage（匿名不存），换号/登出立即清空并拒收旧请求，可随时删除。
 */
import { computed, ref, watch } from 'vue'
import { AlertTriangle, Heart, ImagePlus, LoaderCircle, ShieldCheck, Sparkles, ThumbsDown, Trash2, X } from 'lucide-vue-next'
import { classifyImage, embedImage, recommendTaste, type TasteOutcome } from '../services/api'
import { STYLE_LABELS, TONE_LABELS } from '../utils/aiLabels'
import { resolveWorkImage } from '../utils/media'
import { CITIES } from '../utils/profile'
import { session } from '../utils/session'
import {
  addTasteImage, adoptLegacyTaste, clearTaste, discardLegacyTaste,
  pendingLegacyTaste, removeTasteImage, saveTaste, taste, tasteEpoch, tasteExcludes,
  tasteLikes, tasteOwner, tastePayload, type TasteImageItem
} from '../utils/tasteProfile'

const MAX_IMAGES = 4
const MAX_BYTES = 10 * 1024 * 1024
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
/** 与后端 taste.TONE_HINTS 的键一致，只有这些色调词能翻成 color24 目标 */
const TONE_CHOICES = ['暖调', '冷调', '高饱和', '低饱和', '黑白', '低调', '高调', '高对比', '柔和']
const MOOD_CHOICES = Object.values(STYLE_LABELS)

const errorText = ref('')
const busyCount = ref(0)
const searching = ref(false)
const outcome = ref<TasteOutcome | null>(null)
const city = ref('西安')
const bookableOnly = ref(false)
const budgetMin = ref('')
const budgetMax = ref('')
const inputRef = ref<HTMLInputElement | null>(null)

const busy = computed(() => busyCount.value > 0)
const likes = computed(() => tasteLikes())
const excludes = computed(() => tasteExcludes())
const canRecommend = computed(() => likes.value.length > 0 && !searching.value && !busy.value)
const ownerLabel = computed(() => tasteOwner() ? `已归属账号 ${session.name || tasteOwner()}` : '演示会话 · 画像暂存于当前页面')
const legacyWaiting = computed(() => pendingLegacyTaste())
// 换号/登出：结果区立即作废（画像本体由 tasteProfile 负责清空）。
watch(() => session.orderAccountId, () => { outcome.value = null; errorText.value = '' })
const matches = computed(() => (outcome.value?.available ? outcome.value.data.matches ?? [] : []))
const fallbackNote = computed(() => {
  const value = outcome.value
  if (!value) return ''
  if (!value.available) return value.reason.message
  if (value.data.ok === false && value.data.fallback === 'no_profile') return '还没有喜欢的参考图，回到约拍页按原排序浏览即可。'
  return ''
})
const warnings = computed(() => (outcome.value?.available ? outcome.value.data.warnings ?? [] : []))
const savedText = computed(() => {
  if (!taste.consent) return '画像暂未保存'
  return taste.savedAt ? `已保存到本机 · ${new Date(taste.savedAt).toLocaleString()}` : '已同意保存'
})

function toggleFacet(item: TasteImageItem, facet: 'tone' | 'mood', value: string) {
  const list = item.facets[facet]
  const index = list.indexOf(value)
  if (index >= 0) list.splice(index, 1)
  else list.push(value)
  saveTaste()
}

function setDecision(item: TasteImageItem, decision: 'like' | 'exclude') {
  item.decision = decision
  saveTaste()
}

async function onFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length) return
  errorText.value = ''
  const room = MAX_IMAGES - taste.items.length
  if (room <= 0) {
    errorText.value = `最多 ${MAX_IMAGES} 张参考图，先删一张再选。`
    return
  }
  for (const file of files.slice(0, room)) {
    const supported = file.type ? IMAGE_TYPES.includes(file.type) : /\.(?:jpe?g|png|webp)$/i.test(file.name)
    if (!supported) { errorText.value = '请选择 JPG、PNG 或 WebP 图片。'; continue }
    if (file.size > MAX_BYTES) { errorText.value = `${file.name} 超过 10MB，换一张小点的。`; continue }
    busyCount.value += 1
    const ownerAtStart = tasteOwner()
    const epochAtStart = tasteEpoch()
    try {
      // 两条独立调用：embed 出 536 维派生特征，classify 出可勾选的 AI 标签建议。
      const [feature, classified] = await Promise.all([embedImage(file), classifyImage(file).catch(() => null)])
      // 拒收旧请求：等待期间换号/登出（epoch 变了），结果直接丢弃，不进新账号界面。
      if (tasteOwner() !== ownerAtStart || tasteEpoch() !== epochAtStart) continue
      const preview = URL.createObjectURL(file)
      addTasteImage({
        vec: [...feature.vector, ...feature.color24],
        decision: 'like',
        facets: { tone: [], mood: [], composition: [] },
        compositionNote: '',
        aiStyle: (classified?.style || []).slice(0, 3).map((tag) => STYLE_LABELS[tag.code] || tag.code),
        aiTone: (classified?.tone || []).slice(0, 3).map((tag) => TONE_LABELS[tag.code] || tag.code),
        preview,
        fileName: file.name
      })
    } catch (error) {
      errorText.value = error instanceof Error ? error.message : '这张图处理失败，换一张试试'
    } finally {
      busyCount.value -= 1
    }
  }
}

async function runRecommend() {
  if (!likes.value.length) { outcome.value = null; return }
  searching.value = true
  errorText.value = ''
  outcome.value = null
  const ownerAtStart = tasteOwner()
  const epochAtStart = tasteEpoch()
  try {
    const result = await recommendTaste({
      likes: tastePayload(likes.value),
      excludes: tastePayload(excludes.value),
      city: city.value === '不限' ? '' : city.value,
      bookableOnly: bookableOnly.value,
      budgetMin: budgetMin.value || undefined,
      budgetMax: budgetMax.value || undefined,
      topK: 3
    })
    if (tasteOwner() !== ownerAtStart || tasteEpoch() !== epochAtStart) return // 旧账号的结果不进新账号界面
    outcome.value = result
  } finally {
    searching.value = false
  }
}

function skipToDiscover() {
  outcome.value = null
  errorText.value = ''
}

</script>

<template>
  <div class="taste-page">
    <header class="tp-head">
      <span class="tp-kicker">TASTE PROFILE / 审美画像</span>
      <h1>多张参考图，说出你的口味</h1>
      <p>选择最多 4 张参考图，标出喜欢或排除的<b>色调</b>与<b>氛围</b>，按城市、档期和预算找摄影师。</p>
    </header>

    <section class="tp-panel">
      <p v-if="legacyWaiting" class="tp-legacy" role="alert">
        <AlertTriangle :size="14" />
        这台浏览器还留着一份<b>旧版未归属账号</b>的审美画像，我们不会自动把它算到当前账号头上。
        <button type="button" class="tp-legacy-btn" :disabled="!tasteOwner()" @click="adoptLegacyTaste()">归入当前账号</button>
        <button type="button" class="tp-legacy-btn" @click="discardLegacyTaste()">删除它</button>
        <span v-if="!tasteOwner()" class="tp-legacy-tip">登录后可归入账号；不处理则一直闲置。</span>
      </p>
      <div class="tp-bar">
        <input ref="inputRef" class="tp-file" type="file" :accept="IMAGE_TYPES.join(',')" multiple tabindex="-1" @change="onFiles" />
        <button class="tp-pick" type="button" :disabled="busy || taste.items.length >= MAX_IMAGES" @click="inputRef?.click()">
          <LoaderCircle v-if="busy" class="spin" :size="15" />
          <ImagePlus v-else :size="15" />
          {{ busy ? '提取特征中…' : `选择参考图（${taste.items.length}/${MAX_IMAGES}）` }}
        </button>
        <button v-if="taste.items.length" class="tp-clear" type="button" @click="clearTaste(); outcome = null">
          <Trash2 :size="13" />清空画像
        </button>
        <RouterLink class="tp-skip" to="/discover" @click="skipToDiscover">跳过，按原排序约拍</RouterLink>
      </div>
      <p v-if="errorText" class="tp-error" role="alert"><AlertTriangle :size="15" />{{ errorText }}</p>

      <div v-if="taste.items.length" class="tp-grid">
        <article v-for="item in taste.items" :key="item.id" class="tp-card" :class="`is-${item.decision}`">
          <div class="tp-card-top">
            <img v-if="item.preview" :src="item.preview" :alt="item.fileName" />
            <div v-else class="tp-noimg"><ShieldCheck :size="18" /><span>原图未保存<br />（本机只存特征）</span></div>
            <button class="tp-drop" type="button" :aria-label="`删除这张参考图`" @click="removeTasteImage(item.id)"><X :size="14" /></button>
          </div>
          <div class="tp-decision" role="group" aria-label="喜欢还是排除">
            <button type="button" :class="{ on: item.decision === 'like' }" @click="setDecision(item, 'like')">
              <Heart :size="13" />喜欢 {{ item.decision === 'like' ? '✓' : '' }}
            </button>
            <button type="button" :class="{ on: item.decision === 'exclude' }" @click="setDecision(item, 'exclude')">
              <ThumbsDown :size="13" />排除 {{ item.decision === 'exclude' ? '✓' : '' }}
            </button>
          </div>
          <div class="tp-facets">
            <div class="tp-facet">
              <span>色调（参与排序）</span>
              <button v-for="word in TONE_CHOICES" :key="word" type="button" class="chip"
                :class="{ on: item.facets.tone.includes(word) }" @click="toggleFacet(item, 'tone', word)">{{ word }}</button>
            </div>
            <div class="tp-facet">
              <span>氛围（参与排序）</span>
              <button v-for="word in MOOD_CHOICES" :key="word" type="button" class="chip"
                :class="{ on: item.facets.mood.includes(word) }" @click="toggleFacet(item, 'mood', word)">{{ word }}</button>
            </div>
            <div class="tp-facet is-comp">
              <span>构图（暂不参与排序）</span>
              <input v-model="item.compositionNote" maxlength="40" placeholder="例如：居中构图、大量留白——先记下来" @change="saveTaste()" />
            </div>
            <p v-if="item.aiStyle.length || item.aiTone.length" class="tp-ai">
              <Sparkles :size="12" />AI 识别：
              <button v-for="word in item.aiStyle" :key="`s-${word}`" type="button" class="chip is-ai"
                :class="{ on: item.facets.mood.includes(word) }" @click="toggleFacet(item, 'mood', word)">{{ word }}</button>
              <button v-for="word in item.aiTone" :key="`t-${word}`" type="button" class="chip is-ai"
                :class="{ on: item.facets.tone.includes(word) }" @click="toggleFacet(item, 'tone', word)">{{ word }}</button>
            </p>
          </div>
        </article>
      </div>
      <p v-else class="tp-hint">支持 JPG、PNG 和 WebP，每张最多 10 MB。</p>

      <label class="tp-consent">
        <input v-model="taste.consent" type="checkbox" :disabled="!tasteOwner()" @change="saveTaste()" />
        <span>把审美画像保存到本机 · {{ tasteOwner() ? '当前账号可保存图片特征和偏好' : '拍社账号登录后可保存' }}</span>
      </label>
      <small class="tp-saved">{{ ownerLabel }}<template v-if="tasteOwner()"> · {{ savedText }}</template> · 识别服务仅在请求期间读取图片</small>
    </section>

    <section class="tp-panel tp-filters">
      <h2>推荐范围</h2>
      <div class="tp-filter-row">
        <label>城市
          <select v-model="city">
            <option value="不限">不限</option>
            <option v-for="name in CITIES" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <label class="tp-check"><input v-model="bookableOnly" type="checkbox" />只看可约</label>
        <div class="tp-budget" role="group" aria-label="预算">
          <span>预算 ¥</span>
          <input v-model.trim="budgetMin" aria-label="最低预算" inputmode="decimal" placeholder="最低" class="tp-num" />
          <span aria-hidden="true">–</span>
          <input v-model.trim="budgetMax" aria-label="最高预算" inputmode="decimal" placeholder="最高" class="tp-num" />
        </div>
        <button class="tp-go" type="button" :disabled="!canRecommend" @click="runRecommend">
          <LoaderCircle v-if="searching" class="spin" :size="15" />
          {{ searching ? '检索中…' : '按画像找摄影师' }}
        </button>
      </div>
      <p v-if="!likes.length" class="tp-hint">至少勾选一张「喜欢」的参考图，推荐才会启用画像。</p>
    </section>

    <section v-if="outcome" class="tp-results">
      <p v-if="fallbackNote" class="tp-error" role="alert"><AlertTriangle :size="15" />{{ fallbackNote }}</p>
      <ul v-if="warnings.length" class="tp-warns">
        <li v-for="line in warnings" :key="line">{{ line }}</li>
      </ul>
      <ol v-if="matches.length" class="tp-list">
        <li v-for="(match, index) in matches" :key="match.photographerId" class="tp-match">
          <div class="tp-match-head">
            <span class="tp-rank">{{ String(index + 1).padStart(2, '0') }}</span>
            <RouterLink class="tp-name" :to="`/photographers/${match.photographerId}`">{{ match.name }}</RouterLink>
            <small>{{ match.city || '城市待补充' }}<template v-if="match.sameCity"> · 同城</template></small>
            <b class="tp-percent">{{ Math.round(match.matchPercent ?? 0) }}%</b>
          </div>
          <div v-if="match.works?.length" class="tp-works">
            <figure v-for="work in match.works" :key="work.id" class="tp-work">
              <RouterLink :to="`/works/${work.id}`">
                <img :src="resolveWorkImage(work.imageUrl)" :alt="work.title" loading="lazy" />
              </RouterLink>
              <figcaption>{{ work.title }} · 依据分 {{ work.score }}%</figcaption>
            </figure>
          </div>
          <ul v-if="match.matchedItems?.length" class="tp-good">
            <li v-for="line in match.matchedItems" :key="line"><Heart :size="12" />{{ line }}</li>
          </ul>
          <ul v-if="match.uncertainItems?.length" class="tp-unsure">
            <li v-for="line in match.uncertainItems" :key="line"><AlertTriangle :size="12" />{{ line }}</li>
          </ul>
        </li>
      </ol>
      <p v-else-if="!fallbackNote && !matches.length && !searching" class="tp-hint" role="status">
        硬约束过滤后没有符合的摄影师。可以放宽城市、档期或预算再试。
      </p>
    </section>
  </div>
</template>

<style scoped>
.taste-page {
  --tp-coral: #ffb499;
  --tp-ice: #a6d9ef;
  max-width: 1080px;
  margin: 0 auto;
  padding: 96px clamp(16px, 4vw, 48px) 120px;
  color: #eef2f5;
}

.tp-head h1 { font-size: clamp(26px, 4vw, 38px); margin: 6px 0 10px; }
.tp-kicker { color: var(--tp-coral); font-size: 11px; letter-spacing: .18em; }
.tp-head p { color: #b8c7d4; font-size: 14px; line-height: 1.8; max-width: 640px; }
.tp-head b { color: var(--tp-ice); font-weight: 600; }

.tp-panel {
  margin-top: 22px;
  padding: 16px;
  border: 1px solid rgba(166, 217, 239, .24);
  border-radius: 18px;
  background: linear-gradient(135deg, rgba(44, 42, 51, .82), rgba(19, 28, 38, .9));
}
.tp-panel h2 { font-size: 15px; margin: 0 0 12px; color: var(--tp-coral); }

.tp-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.tp-file { display: none; }
.tp-pick, .tp-go {
  display: inline-flex; align-items: center; gap: 7px;
  min-height: 38px; padding: 0 16px; border: 0; border-radius: 999px;
  background: linear-gradient(115deg, #d4715b, #b45a48); color: #fff;
  font-size: 13px; cursor: pointer;
}
.tp-pick:disabled, .tp-go:disabled { opacity: .55; cursor: not-allowed; }
.tp-clear {
  display: inline-flex; align-items: center; gap: 6px;
  min-height: 38px; padding: 0 14px; border-radius: 999px;
  border: 1px solid rgba(255, 180, 153, .4); background: transparent; color: var(--tp-coral); font-size: 12px; cursor: pointer;
}
.tp-skip { margin-left: auto; color: var(--tp-ice); font-size: 12px; text-decoration: none; }
.tp-skip:hover { text-decoration: underline; }

.tp-error { display: flex; align-items: center; gap: 8px; margin: 12px 0 0; color: #ff9d80; font-size: 13px; }
.tp-legacy {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  margin: 0 0 12px; padding: 10px 12px; border-radius: 12px;
  border: 1px solid rgba(216, 180, 106, .45); background: rgba(216, 180, 106, .08);
  color: #d8b46a; font-size: 12.5px; line-height: 1.7;
}
.tp-legacy b { color: #e8cf96; }
.tp-legacy-btn {
  min-height: 28px; padding: 0 12px; border-radius: 999px; cursor: pointer;
  border: 1px solid rgba(216, 180, 106, .6); background: transparent; color: #d8b46a; font-size: 12px;
}
.tp-legacy-btn:disabled { opacity: .5; cursor: not-allowed; }
.tp-legacy-tip { color: #9fb0bf; }
.tp-hint { margin: 12px 0 0; color: #9fb0bf; font-size: 12.5px; line-height: 1.7; }

.tp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 14px; margin-top: 14px; }
.tp-card { border: 1px solid rgba(166, 217, 239, .18); border-radius: 14px; padding: 10px; background: rgba(12, 18, 26, .6); }
.tp-card.is-exclude { border-color: rgba(255, 120, 120, .4); }
.tp-card-top { position: relative; }
.tp-card-top img { width: 100%; aspect-ratio: 4 / 5; object-fit: cover; border-radius: 10px; display: block; }
.tp-noimg {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  width: 100%; aspect-ratio: 4 / 5; border-radius: 10px; background: rgba(166, 217, 239, .08);
  color: #9fb0bf; font-size: 12px; text-align: center;
}
.tp-drop {
  position: absolute; top: 6px; right: 6px; width: 26px; height: 26px;
  display: grid; place-items: center; border: 0; border-radius: 999px;
  background: rgba(5, 9, 13, .7); color: #eef2f5; cursor: pointer;
}
.tp-decision { display: flex; gap: 8px; margin: 10px 0 8px; }
.tp-decision button {
  flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 32px; border-radius: 999px; border: 1px solid rgba(238, 242, 245, .18);
  background: transparent; color: #c6d0d8; font-size: 12px; cursor: pointer;
}
.tp-decision button:first-child.on { border-color: var(--tp-coral); color: var(--tp-coral); }
.tp-decision button:last-child.on { border-color: #ff8080; color: #ff8080; }

.tp-facets { display: grid; gap: 8px; }
.tp-facet { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.tp-facet > span { width: 100%; color: #8fa2b2; font-size: 11px; letter-spacing: .06em; }
.tp-facet input {
  flex: 1; min-width: 0; height: 28px; padding: 0 10px; border-radius: 999px;
  border: 1px solid rgba(238, 242, 245, .18); background: rgba(12, 18, 26, .7); color: #eef2f5; font-size: 12px;
}
.chip {
  min-height: 26px; padding: 0 10px; border-radius: 999px; cursor: pointer;
  border: 1px solid rgba(238, 242, 245, .16); background: transparent; color: #c6d0d8; font-size: 12px;
}
.chip.on { border-color: var(--tp-ice); color: var(--tp-ice); background: rgba(166, 217, 239, .12); }
.chip.is-ai { border-style: dashed; }
.tp-facet.is-comp > span { color: #d8b46a; }
.tp-ai { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 4px 0 0; color: #8fa2b2; font-size: 11.5px; }

.tp-consent { display: flex; gap: 8px; align-items: flex-start; margin-top: 14px; font-size: 12.5px; color: #c6d0d8; }
.tp-consent input, .tp-check input { flex: none; width: 14px; height: 14px; margin: 0; accent-color: var(--tp-coral); }
.tp-consent input { margin-top: 3px; }
.tp-saved { display: block; margin-top: 6px; color: #8fa2b2; font-size: 11px; }

.tp-filter-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; font-size: 12.5px; color: #c6d0d8; }
.tp-filter-row label, .tp-budget { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.tp-filter-row select, .tp-num {
  height: 34px; padding: 0 10px; border-radius: 10px;
  border: 1px solid rgba(238, 242, 245, .18); background: #101a22; color: #eef2f5; font-size: 12.5px;
}
.tp-filter-row select { width: auto; min-width: 90px; }
.tp-num { width: clamp(60px, 12vw, 84px); }
.tp-go { margin-left: auto; }

.tp-results { margin-top: 22px; }
.tp-warns { margin: 10px 0; padding-left: 18px; color: #d8b46a; font-size: 12.5px; line-height: 1.8; }
.tp-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; }
.tp-match { padding: 14px 16px; border: 1px solid rgba(166, 217, 239, .2); border-radius: 16px; background: rgba(16, 26, 34, .82); }
.tp-match-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.tp-rank { color: var(--tp-coral); font-size: 12px; letter-spacing: .1em; }
.tp-name { color: #eef2f5; font-weight: 600; text-decoration: none; }
.tp-name:hover { color: var(--tp-coral); }
.tp-match-head small { color: #8fa2b2; }
.tp-percent { margin-left: auto; color: var(--tp-ice); font-size: 18px; }
.tp-works { display: flex; gap: 10px; margin-top: 10px; overflow-x: auto; }
.tp-work { flex: 0 0 130px; margin: 0; }
.tp-work img { width: 100%; aspect-ratio: 4 / 5; object-fit: cover; border-radius: 10px; display: block; }
.tp-work figcaption { margin-top: 4px; color: #8fa2b2; font-size: 11px; }
.tp-good, .tp-unsure { margin: 10px 0 0; padding: 0; list-style: none; display: grid; gap: 5px; font-size: 12.5px; }
.tp-good li { display: flex; gap: 7px; align-items: flex-start; color: #bfe3c8; }
.tp-unsure li { display: flex; gap: 7px; align-items: flex-start; color: #d8b46a; }
.tp-good svg, .tp-unsure svg { flex: none; margin-top: 2px; }

.spin { animation: tp-spin 900ms linear infinite; }
@keyframes tp-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }

@media (max-width: 720px) {
  .taste-page { padding-top: 84px; }
  .tp-skip { margin-left: 0; }
  .tp-go { margin-left: 0; width: 100%; justify-content: center; }
}
</style>
