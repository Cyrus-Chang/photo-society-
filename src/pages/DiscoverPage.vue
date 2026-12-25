<script setup lang="ts">
import { ArrowRight, PanelLeftClose, PanelLeftOpen, SlidersHorizontal } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import AuthorFilters from '../components/AuthorFilters.vue'
import BookingFilterModal from '../components/BookingFilterModal.vue'
import PageAtmosphere from '../components/PageAtmosphere.vue'
import StyleFinder from '../components/StyleFinder.vue'
import { browsePortfolio, getWorks, WorksSearchError, type WorksResult } from '../services/api'
import { bookingFilterRequest } from '../utils/bookingFlow'
import { AVAILABLE_DISTRICTS, searchWorks, UNRESTRICTED_WORKS_CITY, works as localWorks, worksSearchCity } from '../data/mock'
import { showcaseWorks } from '../data/newShowcase'
import { hasRole, isCertifiedPhotographer, session } from '../utils/session'
import type { BudgetFilter, BudgetStatus, DiscoverQuery, FilterPayload, WorkCard } from '../types'
import { budgetLabel, quoteLabel, readDiscoverBudget, withoutBudget } from '../utils/discoverBudget'
import { currentMatchProfile } from '../utils/matchProfile'
import { interleaveWorks } from '../utils/interleaveWorks'
import { localPortfolioId, localPortfolioProfile } from '../utils/localPortfolio'
import { resolveWorkImage, uiUrl } from '../utils/media'
import { authorReveal } from '../utils/authorReveal'
import { hasTasteProfile, tasteLikes } from '../utils/tasteProfile'
import { rememberDiscoverReturn, takeDiscoverReturn } from '../utils/discoverReturn'

const route = useRoute()
const router = useRouter()
const bundledWorkImages = new Map([...localWorks, ...showcaseWorks]
  .filter(work => work.imageUrl.startsWith('/src/assets/') || work.imageUrl.startsWith('/assets/')
    || work.imageUrl.startsWith('/works/paishe-new/'))
  .map(work => [work.id, work.imageUrl]))
const query = computed<DiscoverQuery>(() => ({
  location: typeof route.query.location === 'string' ? route.query.location : '西安 · 小寨',
  scene: routeString('scene'),
  shootAt: routeString('shootAt')
}))
const budgetState = computed(() => readDiscoverBudget(route.query))
const budgetStatus = ref<BudgetStatus>('unavailable')
const budgetActive = computed(() => Boolean(budgetState.value.filter || budgetState.value.error))
const canEditBudget = computed(() => budgetStatus.value === 'available' || !!budgetState.value.error)
const searchError = ref<WorksSearchError>()
// 2026-11-17 用户：「摄影师的人都在西安，上海南京那些是作品的拍摄地」。
// 所以区与档期筛的是**作者**（后端读 photographer-availability.json），不是作品拍摄地。
const districts = computed(() => (routeString('districts') || routeString('district')).split(',').filter(Boolean))
const dates = computed(() => routeString('dates').split(',').filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value)))
const localResult = ref<WorksResult>()
const showElsewhere = ref(false)
const loading = ref(true)
let searchId = 0
let pendingSearch: AbortController | undefined
const filterOpen = ref(false)
const hoverIndex = ref(-1)
const gridRef = ref<HTMLDivElement | null>(null)
const sidebarMedia = window.matchMedia('(max-width: 960px)')
const motionMedia = window.matchMedia('(prefers-reduced-motion: reduce)')
const narrowSidebar = ref(sidebarMedia.matches)
const sidebarOpen = ref(!narrowSidebar.value)
const sidebarId = useId()
const dockId = useId()
const sidebarRef = ref<HTMLElement | null>(null)
const sidebarToggle = ref<HTMLButtonElement | null>(null)
const mainRef = ref<HTMLElement | null>(null)
const toolStage = ref<HTMLDivElement | null>(null)
const toolsRef = ref<HTMLDivElement | null>(null)
const toolsDocked = ref(false)
const toolSourceHeight = ref(0)
const chairImage = uiUrl('chair-rain.webp')

function routeString(key: string) {
  const value = route.query[key]
  return typeof value === 'string' ? value : ''
}

const city = computed(() => worksSearchCity(query.value.location))
const cityDistricts: Record<string, string[]> = {
  西安: AVAILABLE_DISTRICTS,
  成都: ['锦江区', '青羊区', '金牛区', '武侯区', '成华区', '龙泉驿区', '青白江区', '新都区', '温江区', '双流区', '郫都区', '新津区'],
  青岛: ['市南区', '市北区', '李沧区', '崂山区', '城阳区', '黄岛区', '即墨区'],
  北京: ['东城区', '西城区', '朝阳区', '海淀区', '丰台区', '石景山区', '通州区', '昌平区', '大兴区', '顺义区', '房山区', '门头沟区', '怀柔区', '平谷区', '密云区', '延庆区'],
  上海: ['黄浦区', '徐汇区', '长宁区', '静安区', '普陀区', '虹口区', '杨浦区', '浦东新区', '闵行区', '宝山区', '嘉定区', '金山区', '松江区', '青浦区', '奉贤区', '崇明区'],
  杭州: ['上城区', '拱墅区', '西湖区', '滨江区', '萧山区', '余杭区', '临平区', '钱塘区', '富阳区', '临安区'],
  广州: ['越秀区', '荔湾区', '海珠区', '天河区', '白云区', '黄埔区', '番禺区', '花都区', '南沙区', '从化区', '增城区'],
  深圳: ['罗湖区', '福田区', '南山区', '盐田区', '宝安区', '龙岗区', '龙华区', '坪山区', '光明区'],
  重庆: ['渝中区', '江北区', '南岸区', '沙坪坝区', '九龙坡区', '大渡口区', '渝北区', '巴南区', '北碚区'],
  南京: ['玄武区', '秦淮区', '建邺区', '鼓楼区', '栖霞区', '雨花台区', '浦口区', '江宁区', '六合区', '溧水区', '高淳区'],
  武汉: ['江岸区', '江汉区', '硚口区', '汉阳区', '武昌区', '青山区', '洪山区', '东西湖区', '汉南区', '蔡甸区', '江夏区', '黄陂区', '新洲区'],
  厦门: ['思明区', '海沧区', '湖里区', '集美区', '同安区', '翔安区']
}
const availableDistricts = computed(() => cityDistricts[city.value] ?? [])
const locationParts = computed(() => query.value.location.split('·').map((part) => part.trim()))
const filterInitial = computed<Partial<FilterPayload>>(() => ({
  ai: routeString('recommend') !== 'off',
  city: city.value || UNRESTRICTED_WORKS_CITY,
  address: locationParts.value[1] || '',
  ...(routeString('filterDate') ? { date: routeString('filterDate'), slot: routeString('filterSlot') } : {}),
  ...(routeString('filterType') ? { type: routeString('filterType'), styles: routeString('filterStyles').split('|').filter(Boolean) } : {})
}))
const budgetInitial = computed(() => ({
  min: routeString('budgetMin'),
  max: routeString('budgetMax'),
  billingUnit: routeString('billingUnit') === 'hour' ? 'hour' as const : 'session' as const
}))
const authorFilters = computed(() => ({
  districts: districts.value,
  dates: dates.value,
  bookableOnly: true
}))
// 2026-12-16 客户匹配资料只随请求发给后端排序；前端不显示分数或理由。
const matchProfile = computed(() => filterInitial.value.ai ? currentMatchProfile() : undefined)
const searchKey = computed(() => JSON.stringify([query.value, authorFilters.value, budgetState.value.filter, budgetState.value.error, matchProfile.value]))
const browsePublished = computed(() => !routeString('scene') && !routeString('shootAt') && !routeString('filterType')
  && !districts.value.length && !dates.value.length && !budgetActive.value)
