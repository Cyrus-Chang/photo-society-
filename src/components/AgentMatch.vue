<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { AlertTriangle, ChevronDown, LoaderCircle, Sparkles } from 'lucide-vue-next'
import { ApiError, matchPhotographers, resetAgentSession, type AgentAvailability, type AgentDaylight,
  type AgentEvidenceStatus, type AgentPoiChoice, type AgentQuote, type AgentQuotes,
  type AgentResult, type AgentRoute, type AgentSession, type AgentWeather } from '../services/api'
import { resolveWorkImage } from '../utils/media'
import { session } from '../utils/session'
import { slotAvailabilityLabel } from '../utils/slotAvailability'

const presets = [
  '西安周六预算 500，想拍夕阳',
  '西安，预算 800，下周末，想要港风街拍',
  '北京，周六，想拍古风汉服，预算 1200'
]

const request = ref(presets[0])
const loading = ref(false)
const error = ref('')
const result = ref<AgentResult | null>(null)
const slots = ref<AgentResult['slots']>(null)
const showTrace = ref(false)
const travelConsent = ref(false)
const activeSession = ref<AgentSession>()
const candidates = ref<AgentResult['candidates']>([])
const quotes = ref<AgentQuotes>()
const availability = ref<AgentAvailability>()
const route = ref<AgentRoute>()
const weather = ref<AgentWeather>()
const daylight = ref<AgentDaylight>()
const openingLine = ref('')
const communicationPoints = ref<string[]>([])
let generation = 0
let client = newClient()
let pending: AbortController | undefined
let expiryTimer: number | undefined
const currentTime = ref(Date.now())
const refreshClock = window.setInterval(() => { currentTime.value = Date.now() }, 1000 * 30)

function newClient() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const slotChips = computed(() => {
  const current = slots.value
  if (!current) return []
  return [
    current.city,
    current.date || current.when,
    current.timeRange?.join('–'),
    current.budgetRange?.label,
    current.people ? `${current.people} 人` : '',
    current.theme,
    current.sun,
    ...(current.styles || [])
  ].filter(Boolean)
})
const plannerLabel = computed(() => result.value?.planner === 'llm' ? 'LLM 规划' : '规则规划')
const traceNames: Record<string, string> = {
  safety_check: '安全检查', planner: '工具规划', parse_request: '整理约拍条件',
  search_works: '作品检索', check_slot: '档期核对', quotes: '报价查询',
  knowledge: '知识检索', route: '路线', weather: '天气', daylight: '日照'
}
const statusLabels: Record<string, string> = {
  ok: '已核对', rule: '规则规划', llm: 'LLM 规划', pass: '通过', review: '需人工复核', block: '已拦截',
  needs_time: '待补时段', auth_required: '需用拍社账号登录', consent_required: '需允许高德查询',
  missing_key: '高德服务尚未配置', missing_wgs84: '暂无可用的独立坐标',
  unknown: '待确认', unavailable: '暂不可用', timeout: '查询超时', busy: '查询繁忙',
  contract_mismatch: '返回内容无法核对', rate_limited: '服务限流', unauthorized: '服务暂不可用',
  choose_poi: '请选择地点', not_found: '未找到地点', cross_city: '仅支持同城路线',
  no_route: '未找到路线，可尝试另一种出行方式', metadata: '按公开标签匹配',
  insufficient: '证据不足', needs_scope: '待确认套餐', conflict: '资料有分歧', answered: '已找到原文'
}

function evidenceLabel(value?: AgentEvidenceStatus) {
  if (!value) return ''
  return [statusLabels[value.status] || '待核对', value.source, value.validDate, value.checkedAt?.replace('T', ' ')].filter(Boolean).join(' · ')
}

function scoreLabel(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(3) : '—'
}

