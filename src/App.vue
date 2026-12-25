<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowLeft, Bell, ChevronDown, Compass, LogOut, Plus, Search, UserRound } from 'lucide-vue-next'
import PageAtmosphere from './components/PageAtmosphere.vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import IdentityModal from './components/IdentityModal.vue'
import CursorCamera from './components/CursorCamera.vue'
import WallpaperLayer from './components/WallpaperLayer.vue'
import WallpaperPicker from './components/WallpaperPicker.vue'
import AuthorReveal from './components/AuthorReveal.vue'
import InboxPanel from './features/visitor-experience/InboxPanel.vue'
import { useInbox } from './features/messages/useInbox'
import { authorReveal } from './utils/authorReveal'
import { hasDiscoverHistory, returnToDiscover } from './utils/discoverReturn'
import { brand } from './utils/brand'
import { personalize } from './utils/personalize'
import { allCities, useBrowseCity } from './utils/browseCity'
import { CITIES } from './utils/profile'
import { logoutOrderSession } from './services/api'
import { hasRole, isAuthed, isCertifiedPhotographer, roleLabel, session, signOut } from './utils/session'
import { unreadAriaLabel, unreadBadge } from './features/visitor-experience/visitorRules'

const route = useRoute()
const router = useRouter()
const backToWorks = computed(() => route.name === 'photographer'
  && (hasDiscoverHistory() || typeof route.query.returnTo === 'string'))
watch(() => route.fullPath, () => {
  const reveal = authorReveal.value
  if (reveal && (route.name !== 'photographer' || route.params.id !== reveal.work.photographerId
    || route.query.work !== reveal.work.id)) authorReveal.value = null
})
const showProfile = ref(false)
const showCities = ref(false)
const cityTrigger = ref<HTMLButtonElement>()
const { city, selectCity, rememberCity, discover, market } = useBrowseCity()
watch(() => route.fullPath, () => {
  if ((route.name === 'discover' && route.query.location) || (route.name === 'market' && route.query.city)) {
    rememberCity(city.value)
  }
}, { immediate: true })
const loggingOut = ref(false)
const logoutError = ref('')
// 顶栏铃铛：复用 A2 的共享未读计数（不新建轮询），点开是私信面板
const showInbox = ref(false)
const { unreadCount, refresh: refreshUnread } = useInbox()
const unreadLabel = computed(() => unreadBadge(unreadCount.value))
const bellLabel = computed(() => unreadAriaLabel(unreadCount.value))

function toggleInbox() {
  showProfile.value = false
  showCities.value = false
  showInbox.value = !showInbox.value
  if (showInbox.value) void refreshUnread()
}

const navItems = computed(() => [
  { label: '约拍', to: discover.value },
  { label: '接拍', to: market.value }
])

const activeLabel = computed(() => {
  if (route.path.startsWith('/market') || route.name === 'publish') return '接拍'
  if (route.path.startsWith('/discover') || route.path.startsWith('/works') || route.path.startsWith('/photographers')) return '约拍'
  return ''
})

// 文档型页面（工作台 / 订单 / 发布 / 作品详情 / 摄影师主页 / 个人信息）走深色主题。
const orderPageNames = new Set(['orders', 'order-detail', 'orders-demo', 'order-demo'])
const docPageNames = new Set(['match', 'studio', 'studio-office', 'booking-slots', 'publish', 'work', 'photographer', 'profile', 'taste'])
const isOrderPage = computed(() => orderPageNames.has(String(route.name ?? '')))
const isDocPage = computed(() => isOrderPage.value || docPageNames.has(String(route.name ?? '')))

// 只有在登录之后、且不是首页/登录页时，才出现常规导航。
const showChrome = computed(() => isAuthed.value && route.meta.chrome !== false)
const showIdentity = computed(() => route.name === 'discover' && isAuthed.value
  && !hasRole.value && !isCertifiedPhotographer.value)
const initial = computed(() => (session.name || '拍').slice(0, 1).toUpperCase())

// 2026-11-16 用户：壁纸「全局一张」，只铺在个人信息 / 摄影工作台 / 我的约拍
const wallpaperPageNames = new Set(['profile', 'studio', 'studio-office', 'orders', 'order-detail'])
const isWallpaperPage = computed(() => wallpaperPageNames.has(String(route.name ?? '')))

// 相机光标只在「看照片」的语境里启用：首页 + 作品详情
const camCursorPage = computed(() => route.name === 'home' || route.name === 'work')

function closePopover() {
  showProfile.value = false
  showCities.value = false
}

function switchCity(item: string) {
  selectCity(item)
  closePopover()
  cityTrigger.value?.focus()
}

function onCityBlur(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) showCities.value = false
}