const works = computed(() => {
  const data = showElsewhere.value
    ? searchWorks(query.value, { ...authorFilters.value, city: '', excludeCity: city.value })
    : localResult.value?.data ?? []
  const visible = data.filter(work => !work.imageUrl.startsWith('http')).map(work => work.photographerId === localPortfolioId.value
    ? { ...work, photographerName: localPortfolioProfile.value.name, photographerAvatar: localPortfolioProfile.value.avatar }
    : work)
  if (!browsePublished.value || (localResult.value?.aiUsed && Object.values(matchProfile.value ?? {}).some(Boolean))) return visible
  if (routeString('location') || showElsewhere.value) return interleaveWorks(visible)
  const originalSample = visible.find(work => work.id === 'w-001')
  const mixed = interleaveWorks(visible.filter(work => work.id !== 'w-001'))
  if (originalSample) mixed.push(originalSample)
  return mixed
})
const aiUsed = computed(() => !showElsewhere.value && localResult.value?.aiUsed)
const emptyHeading = computed(() => {
  if (budgetState.value.filter) return '没有同口径报价符合预算'
  if (showElsewhere.value) return '异地暂无结果'
  return city.value ? '本城暂无结果' : '暂无结果'
})

const pad = (value: number) => String(value).padStart(2, '0')

// 数据里没有真实长宽比：用固定的「竖幅 / 方幅 / 横幅」节奏把三种跨度铺开，
// 避免所有格子同高（横幅 6 栏、其余 4 栏，12 栏栅格）。
const aspectCycle = ['is-portrait', 'is-square', 'is-square', 'is-landscape', 'is-landscape']
const spanOf = (index: number) => (index % 5 === 3 || index % 5 === 4 ? 6 : 4)
const aspectClass = (index: number) => aspectCycle[index % aspectCycle.length]

function framePos(index: number) {
  let col = 0
  let row = 0
  for (let i = 0; i < index; i += 1) {
    const width = spanOf(i)
    if (col + width > 12) {
      row += 1
      col = 0
    }
    col += width
    if (col >= 12) {
      row += 1
      col = 0
    }
  }
  return { col, row }
}

function frameStyle(index: number, total: number): Record<string, string> {
  const { col, row } = framePos(index)
  const style: Record<string, string> = { '--ps-delay': `${row * 60 + Math.round(col / 4) * 40}ms` }
  // 末张吃掉整行剩下的栏位：不留半行空洞，也不再用「END / 张数」补丁。
  if (total > 1 && index === total - 1) {
    const remaining = 12 - (col + spanOf(index))
    if (remaining > 1) style['--ps-frame-span'] = `span ${spanOf(index) + remaining}`
  }
  return style
}

// 首屏前几张图参与 LCP，改为立即加载并提高优先级；其余仍懒加载。
const EAGER_COUNT = 4
// 图片加载失败时按作品 id 记下来，渲染占位与「重新加载」，不让卡片变成空白框。
const failedImages = ref<Record<string, boolean>>({})
const imageRetries = ref<Record<string, number>>({})
function imageFailed(workId: string) {
  return Boolean(failedImages.value[workId])
}
function onImageError(workId: string) {
  failedImages.value = { ...failedImages.value, [workId]: true }
}
function retryImage(workId: string) {
  const next = { ...failedImages.value }
  delete next[workId]
  failedImages.value = next
  // 换 key 重挂 <img>，强制浏览器重新请求（同 URL 会走缓存失败结果）
  imageRetries.value = { ...imageRetries.value, [workId]: (imageRetries.value[workId] ?? 0) + 1 }
}

let dockFrame = 0
let dockObserver: ResizeObserver | undefined
let dockTransition: ViewTransition | undefined
let galleryResizeId = 0
const galleryAnimations = new Map<HTMLElement, Animation>()
const galleryTargets = '.ps-tools, .ps-results-status, .ps-skel, .ps-loading-label, .ps-frame, .ps-empty'

function stopGalleryAnimations() {
  for (const animation of galleryAnimations.values()) animation.cancel()
  galleryAnimations.clear()
}