function availabilityLabel(id: string) {
  const check = availability.value
  if (check?.status === 'needs_time') return '请提供起止时间'
  return slotAvailabilityLabel({
    availability: check?.rows?.[id] ?? 'unknown',
    availabilityReason: check?.availabilityReasons?.[id],
    bookedCount: check?.bookedCounts?.[id]
  })
}

function matchedTags(person: AgentResult['candidates'][number]) {
  return person.matchedTags?.length ? person.matchedTags : person.tags || []
}

function overlapLabel(person: AgentResult['candidates'][number]) {
  if (typeof person.tagOverlap === 'number') return `${person.tagOverlap} 个标签`
  const tags = matchedTags(person)
  return tags.length ? `${tags.length} 个标签` : '—'
}

function visibleQuotes(id: string) {
  return (quotes.value?.rows?.[id] || []).filter((item) => item.expiresAt == null || item.expiresAt * 1000 > currentTime.value)
}

function quoteLabel(quote: AgentQuote) {
  const source = quote.source === 'photographer_reference_price' ? '参考价' : '摄影师报价'
  if (quote.kind === 'negotiable') return `${source} · 面议`
  const money = (amount: number | null) => amount == null ? '待确认' : `¥${(amount / 100).toLocaleString('zh-CN')}`
  const unit = quote.billingUnit === 'hour' ? '/小时' : '/次'
  if (quote.kind === 'starting_at') return `${source} · ${money(quote.amountMinMinor)}${unit} 起`
  const value = quote.kind === 'range' ? `${money(quote.amountMinMinor)}–${money(quote.amountMaxMinor)}` : money(quote.amountMinMinor)
  return `${source} · ${value}${unit}`
}

function updateResult(next: AgentResult) {
  result.value = next
  if (!next.ok) return
  slots.value = next.slots
  const refresh = new Set(next.refresh)
  if (refresh.has('search_works')) {
    candidates.value = next.candidates
    openingLine.value = next.openingLine || ''
    communicationPoints.value = next.communicationPoints || []
  }
  if (refresh.has('quotes')) quotes.value = next.quotes
  if (refresh.has('check_slot')) availability.value = next.check_slot
  if (refresh.has('route')) {
    const updated = next.travel?.route
    route.value = travelConsent.value || updated?.status === 'consent_required' ? updated : undefined
  }
  if (refresh.has('weather')) {
    const updated = next.travel?.weather
    weather.value = travelConsent.value || updated?.status === 'consent_required' ? updated : undefined
  }
  if (refresh.has('daylight')) daylight.value = next.travel?.daylight
}

function clearConversation(clearText = true) {
  generation += 1
  pending?.abort()
  window.clearTimeout(expiryTimer)
  pending = undefined
  activeSession.value = undefined
  client = newClient()
  slots.value = null
  result.value = null
  candidates.value = []
  quotes.value = availability.value = route.value = weather.value = daylight.value = undefined
  openingLine.value = ''
  communicationPoints.value = []
  travelConsent.value = false
  showTrace.value = false
  loading.value = false
  error.value = ''
  if (clearText) request.value = ''
}

async function reset() {
  const id = activeSession.value?.id
  const previousClient = client
  clearConversation()
  const resetGeneration = generation
  if (id) {
    try {
      await resetAgentSession(previousClient, id)
    } catch {
      if (generation === resetGeneration) error.value = '已开启新会话，原会话将在服务端过期。'
    }
  }
}