watch(() => route.fullPath, closePopover)
// 换页时收起私信面板，避免上一个页面的对话停在屏幕上
watch(() => route.fullPath, () => { showInbox.value = false })

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (showCities.value) cityTrigger.value?.focus()
    closePopover()
  }
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  if (!target?.closest('.city-menu')) showCities.value = false
  if (!target?.closest('.topbar-actions')) closePopover()
}

async function logout() {
  if (loggingOut.value) return
  logoutError.value = ''
  if (session.orderAccountId) {
    loggingOut.value = true
    try {
      await logoutOrderSession()
    } catch {
      logoutError.value = '暂时无法退出订单账号，请重试。'
      return
    } finally {
      loggingOut.value = false
    }
  }
  signOut()
  showProfile.value = false
  router.push('/')
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('click', onDocumentClick)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('click', onDocumentClick)
})
</script>

<template>
  <div class="app-shell cinema-shell" :class="{ 'doc-shell': isDocPage, 'darkroom': isDocPage && route.name !== 'photographer', 'orders-shell': isOrderPage }">
    <div id="page-wallpaper"><WallpaperLayer v-if="isWallpaperPage" :wallpaper="personalize.wallpaper" /></div>
    <header v-if="showChrome" class="topbar">
      <RouterLink class="brand" to="/" aria-label="回到拍社首页">
        <span class="brand-mark">拍</span>
        <span class="brand-copy"><strong>{{ brand.cn }}</strong><small>{{ brand.en }}</small></span>
      </RouterLink>
      <!-- 2026-11-16 用户：返回首页要贴在「拍社」右边，且每一页都能回 -->
      <button v-if="backToWorks" class="home-back" type="button" @click="returnToDiscover(router, route.query.returnTo)"><ArrowLeft :size="14" aria-hidden="true" />返回作品墙</button>
      <RouterLink v-else-if="route.name !== 'home'" class="home-back" to="/"><ArrowLeft :size="14" aria-hidden="true" />返回首页</RouterLink>

      <nav class="main-nav" aria-label="主导航">
        <span class="nav-chapter">/ FIELD JOURNAL</span>
        <RouterLink v-for="(item, index) in navItems" :key="item.label" :to="item.to" :class="{ active: activeLabel === item.label }"><small>0{{ index + 1 }}</small>{{ item.label }}</RouterLink>
      </nav>

      <div class="topbar-actions">
        <div class="city-menu" @focusout="onCityBlur">
          <button ref="cityTrigger" type="button" class="location-chip" :aria-expanded="showCities" :aria-label="`切换城市，当前${city}`"
            @click="showProfile = false; showCities = !showCities">
            <Compass :size="15" />{{ city }}<ChevronDown :size="14" />
          </button>
          <Transition name="pop-fade">
            <div v-if="showCities" class="city-options" role="group" aria-label="切换城市">
              <strong>选择城市</strong>
              <button v-for="item in [allCities, ...CITIES]" :key="item" type="button"
                :aria-pressed="city === item" @click="switchCity(item)">{{ item }}</button>
            </div>
          </Transition>
        </div>
        <button class="icon-button notification" :class="{ 'has-unread': unreadCount > 0 }" :aria-label="bellLabel" :aria-expanded="showInbox" aria-haspopup="dialog" @click="toggleInbox">
          <Bell :size="18" />
          <i v-if="unreadCount > 0" class="bell-badge" aria-hidden="true">{{ unreadLabel }}</i>
        </button>
        <button class="avatar-button" aria-label="打开个人菜单" :aria-expanded="showProfile" aria-haspopup="menu" @click="showProfile = !showProfile">
          <img v-if="personalize.avatar" class="avatar-photo" :src="personalize.avatar" alt="" />
          <span v-else class="avatar-initial" aria-hidden="true">{{ initial }}</span>
          <ChevronDown :size="14" />
        </button>
        <Transition name="pop-fade">
          <div v-if="showProfile" class="profile-popover" role="menu">
            <p class="eyebrow">当前身份</p>
            <strong>{{ session.name }}<span v-if="roleLabel"> · {{ roleLabel }}</span></strong>
            <RouterLink class="profile-menu-item" to="/profile" role="menuitem" @click="closePopover"><UserRound :size="14" />个人信息</RouterLink>
            <RouterLink to="/orders" role="menuitem">我的约拍</RouterLink>
            <RouterLink to="/studio/office" role="menuitem" @click="closePopover">摄影师工作台</RouterLink>
            <button type="button" class="profile-logout" role="menuitem" :disabled="loggingOut" @click="logout"><LogOut :size="14" /> {{ loggingOut ? '正在退出…' : '退出登录' }}</button>
            <p v-if="logoutError" role="alert">{{ logoutError }}</p>
          </div>
        </Transition>
      </div>
    </header>

    <PageAtmosphere v-if="isDocPage && route.name !== 'photographer'" variant="darkroom" />
    <main class="page-wrap">
      <RouterView v-slot="{ Component, route: viewRoute }">
        <Transition
          :name="viewRoute.name === 'home' || viewRoute.name === 'login' ? 'page-morph' : 'page-fade'"
          :css="!['work', 'photographer', 'studio-office'].includes(String(viewRoute.name))"
          :mode="viewRoute.name === 'work' || viewRoute.name === 'photographer' ? undefined : 'out-in'"
        >
          <!-- 筛选或更换参考图时保留当前表单、列表和搜索词。 -->
          <component :is="Component" :key="['photographer', 'discover', 'market', 'studio-office', 'profile'].includes(String(viewRoute.name)) ? viewRoute.path : viewRoute.fullPath" />
        </Transition>
      </RouterView>
      <AuthorReveal />
    </main>

    <nav v-if="showChrome" class="mobile-nav" aria-label="移动端导航">
      <RouterLink :to="discover"><Search :size="18" /><span>约拍</span></RouterLink>
      <RouterLink :to="market"><Compass :size="18" /><span>接拍</span></RouterLink>
      <RouterLink class="mobile-publish" to="/publish" aria-label="发布拍摄需求"><Plus :size="20" /></RouterLink>
      <RouterLink to="/orders"><UserRound :size="18" /><span>我的</span></RouterLink>
      <button type="button" class="mobile-inbox" :aria-label="bellLabel" @click="toggleInbox">
        <Bell :size="18" />
        <span>消息</span>
        <i v-if="unreadCount > 0" class="bell-badge" aria-hidden="true">{{ unreadLabel }}</i>
      </button>
    </nav>

    <IdentityModal :open="showIdentity" />
    <InboxPanel :open="showInbox" @close="showInbox = false" />
    <WallpaperPicker />
    <CursorCamera v-if="camCursorPage" />
  </div>