function setSidebarOpen(open: boolean, animateGallery = true) {
  if (open === sidebarOpen.value) return
  dockTransition?.skipTransition()
  if (!open && sidebarRef.value?.contains(document.activeElement)) {
    sidebarToggle.value?.focus({ preventScroll: true })
  }

  // 先记下当前画面，再一次性更新网格。动画只补间屏幕内元素的变换。
  const main = mainRef.value
  const canAnimate = animateGallery && main && !narrowSidebar.value && !motionMedia.matches
    && typeof main.animate === 'function'
  const frames = canAnimate
    ? Array.from(main.querySelectorAll<HTMLElement>(galleryTargets), (element) => ({
        element,
        first: element.getBoundingClientRect()
      }))
    : []
  const resizeId = ++galleryResizeId
  stopGalleryAnimations()
  sidebarOpen.value = open
  if (!frames.length) return

  void nextTick(() => {
    if (resizeId !== galleryResizeId || !main?.isConnected) return
    const viewportTop = sidebarToggle.value?.offsetTop ?? 0
    const isVisible = (rect: DOMRect) => rect.bottom > viewportTop && rect.top < window.innerHeight

    // 滚到作品中段时固定第一张可见作品的纵向位置，避免换宽后跳到别的作品。
    if (toolsDocked.value) {
      const anchor = frames.find(({ element, first }) => element.classList.contains('ps-frame') && isVisible(first))
      if (anchor) {
        const shift = anchor.element.getBoundingClientRect().top - anchor.first.top
        if (Math.abs(shift) >= 1) window.scrollBy({ top: shift, behavior: 'instant' })
      }
    }

    const positions = frames.map(({ element, first }) => ({ element, first, last: element.getBoundingClientRect() }))
    for (const { element, first, last } of positions) {
      if ((!isVisible(first) && !isVisible(last)) || !last.width || !last.height) continue
      const x = first.left - last.left
      const y = first.top - last.top
      if (Math.abs(x) < 1 && Math.abs(y) < 1 && first.width === last.width && first.height === last.height) continue
      const animation = element.animate(
        [
          { transform: `translate(${x}px, ${y}px) scale(${first.width / last.width}, ${first.height / last.height})` },
          { transform: 'translate(0px, 0px) scale(1, 1)' }
        ],
        { duration: 360, easing: 'cubic-bezier(.22, 1, .36, 1)' }
      )
      galleryAnimations.set(element, animation)
      animation.onfinish = () => {
        if (galleryAnimations.get(element) === animation) galleryAnimations.delete(element)
      }
    }
  })
}

function syncSidebarViewport() {
  galleryResizeId += 1
  stopGalleryAnimations()
  narrowSidebar.value = sidebarMedia.matches
  setSidebarOpen(!narrowSidebar.value, false)
  scheduleDockCheck()
}

// 用原位容器的下沿判断是否滚出视野。移入时保留它的高度，避免作品区跳动。
function scheduleDockCheck() {
  if (dockFrame) return
  dockFrame = requestAnimationFrame(() => {
    dockFrame = 0
    const stage = toolStage.value
    const toggle = sidebarToggle.value
    if (!stage || !toggle || dockTransition) return
    const sourceBottom = stage.getBoundingClientRect().bottom
    const stickyTop = toggle.getBoundingClientRect().top
    // 回滚留出 20px，避免在吸附边界反复切换。
    const dock = sourceBottom <= stickyTop + (toolsDocked.value ? 20 : 0)
    if (dock !== toolsDocked.value) moveTools(dock)
  })
}

function moveTools(dock: boolean) {
  const tools = toolsRef.value
  if (!tools) return
  galleryAnimations.get(tools)?.cancel()
  galleryAnimations.delete(tools)
  const focused = document.activeElement
  const restoreFocus = focused instanceof HTMLElement && tools.contains(focused)
  const update = async () => {
    if (!toolsRef.value) return
    if (dock) toolSourceHeight.value = tools.offsetHeight
    toolsDocked.value = dock
    await nextTick()
    if (restoreFocus) {
      const target = dock && !sidebarOpen.value ? sidebarToggle.value : focused
      target?.focus({ preventScroll: true })
    }
  }

  if (!motionMedia.matches && sidebarOpen.value && !narrowSidebar.value && document.startViewTransition) {
    // 用同一组控件的前后快照做位移，同时让页面继续滚动。
    const root = document.documentElement
    root.classList.add('ps-tools-transfer')
    dockTransition = document.startViewTransition(update)
    const finish = () => {
      root.classList.remove('ps-tools-transfer')
      dockTransition = undefined
      if (toolsRef.value) scheduleDockCheck()
    }
    void dockTransition.finished.then(finish, finish)
    return
  }

  void update().then(() => {
    if (!motionMedia.matches && (!dock || sidebarOpen.value)) {
      tools.animate?.(
        [{ opacity: 0.35, transform: `translate${dock ? 'X(-8px)' : 'Y(-8px)'}` }, { opacity: 1, transform: 'none' }],
        { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' }
      )
    }
  })
}

function handleSidebarEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && sidebarOpen.value && !filterOpen.value && (
    narrowSidebar.value || sidebarRef.value?.contains(document.activeElement) || document.activeElement === sidebarToggle.value
  )) setSidebarOpen(false)
}

let observer: IntersectionObserver | null = null

function clearReveal() {
  observer?.disconnect()
  observer = null
  gridRef.value?.classList.remove('is-armed')
}

// 只播一次：进入视口后立刻 unobserve；JS 失效或不支持时保持默认可见态。
function armReveal() {
  if (typeof window === 'undefined') return
  if (typeof IntersectionObserver === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const grid = gridRef.value
  if (!grid) return
  observer?.disconnect()
  grid.classList.add('is-armed')
  try {
    observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return
        // 用 data 属性而不是 class：Vue 重渲染 :class 时会整段覆盖 className，
        // 选中态一变，命令式加上的 is-in 会被抹掉（卡片会瞬间消失）。
        entry.target.setAttribute('data-revealed', '')
        observer?.unobserve(entry.target)
      })
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' })
  } catch {
    grid.classList.remove('is-armed')
    return
  }
  grid.querySelectorAll('.ps-frame').forEach((el) => observer?.observe(el))
}