async function run(poiChoice?: AgentPoiChoice) {
  if (loading.value) return
  const text = request.value.trim()
  if (!text && !poiChoice) {
    error.value = '请写下拍摄需求或要补充的条件。'
    return
  }
  const sentGeneration = ++generation
  pending = new AbortController()
  loading.value = true
  error.value = ''
  try {
    const next = await matchPhotographers(text, 3, {
      client, session: activeSession.value, travelConsent: travelConsent.value, signal: pending.signal, poiChoice
    })
    if (generation !== sentGeneration) return
    activeSession.value = next.session
    window.clearTimeout(expiryTimer)
    expiryTimer = window.setTimeout(() => {
      clearConversation(false)
      error.value = '约拍会话已过期，请重新描述拍摄需求。'
    }, (next.session?.expiresInSeconds ?? 1800) * 1000)
    updateResult(next)
    if (!poiChoice && request.value.trim() === text && next.ok) request.value = ''
  } catch (err) {
    if (generation !== sentGeneration) return
    if (err instanceof ApiError && (err.status === 410 || err.code === 'SESSION_REVISION')) clearConversation(false)
    error.value = err instanceof Error ? err.message : '撮合服务没有响应'
  } finally {
    if (generation === sentGeneration) {
      pending = undefined
      loading.value = false
    }
  }
}

watch(() => [session.authed, session.orderAccountId, session.since], () => {
  void reset()
}, { flush: 'sync' })
watch(travelConsent, (allowed) => {
  if (!allowed) {
    route.value = undefined
    weather.value = undefined
  }
})
onBeforeUnmount(() => {
  void reset()
  window.clearInterval(refreshClock)
})
</script>

