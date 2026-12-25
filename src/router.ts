import { createRouter, createWebHistory } from 'vue-router'
import { parseProfileTab } from './features/profile/tabs'
import { isAuthed } from './utils/session'

export const ordersDemoEnabled = import.meta.env.DEV || import.meta.env.VITE_ORDERS_DEMO === '1'

const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: (to, _from, saved) => {
    if (saved) return saved
    if (to.hash) return { el: to.hash, top: 0, behavior: 'smooth' }
    return { top: 0 }
  },
  routes: [
    { path: '/', name: 'home', component: () => import('./pages/HomePage.vue'), meta: { chrome: false } },
    { path: '/login', name: 'login', component: () => import('./pages/LoginPage.vue'), meta: { chrome: false } },
    { path: '/discover', name: 'discover', component: () => import('./pages/DiscoverPage.vue'), meta: { requiresAuth: true } },
    { path: '/discover/slots', name: 'booking-slots', redirect: { name: 'studio-office', query: { view: 'schedule' } } },
    // AI 撮合台（2026-11-15）：一句话需求 → 真调工具检索作品 + 查档期
    { path: '/match', name: 'match', component: () => import('./pages/MatchPage.vue'), meta: { requiresAuth: true } },
    // 审美画像 · 多图找摄影师（2026-12-17，任务 11）
    { path: '/taste', name: 'taste', component: () => import('./pages/TastePage.vue'), meta: { requiresAuth: true } },
    { path: '/market', name: 'market', component: () => import('./pages/MarketPage.vue'), meta: { requiresAuth: true } },
    // 作品详情公开：未登录可以看作品介绍，摄影师个人信息在页面里按登录态隐藏（2026-11-14 用户确认）
    { path: '/works/:id', name: 'work', component: () => import('./pages/WorkDetailPage.vue') },
    { path: '/photographers/:id', name: 'photographer', component: () => import('./pages/PhotographerPage.vue'), meta: { requiresAuth: true } },
    { path: '/orders', name: 'orders', component: () => import('./pages/OrdersPage.vue') },
    { path: '/orders/:id', name: 'order-detail', component: () => import('./pages/OrdersPage.vue') },
    { path: '/demo/orders', name: 'orders-demo', component: () => import('./pages/OrdersPage.vue') },
    { path: '/demo/orders/:id', name: 'order-demo', component: () => import('./pages/OrdersPage.vue') },
    { path: '/profile', name: 'profile', component: () => import('./pages/ProfilePage.vue'), meta: { requiresAuth: true } },
    { path: '/studio/office', name: 'studio-office', component: () => import('./pages/StudioOffice.vue'), meta: { requiresAuth: true, chrome:false } },
    { path: '/studio', name: 'studio', redirect: to => ({
      name: 'studio-office', query: to.query.retouch ? { order: to.query.retouch } : to.query
    }) },
    { path: '/publish', name: 'publish', component: () => import('./pages/PublishPage.vue'), meta: { requiresAuth: true } },
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

router.beforeEach((to) => {
  if (!ordersDemoEnabled && (to.name === 'orders-demo' || to.name === 'order-demo')) return { name: 'orders' }
  if (to.name === 'profile' && parseProfileTab(to.query.tab) === 'photographer') {
    return { name: 'studio-office', query: { view: 'profile' }, replace: true }
  }
  if (to.name === 'profile' && to.query.tab) {
    const { tab, ...query } = to.query
    return { name: 'profile', query, hash: parseProfileTab(tab) === 'portfolio' ? '#portfolio' : '', replace: true }
  }
  if (to.meta.requiresAuth && !isAuthed.value) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }
  if (to.name === 'login' && isAuthed.value && !to.query.redirect) {
    return { name: 'discover' }
  }
  return true
})

export default router