async function load() {
  const id = ++searchId
  pendingSearch?.abort()
  const invalid = budgetState.value.error
  searchError.value = invalid ? new WorksSearchError(invalid, 422) : undefined
  loading.value = true
  localResult.value = undefined
  if (invalid) {
    loading.value = false
    pendingSearch = undefined
    return
  }
  const controller = new AbortController()
  pendingSearch = controller
  try {
    const [result, portfolio] = await Promise.all([
      getWorks(query.value, { ...authorFilters.value, budget: budgetState.value.filter, matchProfile: matchProfile.value }, controller.signal),
      browsePublished.value ? browsePortfolio(city.value, controller.signal).catch(() => []) : []
    ])
    if (id === searchId) {
      const hits = new Map(result.data.map(work => [work.id, work]))
      const published = portfolio.map(work => {
        const hit = hits.get(work.id)
        hits.delete(work.id)
        return {
          ...work,
          imageUrl: result.degraded ? bundledWorkImages.get(work.id) ?? work.imageUrl : work.imageUrl,
          quote: hit?.quote, quoteStatus: hit?.quoteStatus, matchReason: hit?.matchReason
        }
      })
      const data = [...published, ...hits.values()]
      if (result.aiUsed && Object.values(matchProfile.value ?? {}).some(Boolean)) {
        // 补充公开作品时保留服务端匹配顺序，未命中的作品排在末尾。
        const rank = new Map(result.data.map((work, index) => [work.id, index]))
        data.sort((a,b) => (rank.get(a.id) ?? data.length) - (rank.get(b.id) ?? data.length))
      }
      localResult.value = { ...result, data }
      budgetStatus.value = result.budgetStatus ?? 'unavailable'
    }
  } catch (error) {
    if (id !== searchId || controller.signal.aborted) return
    searchError.value = error instanceof WorksSearchError ? error : new WorksSearchError('检索暂不可用，请稍后重试。')
    if (searchError.value.status === 401) budgetStatus.value = 'auth_required'
    if (searchError.value.code === 'BUDGET_FILTER_UNAVAILABLE') budgetStatus.value = 'unavailable'
  } finally {
    if (id === searchId) {
      loading.value = false
      pendingSearch = undefined
    }
  }
}

function toggleElsewhere() {
  if (budgetActive.value) return
  hoverIndex.value = -1
  showElsewhere.value = !showElsewhere.value
}

function returnSearchKey() {
  return JSON.stringify([route.fullPath, searchKey.value, session.loginName, session.since, session.orderAccountId])
}

function rememberPosition(workId: string) {
  rememberDiscoverReturn({
    workId, top: window.scrollY, sidebarOpen: sidebarOpen.value, showElsewhere: showElsewhere.value
  }, returnSearchKey(), localResult.value)
}

async function openAuthor(work: WorkCard, event: MouseEvent) {
  if (authorReveal.value) return
  rememberPosition(work.id)
  const media = (event.currentTarget as HTMLElement).closest('.ps-frame')?.querySelector('.ps-frame-media')
  const image = media?.querySelector('img')
  if (!motionMedia.matches && typeof Element.prototype.animate === 'function' && media && image?.naturalWidth) {
    const style = getComputedStyle(image)
    authorReveal.value = {
      work, image: image.currentSrc || image.src, origin: media.getBoundingClientRect(),
      fit: style.objectFit, position: style.objectPosition, ready: false
    }
    await nextTick()
  }
  try {
    const failure = await router.push({ name: 'photographer', params: { id: work.photographerId },
      query: { work: work.id, returnTo: route.fullPath, quote: work.quote?.quoteId } })
    if (failure) authorReveal.value = null
  } catch (error) {
    authorReveal.value = null
    console.error('无法打开作者主页', error)
  }
}

function prettyDate(iso: string) {
  const parts = iso.split('-')
  return parts.length === 3 ? `${Number(parts[1])} 月 ${Number(parts[2])} 日` : iso
}

function applyFilter(payload: FilterPayload, original: FilterPayload, budget?: BudgetFilter) {
  const next: LocationQueryRaw = canEditBudget.value && (budget || budgetActive.value)
    ? { ...withoutBudget(route.query), ...budget } : { ...route.query }
  next.recommend = payload.ai ? undefined : 'off'
  // 旧链接没有结构化时段和风格，单改预算时保留原检索描述。
  if (payload.city !== original.city || payload.address !== original.address) {
    next.location = payload.address ? `${payload.city} · ${payload.address}` : payload.city
    if (payload.city !== original.city) { next.district = undefined; next.districts = undefined }
  }
  if (payload.type !== original.type || payload.styles.join('|') !== original.styles.join('|')) {
    next.scene = `${payload.type} · ${payload.styles.join(' / ') || '不限风格'}`
    next.filterType = payload.type
    next.filterStyles = payload.styles.join('|') || undefined
  }
  if (payload.date !== original.date || payload.slot !== original.slot) {
    next.shootAt = `${prettyDate(payload.date)}${payload.slot ? ` · ${payload.slot}` : ''}`
    next.filterDate = payload.date
    next.filterSlot = payload.slot || undefined
  }
  filterOpen.value = false
  showElsewhere.value = false
  void router.push({ name: 'discover', query: next })
}

function clearBudget() {
  void router.push({ name: 'discover', query: withoutBudget(route.query) })
}

function changeAuthorFilters(selectedDistricts: string[], selectedDates: string[]) {
  void router.push({ name: 'discover', query: { ...route.query, district: undefined, districts: selectedDistricts.length ? selectedDistricts.join(',') : undefined, day: undefined, dates: selectedDates.length ? selectedDates.join(',') : undefined } })
}


function signInForBudget() {
  void router.push({ name: 'login', query: { orderSession: '1', redirect: route.fullPath } })
}

watch(searchKey, () => {
  if (route.name !== 'discover') return
  showElsewhere.value = false
  void load()
})

watch(() => route.query.filter, (value) => {
  // 2026-11-16 用户：不要一打开约拍页就弹筛选窗。
  // 只有显式带 ?filter=1（他真的点了「开始约拍」）才开一次，开完立刻把参数抹掉，
  // 避免刷新 / 后退 / 从别处回来时又弹。平时的入口是页面上的「条件筛选」按钮。
  if (value !== '1') return
  if (hasRole.value || isCertifiedPhotographer.value) filterOpen.value = true
  const cleaned = { ...route.query }
  delete cleaned.filter
  void router.replace({ name: 'discover', query: cleaned })
}, { immediate: true })