<template>
  <section class="agent-match">
    <div class="agent-input">
      <label class="agent-label" for="agent-request">{{ activeSession ? '补充条件或继续提问' : '说说你想怎么拍' }}</label>
      <textarea
        id="agent-request"
        v-model="request"
        class="agent-textarea"
        rows="2"
        maxlength="400"
        :placeholder="activeSession ? '例如：改周日，从钟楼地铁站走' : '例如：西安周六预算 500，想拍夕阳'"
        @keydown.ctrl.enter.prevent="run()"
      />
      <div class="agent-presets">
        <button v-for="preset in presets" :key="preset" type="button" class="agent-preset" @click="request = preset">
          {{ preset }}
        </button>
      </div>
      <label class="agent-consent">
        <input v-model="travelConsent" type="checkbox" />
        允许向高德提供城市和我填写的公开地标，用于查询天气和路线
      </label>
      <div class="agent-actions">
        <button class="agent-run" type="button" :disabled="loading" @click="run()">
          <LoaderCircle v-if="loading" class="spin" :size="16" />
          <Sparkles v-else :size="16" />
          {{ loading ? '正在查询…' : activeSession ? '继续约拍对话' : '让 AI 帮我找人' }}
        </button>
        <button v-if="activeSession || loading" class="agent-preset" type="button" @click="reset">重置会话</button>
        <small v-if="result" class="agent-meta">{{ plannerLabel }} · {{ Math.round(result.latencyMs) }}ms</small>
      </div>
    </div>

    <p v-if="error" class="agent-error" role="alert"><AlertTriangle :size="15" />{{ error }}</p>

    <div v-if="result" class="agent-result">
      <div class="agent-slots">
        <span v-for="chip in slotChips" :key="chip" class="agent-slot">{{ chip }}</span>
      </div>
      <p class="agent-reply" role="status">{{ result.reply }}</p>
      <p v-for="warn in result.warnings" :key="warn" class="agent-warning">
        <AlertTriangle :size="14" />{{ warn }}
      </p>

      <details v-if="route || weather || daylight || result.missingFields?.some((key) => key === 'origin' || key === 'destination')"
        class="agent-details" :open="route?.status === 'choose_poi' || undefined">
        <summary>路线、天气与日照</summary>
        <div v-if="route" class="agent-detail-body">
          <strong>路线</strong>
          <p v-if="route.status === 'ok'">
            {{ route.origin }} → {{ route.destination }} · {{ route.mode === 'walking' ? '步行' : '公共交通' }}
            · {{ route.distanceM }} 米 · 约 {{ Math.ceil((route.durationS ?? 0) / 60) }} 分钟
            <span v-if="route.transferSummary"> · {{ route.transferSummary }}</span>
          </p>
          <template v-if="route.field && route.choices?.length">
            <p>请选择{{ route.field === 'origin' ? '起点' : '终点' }}</p>
            <div class="agent-presets">
              <button v-for="choice in route.choices" :key="choice.id" type="button" class="agent-preset"
                :disabled="loading" @click="run({ field: route.field!, id: choice.id })">
                {{ choice.name }}{{ choice.district ? ` · ${choice.district}` : '' }}
              </button>
            </div>
          </template>
          <small>{{ evidenceLabel(route) }}</small>
        </div>
        <p v-else-if="result.missingFields?.includes('destination')" class="agent-detail-body">请先提供同城拍摄地点，例如大雁塔。</p>
        <p v-else-if="result.missingFields?.includes('origin')" class="agent-detail-body">请提供公开出发地，例如地铁站。</p>
        <div v-if="weather" class="agent-detail-body">
          <strong>天气</strong>
          <p v-if="weather.status === 'ok'">白天 {{ weather.dayWeather }} · 夜间 {{ weather.nightWeather }}</p>
          <small>{{ evidenceLabel(weather) }}</small>
        </div>
        <div v-if="daylight" class="agent-detail-body">
          <strong>日照</strong>
          <p v-if="daylight.status === 'ok'">北京时间 · 日出 {{ daylight.sunrise?.slice(11, 16) }} · 日落 {{ daylight.sunset?.slice(11, 16) }} · {{ daylight.positionSource }}</p>
          <small>{{ evidenceLabel(daylight) }}</small>
        </div>
        <p v-if="route?.status === 'consent_required' || weather?.status === 'consent_required'" class="agent-detail-body">
          勾选高德查询许可后，可输入「查路线」或「查天气」。
        </p>
      </details>

      <details v-if="result.knowledge?.evidence?.length" class="agent-details">
        <summary>查看知识引用</summary>
        <div v-for="item in result.knowledge.evidence" :key="item.id" class="agent-detail-body">
          <blockquote>{{ item.text }}</blockquote>
          <small>{{ item.source }} · {{ item.scope === 'all' ? '通用范围' : item.scope }} · 版本 {{ item.version }}
            · 生效 {{ item.effective_from }}{{ item.effective_until ? ` 至 ${item.effective_until}` : '' }} · 更新 {{ item.updated_at }} · {{ item.id }}</small>
        </div>
      </details>

      <div v-if="openingLine || communicationPoints.length" class="agent-communication" style="display:grid;gap:6px;padding:12px;border:1px solid rgba(238,242,245,.1);border-radius:10px;background:rgba(238,242,245,.025);font-size:12px;line-height:1.7">
        <strong>开场话术</strong>
        <p>{{ openingLine || '可先从作品风格、日期和预算向对方确认。' }}</p>
        <template v-if="communicationPoints.length">
          <strong>沟通要点</strong>
          <ul>
            <li v-for="point in communicationPoints" :key="point">{{ point }}</li>
          </ul>
        </template>
      </div>

      <div v-if="candidates.length" class="agent-compare" style="overflow-x:auto">
        <table style="width:100%;border-collapse:collapse;min-width:680px;font-size:11px">
          <thead>
            <tr style="text-align:left;color:rgba(238,242,245,.48)">
              <th style="padding:8px">摄影师</th>
              <th style="padding:8px">城市</th>
              <th style="padding:8px">档期</th>
              <th style="padding:8px">标签重合</th>
              <th style="padding:8px">向量分</th>
              <th style="padding:8px">报价</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="person in candidates" :key="`compare-${person.photographerId}`" style="border-top:1px solid rgba(238,242,245,.08)">
              <td style="padding:8px;color:rgba(238,242,245,.88)">{{ person.name }}</td>
              <td style="padding:8px">{{ person.city }} · {{ person.crossCity ? '异地' : '同城' }}</td>
              <td style="padding:8px">{{ availabilityLabel(person.photographerId) }}</td>
              <td style="padding:8px">{{ overlapLabel(person) }}</td>
              <td style="padding:8px">{{ scoreLabel(person.vectorScore ?? person.score) }}</td>
              <td style="padding:8px">{{ visibleQuotes(person.photographerId).length ? '有发布记录' : '待确认' }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <ol v-if="candidates.length" class="agent-candidates">
        <li v-for="(person, index) in candidates" :key="person.photographerId" class="agent-candidate">
          <div class="agent-candidate-head">
            <span class="agent-rank">{{ String(index + 1).padStart(2, '0') }}</span>
            <div class="agent-candidate-id">
              <strong>{{ person.name }}</strong>
              <small>{{ person.city }} · {{ (person.tags || []).join(' / ') || '标签待补充' }}</small>
            </div>
            <span class="agent-flag" :class="{ 'is-local': !person.crossCity }">{{ person.crossCity ? '异地' : '同城' }}</span>
          </div>

          <div class="agent-works">
            <figure v-for="work in person.works" :key="work.id" class="agent-work">
              <img :src="resolveWorkImage(work.imageUrl)" :alt="work.title" loading="lazy" />
              <figcaption>
                <strong>{{ work.title }}</strong>
                <span>{{ work.reason }}</span>
              </figcaption>
            </figure>
          </div>

          <p class="agent-slot-line">档期 {{ availabilityLabel(person.photographerId) }}
            <span v-if="availability?.validDate"> · {{ availability.validDate }} {{ availability.timeRange?.join('–') }}</span>
            <span v-if="availability?.source"> · {{ availability.source }} · {{ availability.checkedAt?.replace('T', ' ') }}</span>
          </p>
          <div v-if="visibleQuotes(person.photographerId).length" class="agent-detail-body agent-quote">
            <div v-for="quote in visibleQuotes(person.photographerId)" :key="quote.quoteId">
              <p>{{ quoteLabel(quote) }} · {{ quote.currency }}</p>
              <small>{{ quote.workId ? person.works.find((work) => work.id === quote.workId)?.title : '摄影师通用报价' }}
                · {{ quote.scope || '套餐范围待确认' }} · 更新 {{ new Date(quote.updatedAt * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) }}
              </small>
            </div>
          </div>
          <p v-else class="agent-slot-line">
            {{ quotes?.status === 'auth_required' ? '报价需用拍社账号登录查看' : '报价待确认' }}
          </p>
        </li>
      </ol>

      <button class="agent-trace-toggle" type="button" :aria-expanded="showTrace" @click="showTrace = !showTrace">
        <ChevronDown :size="14" :style="{ transform: showTrace ? 'rotate(180deg)' : 'none' }" />
        这次 Agent 调了哪些工具
      </button>
      <ul v-if="showTrace" class="agent-trace agent-trace-list">
        <li v-for="step in result.toolTrace" :key="step.tool">
          {{ traceNames[step.tool] || step.tool }} · {{ evidenceLabel(step.result as AgentEvidenceStatus) }}
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.agent-consent { justify-content: flex-start; text-align: left; cursor: pointer; display: flex; align-items: flex-start; gap: .55rem; color: rgba(238, 242, 245, .74); font-size: 12px; line-height: 1.6; }
.agent-consent input { flex: none; width: 15px; height: 15px; margin: 3px 0 0; accent-color: #e98b6b; }
.agent-details { border: 1px solid rgba(238, 242, 245, .12); border-radius: 10px; padding: 10px 12px; font-size: 12px; }
.agent-details summary { cursor: pointer; color: rgba(238, 242, 245, .84); }
.agent-detail-body { display: grid; gap: 5px; margin: 8px 0 4px; line-height: 1.55; overflow-wrap: anywhere; }
.agent-detail-body p, .agent-detail-body blockquote { margin: 0; }
.agent-detail-body small { color: rgba(238, 242, 245, .64); }
.agent-quote { border-top: 1px solid rgba(238, 242, 245, .1); padding-top: 8px; margin: 0; }
.agent-trace-list { list-style: none; padding-inline-start: 12px; }
</style>
