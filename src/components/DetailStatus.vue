<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { DetailState } from '../utils/useDetail'
import { isAuthed } from '../utils/session'

const props = defineProps<{
  state: DetailState<unknown>
  label: string
  returnToWorks?: boolean
}>()
defineEmits<{ retry: []; back: [] }>()

const route = useRoute()
const available = ref(true)
watch(() => props.state, (state, _, onCleanup) => {
  const delay = state.status === 'failed' ? (state.retryAfter ?? 0) - Date.now() : 0
  available.value = delay <= 0
  if (delay > 0) {
    const timer = window.setTimeout(() => { available.value = true }, Math.min(delay, 2_147_483_647))
    onCleanup(() => window.clearTimeout(timer))
  }
}, { immediate: true })

const message = computed(() => {
  switch (props.state.status) {
    case 'loading': return `正在打开${props.label}…`
    case 'missing': return `未找到这${props.label === '作品' ? '件作品' : '位摄影师'}。`
    case 'login': return '请登录拍社账号后查看。'
    case 'forbidden': return '当前账号无权访问。'
    case 'failed': return available.value ? '暂时无法打开，请重试。' : '请求较多，请稍后重试。'
    default: return ''
  }
})
</script>

<template>
  <section class="loading-page detail-status" :aria-busy="state.status === 'loading'">
    <p role="status">{{ message }}</p>
    <small v-if="state.status === 'failed' && state.requestId">请求编号 {{ state.requestId }}</small>
    <button v-if="state.status === 'failed'" type="button" class="button button-primary" :disabled="!available" @click="$emit('retry')">重试</button>
    <router-link v-if="state.status === 'login'" class="button button-primary" :to="{ name: 'login', query: { redirect: route.fullPath, orderSession: '1' } }">登录</router-link>
    <button v-if="returnToWorks" type="button" class="button button-ghost" @click="$emit('back')">返回作品墙</button>
    <router-link v-else-if="state.status === 'missing' || state.status === 'forbidden'" class="button button-ghost" :to="isAuthed ? '/discover' : '/'">
      {{ isAuthed ? '返回作品墙' : '返回首页' }}
    </router-link>
  </section>
</template>

<style scoped>
.detail-status { display: grid; justify-items: center; align-content: center; gap: 14px; }
.detail-status p { margin: 0; }
.detail-status small { opacity: .75; }
</style>