// 「要不要开始约拍」里点开始：只递增信号，不改 query，页面不重挂载
watch(bookingFilterRequest, () => { filterOpen.value = true })
watch([loading, works], async () => {
  if (loading.value) {
    clearReveal()
    return
  }
  await nextTick()
  armReveal()
})
onMounted(() => {
  sidebarMedia.addEventListener('change', syncSidebarViewport)
  window.addEventListener('scroll', scheduleDockCheck, { passive: true })
  window.addEventListener('resize', scheduleDockCheck)
  window.addEventListener('keydown', handleSidebarEscape)
  if (toolStage.value && typeof ResizeObserver !== 'undefined') {
    dockObserver = new ResizeObserver(scheduleDockCheck)
    dockObserver.observe(toolStage.value)
  }
  scheduleDockCheck()
  const currentSearch = returnSearchKey()
  const restored = takeDiscoverReturn(currentSearch)
  if (restored) {
    sidebarOpen.value = restored.snapshot.sidebarOpen
    if (!budgetActive.value) showElsewhere.value = restored.snapshot.showElsewhere
  }
  const restorePosition = async () => {
    if (!restored) return
    await nextTick()
    requestAnimationFrame(() => {
      if (!gridRef.value || route.name !== 'discover' || returnSearchKey() !== currentSearch) return
      window.scrollTo({ top: restored.snapshot.top, behavior: 'instant' })
      gridRef.value.querySelector<HTMLElement>(`[data-work-id="${CSS.escape(restored.snapshot.workId)}"]`)
        ?.focus({ preventScroll: true })
    })
  }
  if (restored?.result && !budgetActive.value) {
    localResult.value = restored.result
    budgetStatus.value = restored.result.budgetStatus ?? 'unavailable'
    loading.value = false
    void restorePosition()
  } else {
    void load().then(restorePosition)
  }
})

onBeforeUnmount(() => {
  searchId += 1
  pendingSearch?.abort()
  clearReveal()
  galleryResizeId += 1
  stopGalleryAnimations()
  sidebarMedia.removeEventListener('change', syncSidebarViewport)
  window.removeEventListener('scroll', scheduleDockCheck)
  window.removeEventListener('resize', scheduleDockCheck)
  window.removeEventListener('keydown', handleSidebarEscape)
  cancelAnimationFrame(dockFrame)
  dockObserver?.disconnect()
  dockTransition?.skipTransition()
})
</script>