</template>

<style scoped>
.city-menu { position: relative; }
.location-chip { background: transparent; white-space: nowrap; }
.location-chip:hover, .location-chip[aria-expanded=true] { border-color: #e99b78; }
.location-chip[aria-expanded=true] svg:last-child { transform: rotate(180deg); }
.city-options {
  position: absolute; top: calc(100% + 12px); right: 0; z-index: 20;
  width: 292px; max-height: 70vh; overflow: auto; padding: 16px;
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
  border: 1px solid #ffffff26; border-radius: 15px; background: #121b22;
  color: #edf1f4; box-shadow: 0 16px 45px #0007;
}
.city-options strong { grid-column: span 2; align-self: center; padding-left: 6px; }
.city-options.pop-fade-leave-active { pointer-events: none; }
.city-options button { background: transparent; color: inherit; border-radius: 8px; min-height: 36px; font-size: 13px; }
.city-options button:hover { background: #ffffff12; }
.city-options button[aria-pressed=true] { background: #efa182; color: #181e24; }
@media (max-width: 720px) {
  .city-menu .location-chip { display: flex; padding: 7px 8px; max-width: 104px; }
  .city-menu .location-chip svg:first-child { display: none; }
  .city-options { right: -36px; width: min(292px, 100vw - 36px); }
}
@media (max-width: 440px) {
  .topbar .brand-copy { display: none; }
}
/* 721–950px 顶栏压缩：文档型页面顶栏在常规流里，768px 时品牌+返回+导航+动作区会溢出（原本只对订单页生效） */
@media (min-width: 721px) and (max-width: 950px) {
  .doc-shell .topbar { gap: 14px; padding-inline: 24px; }
  .doc-shell .nav-chapter { display: none; }
  .doc-shell .main-nav { gap: 14px; }
}
.profile-menu-item { display: flex; align-items: center; gap: 7px; }
/* 未读角标：替代原来的静态小圆点，有未读才显示数字 */
.notification .bell-badge,
.mobile-inbox .bell-badge {
  position: absolute;
  top: -2px;
  right: -4px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  background: var(--coral);
  color: #fffdf9;
  font-size: 9.5px;
  font-style: normal;
  font-weight: 600;
  line-height: 1;
  letter-spacing: 0;
}
.mobile-inbox {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  background: transparent;
  color: var(--ink-400);
  font-size: 9px;
  cursor: pointer;
}
/* 顶栏头像：上传过就显示照片，未上传仍用首字母块 */
.avatar-photo { width: 30px; height: 30px; border-radius: 50%; object-fit: cover; box-shadow: 0 0 0 1px rgba(242, 238, 231, .25), 0 6px 16px rgba(0, 0, 0, .35); }
</style>
