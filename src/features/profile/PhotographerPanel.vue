<script setup lang="ts">
import { ArrowRight, Camera, Plus, ShieldCheck, X } from 'lucide-vue-next'
import { ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import StudioCertification from '../../components/StudioCertification.vue'
import { isCertifiedPhotographer, session } from '../../utils/session'
import type { PhotographerStudioStore } from './usePhotographerStudio'

const props = defineProps<{ store: PhotographerStudioStore }>()


const cityDraft = ref('')
const deviceDraft = ref('')

// 盯 photographer 对象本身而不是 city 字符串：保存成功或 5xx 对账回读都会换新对象，
// 这时草稿要回到服务端真相；422 拒绝不改 store，用户输入保留。
watch(
  () => props.store.studio.value?.photographer,
  (photographer) => { cityDraft.value = photographer?.city ?? '' },
  { immediate: true }
)

function submitCity() {
  const value = cityDraft.value.trim()
  if (!value) return
  void props.store.saveCity(value)
}

function submitDevice() {
  const value = deviceDraft.value.trim()
  if (!value) return
  void props.store.addDevice(value).then((ok) => {
    if (ok) deviceDraft.value = ''
  })
}
</script>

<template>
  <section class="pp-panel" aria-labelledby="profile-photographer-heading">
    <div class="pp-head">

      <h2 id="profile-photographer-heading">摄影师资料</h2>
      <small>{{ isCertifiedPhotographer ? '已认证' : '待认证' }}</small>
    </div>

    <template v-if="!session.orderAccountId">
      <div class="pp-card">
        <div class="pp-card-head"><ShieldCheck :size="18" aria-hidden="true" /><strong>还没有拍社账号</strong></div>
        <p>用拍社账号登录后可以提交摄影师认证；认证通过后在这里管理常驻城市和常用设备。</p>
        <RouterLink class="button button-primary" :to="{ name: 'login', query: { redirect: '/studio/office?view=profile', orderSession: '1' } }">登录拍社</RouterLink>
      </div>
    </template>

    <template v-else-if="!isCertifiedPhotographer">
      <div class="pp-card pp-card--cert">
        <p class="pp-note">当前账号还没有通过摄影师认证。提交 3 张作品，AI 初审通过并人工审核后，认证信息会显示在这里。</p>
        <StudioCertification :key="session.orderAccountId" />
      </div>
    </template>

    <template v-else>
      <p v-if="store.state.value === 'loading'" class="pp-state" role="status">正在读取摄影师资料…</p>
      <div v-else-if="store.state.value === 'failed'" class="pp-card pp-card--failed" role="alert">
        <p>{{ store.error.value || '暂时无法读取摄影师资料，请稍后重试。' }}</p>
        <button class="button button-ghost" type="button" @click="store.load()">重新读取</button>
      </div>

      <template v-else-if="store.state.value === 'ready' && store.studio.value?.photographer">
        <div class="pp-card">
          <div class="pp-card-head"><Camera :size="18" aria-hidden="true" /><strong>常驻城市</strong></div>
          <form class="pp-inline-form" @submit.prevent="submitCity">
            <label class="pp-field">

              <input v-model="cityDraft" maxlength="40" aria-label="常驻城市" placeholder="例如：西安" :disabled="store.saving.value" />
            </label>
            <button class="button button-primary pp-inline-btn" type="submit"
              :disabled="store.saving.value || !cityDraft.trim() || cityDraft.trim() === (store.studio.value.photographer.city || '')">
              {{ store.saving.value ? '保存中…' : '保存城市' }}
            </button>
          </form>
          <p class="pp-hint">用于约拍页和公开主页展示，保存后立即生效。</p>
        </div>

        <div class="pp-card">
          <div class="pp-card-head">
            <Camera :size="18" aria-hidden="true" /><strong>常用设备</strong>
            <small class="pp-count">{{ store.studio.value.photographer.devices.length }} / 12</small>
          </div>
          <ul v-if="store.studio.value.photographer.devices.length" class="pp-chips">
            <li v-for="device in store.studio.value.photographer.devices" :key="device">
              <span>{{ device }}</span>
              <button type="button" :disabled="store.saving.value" :aria-label="'移除 ' + device"
                @click="store.removeDevice(device)"><X :size="12" /></button>
            </li>
          </ul>
          <p v-else class="pp-hint">还没有添加设备，客户看不到你的常用机型。</p>
          <form class="pp-inline-form" @submit.prevent="submitDevice">
            <label class="pp-field">
              <span class="sr-only">添加机型</span>
              <input v-model="deviceDraft" maxlength="60" aria-label="添加机型" placeholder="添加机型，例如：索尼 A7M5"
                :disabled="store.saving.value || store.studio.value.photographer.devices.length >= 12" />
            </label>
            <button class="button button-ghost pp-inline-btn" type="submit" aria-label="添加设备"
              :disabled="store.saving.value || !deviceDraft.trim() || store.studio.value.photographer.devices.length >= 12">
              <Plus :size="14" />添加
            </button>
          </form>
          <p class="pp-hint">最多 12 台，增删都会立即保存。</p>
        </div>

        <p v-if="store.actionError.value" class="pp-alert" role="alert">{{ store.actionError.value }}</p>
        <p v-if="store.notice.value" class="pp-notice" role="status">{{ store.notice.value }}</p>

        <div class="pp-card pp-card--links">
          <RouterLink class="button button-ghost pp-link"
            :to="{ name: 'photographer', params: { id: store.studio.value.photographer.id } }">
            查看公开主页 <ArrowRight :size="14" />
          </RouterLink>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.pp-panel { display: grid; gap: 18px; min-width: 0; }
.pp-head { display: flex; align-items: baseline; gap: 8px; }
.pp-head span { font: 9.5px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .08em; color: #e9896b; }
.pp-head h2 { margin: 0; font-size: 14px; font-weight: 500; letter-spacing: .02em; color: #eef2f5; }
.pp-head small { margin-left: auto; color: rgba(238, 242, 245, .46); font-size: 9.5px; }

.pp-card {
  display: grid;
  gap: 12px;
  padding: 18px;
  border: 1px solid rgba(255, 255, 255, .15);
  border-radius: 18px;
  background:
    radial-gradient(120% 140% at 0% 0%, rgba(108, 188, 176, .12), transparent 60%),
    linear-gradient(160deg, rgba(255, 255, 255, .085), rgba(255, 255, 255, .028));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .14);
}
.pp-card-head { display: flex; align-items: center; gap: 8px; color: #eef2f5; }
.pp-card-head svg { color: #e9896b; flex: 0 0 auto; }
.pp-card-head strong { font-size: 12.5px; font-weight: 500; }
.pp-count { margin-left: auto; font: 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: rgba(238, 242, 245, .46); }
.pp-card p { margin: 0; color: rgba(238, 242, 245, .62); font-size: 11px; line-height: 1.7; }
.pp-card--cert { gap: 14px; }
.pp-card--failed { border-color: rgba(233, 139, 107, .45); }
.pp-card--failed p { color: #ffbc9f; }
.pp-card--links { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.pp-state { margin: 0; color: rgba(238, 242, 245, .56); font-size: 11.5px; }

.pp-note { color: rgba(238, 242, 245, .62); }

.pp-inline-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; }
.pp-field { display: grid; gap: 6px; flex: 1; min-width: 180px; }
.pp-field > span { color: rgba(238, 242, 245, .56); font-size: 10.5px; }
.pp-field input {
  width: 100%;
  min-height: 44px;
  padding: 0 13px;
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, .16);
  background:
    radial-gradient(120% 160% at 0% 0%, rgba(112, 146, 214, .13), transparent 62%),
    linear-gradient(180deg, rgba(255, 255, 255, .085), rgba(255, 255, 255, .03));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .13);
  color: #eef2f5;
  font-size: 12px;
  outline: none;
  transition: border-color .2s ease, box-shadow .2s ease, background .2s ease;
}
.pp-field input:focus { border-color: rgba(233, 139, 107, .72); box-shadow: 0 0 0 3px rgba(233, 139, 107, .14); }
.pp-field input::placeholder { color: rgba(238, 242, 245, .3); }
.pp-field input:disabled { opacity: .55; cursor: not-allowed; }
.pp-inline-btn { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 18px; border-radius: 999px; white-space: nowrap; }
.pp-inline-btn:disabled { opacity: .45; cursor: not-allowed; }

.pp-chips { display: flex; flex-wrap: wrap; gap: 7px; margin: 0; padding: 0; list-style: none; }
.pp-chips li {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 4px 6px 4px 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, .14);
  background: rgba(255, 255, 255, .07);
  color: #eef2f5;
  font-size: 11px;
}
.pp-chips button {
  display: grid; place-items: center;
  width: 22px; height: 22px;
  border: 0; border-radius: 50%;
  background: rgba(255, 255, 255, .1);
  color: rgba(238, 242, 245, .76);
  cursor: pointer;
  transition: background .18s ease, color .18s ease;
}
.pp-chips button:hover { background: rgba(233, 139, 107, .3); color: #ffd9c9; }
.pp-chips button:disabled { opacity: .4; cursor: not-allowed; }
.pp-chips button:focus-visible { outline: 2px solid rgba(233, 139, 107, .75); outline-offset: 2px; }

.pp-hint { color: rgba(238, 242, 245, .42) !important; font-size: 10px !important; }
.pp-alert { margin: 0; color: #ffbc9f; font-size: 11.5px; line-height: 1.6; }
.pp-notice { margin: 0; color: #8fc9a8; font-size: 11.5px; line-height: 1.6; }

.pp-link { display: inline-flex; align-items: center; gap: 6px; border-radius: 999px; border-color: rgba(255, 255, 255, .18); background: rgba(255, 255, 255, .05); }
.pp-link-text {
  display: inline-flex; align-items: center; gap: 5px;
  color: rgba(238, 242, 245, .5); font-size: 10.5px;
  text-decoration: underline; text-underline-offset: 3px;
  transition: color .2s ease;
}
.pp-link-text:hover { color: #e9896b; }
@media (max-width: 620px) {
  .pp-head { flex-wrap: wrap; }
  .pp-head small { margin-left: 0; width: 100%; }
  .pp-inline-btn { flex: 1; justify-content: center; }
}
@media (prefers-reduced-motion: reduce) {
  .pp-field input, .pp-chips button, .pp-link-text { transition: none; }
}
</style>