<template>
  <div class="discover-v2 ps-discover">
    <PageAtmosphere variant="discover" />
    <div class="discover-v2-noise" aria-hidden="true" />

    <div class="discover-v2-layout" :class="{ 'is-sidebar-open': sidebarOpen }">
      <button
        ref="sidebarToggle"
        class="ps-sidebar-toggle"
        type="button"
        :aria-controls="sidebarId"
        :aria-expanded="sidebarOpen"
        :aria-label="sidebarOpen ? '收起侧栏' : toolsDocked ? '展开侧栏与筛选' : '展开侧栏'"
        @click="setSidebarOpen(!sidebarOpen)"
      >
        <Transition name="ps-switch" mode="out-in">
          <span :key="sidebarOpen ? 'open' : toolsDocked ? 'docked' : 'closed'" class="ps-toggle-label">
            <PanelLeftClose v-if="sidebarOpen" :size="16" aria-hidden="true" />
            <PanelLeftOpen v-else :size="16" aria-hidden="true" />
            {{ sidebarOpen ? '收起侧栏' : toolsDocked ? '展开侧栏与筛选' : '展开侧栏' }}
          </span>
        </Transition>
      </button>

      <div class="ps-sidebar-scrim" aria-hidden="true" @click="setSidebarOpen(false)" />

      <aside
        :id="sidebarId"
        ref="sidebarRef"
        class="field-brief-v2 ps-call-sheet"
        aria-label="约拍侧栏"
        :class="{ 'is-linked': hoverIndex >= 0 }"
        :inert="!sidebarOpen"
        :aria-hidden="!sidebarOpen"
      >
        <div class="ps-sheet-head"><span>CALL SHEET</span><b>{{ pad(works.length) }} 张</b></div>
        <div class="ps-sheet-body">
          <h1>{{ city ? locationParts[0] : UNRESTRICTED_WORKS_CITY }}<em v-if="city">{{ locationParts[1] || '现场' }}</em></h1>
          <dl>
            <div data-field="place"><dt>地点</dt><dd>{{ city ? query.location : UNRESTRICTED_WORKS_CITY }}</dd></div>
            <div data-field="time"><dt>时间</dt><dd>{{ query.shootAt || '不限' }}</dd></div>
            <div data-field="scene"><dt>现场感觉</dt><dd>{{ query.scene || '不限' }}</dd></div>
            <div v-if="budgetState.filter" data-field="budget">
              <dt>预算 · 人民币 CNY</dt>
              <dd>{{ budgetLabel(budgetState.filter.budgetMin, budgetState.filter.budgetMax) }}／{{ budgetState.filter.billingUnit === 'hour' ? '小时' : '次' }}</dd>
            </div>
            <div v-else-if="budgetState.preference" data-field="budget">
              <dt>预算偏好 · 未参与筛选</dt><dd>{{ budgetState.preference }}</dd>
            </div>
          </dl>
          <button v-if="budgetState.preference" class="discover-edit ps-link" type="button" @click="clearBudget">清空预算偏好</button>
          <button class="ps-filter-open" type="button" @click="filterOpen = true">
            <SlidersHorizontal :size="16" aria-hidden="true" />
            条件筛选
          </button>
          <div :id="dockId" class="ps-tools-dock" />
        </div>

      </aside>

      <main ref="mainRef" class="discover-v2-main" :inert="narrowSidebar && sidebarOpen">
        <div
          ref="toolStage"
          class="ps-tool-stage"
          :class="{ 'is-docked': toolsDocked }"
          :style="{ '--ps-source-height': `${toolSourceHeight}px` }"
        >
          <Teleport defer :to="`#${dockId}`" :disabled="!toolsDocked">
            <div ref="toolsRef" class="ps-tools" :class="{ 'is-docked': toolsDocked }">
              <StyleFinder :city="city" :compact="toolsDocked" />
              <div class="ps-taste-entry">
                <RouterLink class="slot-link" to="/taste">审美画像 · 多图找摄影师 <ArrowRight :size="14" /></RouterLink>
                <span v-if="hasTasteProfile()" class="ps-taste-note">已启用本机画像（{{ tasteLikes().length }} 张喜欢）</span>
              </div>
              <div class="ps-author-filters" role="group" aria-label="按摄影师常驻区与档期筛选">
                <span class="ps-author-filters-label">摄影师常驻 · {{ city || '不限城市' }}</span>
                <AuthorFilters :key="city" :city="city" :options="availableDistricts" :districts="districts" :dates="dates" @apply="changeAuthorFilters" />
                <Transition name="ps-switch">
                  <button v-if="districts.length || dates.length" class="ps-author-filters-clear" type="button" @click="changeAuthorFilters([], [])">清除</button>
                </Transition>
                <span v-if="!searchError" class="ps-author-filters-count" role="status">{{ loading ? '筛选中…' : `${works.length} 张` }}</span>
                <RouterLink class="slot-link" to="/discover/slots">发布档期 <ArrowRight :size="14" /></RouterLink>
              </div>
            </div>
          </Teleport>
        </div>
        <div v-if="!loading && !searchError && (city || localResult?.degraded || budgetActive || works.length)" class="ps-results-status">
          <p v-if="showElsewhere" role="status"><strong>异地作品</strong> · 按摄影师常驻地浏览作品目录</p>
          <p v-else-if="localResult?.degraded" role="status">
            {{ localResult.note }}{{ works.length ? '，当前展示按关键词排序的本地作品' : '，本地关键词兜底暂无结果' }}
          </p>
          <p v-else-if="budgetActive" role="status">{{ works.length }} 张作品符合预算。样片比对单独按图片相似度检索。</p>
          <p v-else-if="aiUsed && works.length && !browsePublished" role="status">AI 检索命中 {{ works.length }} 张作品</p>
          <p v-if="city && budgetActive">清空预算后可查看异地作品。</p>
          <button v-else-if="city" class="discover-edit ps-link" type="button" @click="toggleElsewhere">
            {{ showElsewhere ? '返回本城结果' : '查看异地作品' }}
          </button>
        </div>

        <div v-if="loading" class="ps-loading" aria-busy="true" aria-label="正在加载作品">
          <div class="discover-v2-grid ps-grid">
            <div v-for="i in 6" :key="i" class="ps-skel" :class="aspectClass(i - 1)" />
          </div>
          <span class="ps-loading-label">LOADING 03 / 06</span>
        </div>

        <div v-else-if="works.length" ref="gridRef" class="discover-v2-grid ps-grid">
          <div
            v-for="(work, index) in works"
            :key="work.id"
            class="discover-v2-card ps-frame"
            :class="aspectClass(index)"
            :style="frameStyle(index, works.length)"
            @mouseenter="hoverIndex = index"
            @mouseleave="hoverIndex = -1"
          >
            <span class="ps-frame-inner">
              <button class="ps-frame-author" type="button" :data-work-id="work.id"
                :aria-label="`查看 ${work.photographerName} 的主页 · ${work.title}`"
                @click="openAuthor(work, $event)" />
              <span class="ps-frame-media">
                <img
                  v-if="!imageFailed(work.id)"
                  :key="`${work.id}-${imageRetries[work.id] ?? 0}`"
                  :src="resolveWorkImage(work.imageUrl)"
                  :alt="work.title"
                  :loading="index < EAGER_COUNT ? 'eager' : 'lazy'"
                  :fetchpriority="index < EAGER_COUNT ? 'high' : undefined"
                  decoding="async"
                  @error="onImageError(work.id)"
                />
                <span v-else class="ps-frame-fallback" role="status">
                  <small>图片没加载出来</small>
                  <button type="button" @click.stop="retryImage(work.id)">重新加载</button>
                </span>
                <span class="ps-frame-num"><b aria-hidden="true">—</b> {{ pad(index + 1) }} / {{ pad(works.length) }}</span>
                <span class="ps-frame-status" :class="work.canBook ? 'is-open' : 'is-tight'"><i aria-hidden="true" />{{ work.canBook ? '可约' : '作品展示' }}</span>
                <span class="ps-crop ps-crop-tl" aria-hidden="true" />
                <span class="ps-crop ps-crop-tr" aria-hidden="true" />
                <span class="ps-crop ps-crop-bl" aria-hidden="true" />
                <span class="ps-crop ps-crop-br" aria-hidden="true" />
                <router-link class="ps-frame-open" :to="{ name: 'work', params: { id: work.id }, query: { returnTo: route.fullPath, quote: work.quote?.quoteId } }" @click="rememberPosition(work.id)">看作品</router-link>
              </span>
              <span class="ps-frame-body">
                <small>{{ [work.city && `拍摄地 ${work.city}`, work.styles.join(' · ')].filter(Boolean).join(' / ') }}</small>
                <h3>{{ work.title }}</h3>
                <p>{{ [work.photographerName, work.shootDate].filter(Boolean).join(' · ') }}</p>
                <p v-if="work.story">{{ work.story }}</p>
                <p v-if="work.canBook || work.quote">{{ quoteLabel(work) }}</p>
                <span v-if="aiUsed && work.matchReason" class="ps-frame-reason">{{ work.matchReason }}</span>
              </span>
            </span>
          </div>
        </div>

        <div v-else class="discover-v2-empty ps-empty">
          <div class="ps-empty-media" aria-hidden="true">
            <img v-if="chairImage" :src="chairImage" alt="雨后石板路上的一张空木椅" loading="lazy" />
            <span v-else class="ps-blank" />
          </div>
          <div class="ps-empty-copy">
            <span class="ps-empty-kicker">NO FRAME FOUND</span>
            <h3 v-if="searchError" role="alert">{{ searchError.message }}</h3>
            <h3 v-else role="status">{{ emptyHeading }}</h3>
            <p v-if="!searchError">{{ budgetActive ? '面议、未知报价和其他计价单位未纳入。' : '可以调整筛选条件，或者去接拍发布需求。' }}</p>
            <div class="ps-empty-actions">
              <button v-if="searchError?.status === 401" class="discover-v2-primary" @click="signInForBudget">用拍社账号登录</button>
              <button v-else-if="searchError && searchError.status !== 422" class="discover-v2-primary" @click="load()">重试</button>
              <button v-else-if="!searchError && !budgetActive" class="discover-v2-primary" @click="router.push('/publish')">去发布需求 <ArrowRight :size="15" /></button>
              <button v-if="budgetActive" class="discover-edit ps-link" type="button" @click="clearBudget">清空预算后浏览</button>
              <button class="discover-edit ps-link" @click="filterOpen = true">调整筛选条件</button>
            </div>
          </div>
        </div>
      </main>
    </div>


    <BookingFilterModal
      :open="filterOpen && (hasRole || isCertifiedPhotographer)"
      :initial="filterInitial"
      :budget-status="canEditBudget ? 'available' : budgetStatus"
      :budget-initial="budgetActive ? budgetInitial : undefined"
      :budget-preference="budgetState.preference"
      @close="filterOpen = false"
      @submit="applyFilter"
      @sign-in="signInForBudget"
    />
  </div>
</template>

<style scoped>
.discover-v2.ps-discover {
  --ps-discover-gutter: clamp(16px, 3vw, 64px);
  --ps-sidebar-width: clamp(250px, 21vw, 316px);
  --ps-sidebar-gap: clamp(20px, 2.3vw, 40px);
  --ps-sticky-top: 82px;
  --ps-panel-top: calc(var(--ps-sticky-top) + 53px);
  --ps-panel-bottom: 24px;
  --ps-panel-motion: 360ms cubic-bezier(.22, 1, .36, 1);
  --ps-panel-coral: #ffb499;
  --ps-panel-ice: #a6d9ef;
  overflow: clip;
  padding: var(--ps-panel-top) var(--ps-discover-gutter) 104px;
}

.ps-discover .discover-v2-layout {
  display: block;
}

.ps-discover .discover-v2-layout.is-sidebar-open {
  padding-inline-start: calc(var(--ps-sidebar-width) + var(--ps-sidebar-gap));
}

.ps-discover .discover-v2-main {
  min-width: 0;
  padding-top: 0;
}

.discover-v2-main :is(.ps-tools, .ps-results-status, .ps-skel, .ps-loading-label, .ps-frame, .ps-empty) {
  transform-origin: top left;
}

.ps-sidebar-toggle {
  position: fixed;
  z-index: 6;
  inset: var(--ps-sticky-top) auto auto var(--ps-discover-gutter);
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 42px;
  padding: 0 13px;
  color: #f4eee9;
  border: 1px solid rgba(255, 180, 153, .47);
  border-radius: 999px;
  background: linear-gradient(115deg, #302329, #17242f);
  box-shadow: 0 6px 24px rgba(4, 8, 12, .29);
  font-size: 12px;
  transition: border-color 180ms ease, box-shadow 180ms ease, transform 180ms ease;
}

.ps-sidebar-toggle:hover {
  border-color: var(--ps-panel-coral);
  box-shadow: 0 6px 24px rgba(4, 8, 12, .4);
  transform: translateY(-1px);
}

.ps-toggle-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.ps-toggle-label svg { color: var(--ps-panel-coral); }



.ps-discover .ps-call-sheet {
  position: fixed;
  z-index: 5;
  inset: var(--ps-panel-top) auto auto var(--ps-discover-gutter);
  display: flex;
  flex-direction: column;
  width: var(--ps-sidebar-width);
  max-height: calc(100dvh - var(--ps-panel-top) - var(--ps-panel-bottom));
  padding: 16px 16px 12px;
  border: 1px solid transparent;
  border-radius: 18px;
  background:
    radial-gradient(ellipse at 0 0, rgba(212, 113, 91, .25), transparent 62%) padding-box,
    radial-gradient(ellipse at 100% 78%, rgba(107, 176, 214, .23), transparent 68%) padding-box,
    linear-gradient(150deg, #171c25 6%, #101b25 72%, #171e2c) padding-box,
    linear-gradient(152deg, #f9ac91, #936b73 29%, #4c6984 60%, #91cde9) border-box;
  box-shadow: 0 22px 60px -22px rgba(3, 7, 12, .85);
  opacity: 0;
  visibility: hidden;
  transform: translateX(calc(-100% - var(--ps-discover-gutter) - 12px));
  transition: transform var(--ps-panel-motion), opacity 220ms ease, visibility 0s 360ms;
}

.is-sidebar-open .ps-call-sheet {
  opacity: 1;
  visibility: visible;
  transform: translateX(0);
  transition-delay: 0s;
}

.ps-call-sheet .ps-sheet-head {
  flex: none;
  padding: 2px 3px 12px;
  color: var(--ps-panel-coral);
}

.ps-call-sheet .ps-sheet-head b { color: var(--ps-panel-ice); }

.ps-sheet-body {
  min-height: 0;
  margin-inline: -5px;
  padding: 0 5px 6px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(166, 217, 239, .45) transparent;
}

.ps-discover .ps-call-sheet h1 {
  gap: 4px;
  margin: 16px 0;
  font-size: clamp(30px, 2.8vw, 40px);
  overflow-wrap: anywhere;
}

.ps-discover .ps-call-sheet h1 em { color: var(--ps-panel-ice); }

.ps-discover .ps-call-sheet dl > div {
  grid-template-columns: 24px minmax(0, 1fr);
  padding-block: 9px;
}

.ps-discover .ps-call-sheet dt { color: #b5c0cb; }
.ps-discover .ps-call-sheet dl > div::before { color: #a9b9c7; }
.ps-discover .ps-call-sheet .ps-filter-open { margin-top: 13px; }

.ps-frame-inner { position: relative; }
/* 图片失败占位：压在作者热区（z-index 3）之上，重试按钮可点；保留原比例不撑高卡片 */
.ps-frame-fallback {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  padding: 12px;
  text-align: center;
  background: repeating-linear-gradient(135deg, #141b22 0 10px, #10161c 10px 20px);
  color: #b9c4cd;
}
.ps-frame-fallback small { font-size: 11.5px; letter-spacing: .04em; }
.ps-frame-fallback button {
  min-height: 30px;
  padding: 0 12px;
  border: 1px solid rgba(238, 242, 245, .34);
  border-radius: 999px;
  background: rgba(6, 9, 12, .66);
  color: #eef2f5;
  font-size: 11.5px;
  cursor: pointer;
}
.ps-frame-fallback button:hover { border-color: var(--ps-accent, #e9896b); }
.ps-frame-author {
  position: absolute;
  inset: 0;
  z-index: 3;
  width: 100%;
  border: 0;
  padding: 0;
  border-radius: inherit;
  background: transparent;
  cursor: pointer;
}
.ps-frame-author:focus-visible { outline: 2px solid #f3aa8e; outline-offset: -3px; }
.ps-frame .ps-frame-open { z-index: 5; }
.ps-sidebar-scrim { display: none; }

.ps-tool-stage::after {
  display: block;
  height: clamp(28px, 5vh, 46px);
  content: '';
}

.ps-tool-stage.is-docked::before {
  display: block;
  height: var(--ps-source-height);
  content: '';
}

.ps-tools {
  position: sticky;
  top: var(--ps-sticky-top);
  z-index: 2;
  display: flow-root;
}

.ps-tools.is-docked {
  position: relative;
  top: auto;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--ps-line-2);
}

/* 只给工具栏做共享元素过渡，作品和页面背景可以继续滚动。 */
:global(html.ps-tools-transfer) { view-transition-name: none; }
:global(.ps-tools-transfer .ps-tools) { view-transition-name: discover-tools; }
:global(html.ps-tools-transfer::view-transition) {
  clip-path: inset(72px 0 0);
  pointer-events: none;
}
:global(html.ps-tools-transfer::view-transition-group(discover-tools)) {
  animation-duration: 360ms;
  animation-timing-function: cubic-bezier(.22, 1, .36, 1);
}

.ps-results-status {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 0 0 16px;
  color: #c6d0d8;
  font-size: 13px;
}
.ps-results-status p { margin: 0; }
.ps-results-status strong { color: #eef2f5; }
.ps-results-status button { margin-inline-start: auto; }

.ps-author-filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.ps-taste-entry { display: flex; align-items: center; gap: 10px; margin: 2px 0 10px; }
.ps-taste-note { color: #bbcad5; font-size: 11px; }
.ps-author-filters-label {
  color: var(--ps-panel-coral);
  font-size: 11px;
  letter-spacing: .1em;
}
.slot-link { display: inline-flex; align-items: center; gap: 6px; min-height: 38px; padding: 0 14px; border-radius: 99px; border: 1px solid currentColor; color: var(--ps-panel-coral); background: #101a22; font-size: 12px; }
.slot-link:hover { color: #ffcfb8; }
.ps-author-filters-clear {
  min-height: 38px;
  padding: 0 14px;
  border: 1px solid rgba(238, 242, 245, .18);
  border-radius: 999px;
  background: transparent;
  color: #c6d0d8;
  font-size: 12px;
  transition: color 180ms ease, border-color 180ms ease;
}
.ps-author-filters-clear:hover { border-color: rgba(238, 242, 245, .38); color: #eef2f5; }
.ps-author-filters-count {
  margin-left: auto;
  color: #bbcad5;
  font-size: 11px;
  letter-spacing: .06em;
}
.ps-tools.is-docked .ps-author-filters { gap: 8px; }
.ps-tools.is-docked .ps-author-filters-label { flex-basis: 100%; }

.ps-sidebar-toggle:focus-visible,
.ps-author-filters :is(select, button):focus-visible {
  outline: 2px solid var(--ps-panel-ice);
  outline-offset: 3px;
}

.ps-discover .discover-v2-grid { padding-top: 0; }

.ps-switch-enter-active,
.ps-switch-leave-active {
  transition: opacity 140ms ease, transform 160ms ease;
}
.ps-switch-enter-from,
.ps-switch-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

@media (min-width: 1181px) {
  .ps-discover .discover-v2-card.ps-frame:last-child {
    grid-column: var(--ps-frame-span, span 4);
  }
  .ps-discover .discover-v2-card.ps-frame.is-landscape:last-child {
    grid-column: var(--ps-frame-span, span 6);
  }
}

@media (max-width: 960px) {
  .ps-discover .discover-v2-layout.is-sidebar-open { padding-inline-start: 0; }
  .ps-sidebar-scrim {
    position: fixed;
    z-index: 4;
    inset: var(--ps-panel-top) 0 var(--ps-panel-bottom);
    display: block;
    background: rgba(5, 9, 13, .58);
    opacity: 0;
    visibility: hidden;
    transition: opacity 220ms ease, visibility 0s 220ms;
  }
  .is-sidebar-open .ps-sidebar-scrim {
    opacity: 1;
    visibility: visible;
    transition-delay: 0s;
  }
  .ps-discover .ps-call-sheet { width: min(316px, 100vw - 2 * var(--ps-discover-gutter)); }
}

@media (max-width: 720px) {
  .discover-v2.ps-discover { --ps-panel-bottom: 70px; }
  .ps-discover .ps-call-sheet h1 {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    column-gap: .32em;
  }
  .ps-author-filters-label { flex-basis: 100%; }
}

@media (prefers-reduced-motion: reduce) {
  .ps-discover .ps-call-sheet,
  .ps-sidebar-scrim,
  .ps-sidebar-toggle,
  .ps-author-filters :is(select, button),
  .ps-switch-enter-active,
  .ps-switch-leave-active {
    transition: none;
  }
}
</style>
