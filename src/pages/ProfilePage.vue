<script setup lang="ts">
import { ArrowLeft, Camera, Image, Check, RotateCcw, ShieldCheck } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { makeAvatar } from '../utils/avatar'
import MatchFields from '../components/MatchFields.vue'
import {
  clearAvatar, openWallpaperPicker, loadPublishedProfile, personalize, publishedProfile, publishedProfileError, savePublishedProfile
} from '../utils/personalize'
import { AGE_RANGES, AVAILABILITY, CITIES, GENDERS, OCCUPATIONS, STYLE_PREFS, profile, saveProfile } from '../utils/profile'
import { localPortfolioId } from '../utils/localPortfolio'
import { chooseRole, identities, isCertifiedPhotographer, session, setName, signOut, type RoleKey } from '../utils/session'
import type { MatchFormValue } from '../utils/matchOptions'
import { currentMatchForm, persistMatchForm } from '../utils/matchProfile'
import AvatarCamera from '../components/AvatarCamera.vue'
import PortfolioPanel from '../features/profile/PortfolioPanel.vue'
import { usePhotographerStudio } from '../features/profile/usePhotographerStudio'

const route = useRoute()
const router = useRouter()
const editingAvatar = ref(false)
const avatarError = ref('')
async function resetAvatar() {
  avatarError.value = ''
  try {
    if (!await clearAvatar()) avatarError.value = '无法保存头像，请检查浏览器存储空间。'
  } catch (error) {
    avatarError.value = error instanceof Error ? error.message : '头像恢复失败，请重试。'
  }
}

const studioStore = usePhotographerStudio({ onUnauthorized: handleUnauthorized })
function handleUnauthorized() {
  if (session.orderAccountId) signOut()
  void router.replace({ name: 'login', query: { redirect: route.fullPath } })
}

const name = ref(session.name)
const role = ref<string>(session.role)
const matchForm = reactive<MatchFormValue>(currentMatchForm())
const gender = ref(profile.gender)
const ageRange = ref(profile.ageRange)
const occupation = ref(profile.occupation)
const city = ref(profile.city)
const bio = ref(profile.bio)
const styles = ref<string[]>([...profile.styles])
const device = ref(profile.device)
const availability = ref(profile.availability)
const matchProfile = ref(profile.matchProfile)
const savedAt = ref('')
const saving = ref(false)
const saveError = ref('')
const loadingPublic = ref(false)
let savedTimer = 0
const formDraft = () => ({ name: name.value, role: role.value, matchForm: { ...matchForm }, gender: gender.value,
  ageRange: ageRange.value, occupation: occupation.value, city: city.value, bio: bio.value,
  styles: [...styles.value], device: device.value, availability: availability.value, matchProfile: matchProfile.value })
const formSnapshot = () => JSON.stringify(formDraft())
const lastSavedForm = ref(formSnapshot())
const dirty = computed(() => formSnapshot() !== lastSavedForm.value)
const showActions = computed(() => dirty.value || saving.value || !!(savedAt.value || saveError.value || publishedProfileError.value))
const cityOptions = computed(() => city.value && !CITIES.includes(city.value) ? [city.value, ...CITIES] : CITIES)
const styleOptions = computed(() => [...new Set([...STYLE_PREFS, ...(publishedProfile.value?.tags ?? [])])])

const avatar = computed(() => makeAvatar(name.value))
const avatarSrc = computed(() => personalize.avatar || avatar.value)
const roleText = computed(() => identities.find((item) => item.key === role.value)?.label || '未选身份')
const sinceLabel = computed(() => {
  if (!session.since) return '今天'
  return new Date(session.since).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' })
})
const completeness = computed(() => {
  const checks = [
    gender.value !== '不公开',
    Boolean(ageRange.value),
    Boolean(occupation.value),
    Boolean(city.value),
    Boolean(bio.value.trim()),
    styles.value.length > 0,
    Boolean(device.value.trim())
  ]
  return Math.round((checks.filter(Boolean).length / checks.length) * 100)
})

function toggleStyle(item: string) {
  const index = styles.value.indexOf(item)
  if (index >= 0) styles.value.splice(index, 1)
  else styles.value.push(item)
}

async function save() {
  if (!dirty.value || saving.value || loadingPublic.value) return
  window.clearTimeout(savedTimer)
  saveError.value = ''
  savedAt.value = ''
  const draft = formDraft()
  if (isCertifiedPhotographer.value) {
    saving.value = true
    try {
      await savePublishedProfile({
        name: draft.name.trim() || '访客',
        bio: draft.bio.trim(),
        tags: draft.styles
      })
    } catch (error) {
      saveError.value = error instanceof Error ? error.message : '摄影师资料暂时无法保存，请重试。'
      return
    } finally {
      saving.value = false
    }
  }
  setName(draft.name)
  if (draft.role) chooseRole(draft.role as RoleKey)
  // MBTI / 生日 / 星座 / 五行 / 匹配偏好：只保存在本机并在请求时发给后端排序，不展示匹配分。
  persistMatchForm(draft.matchForm)
  saveProfile({
    gender: draft.gender,
    ageRange: draft.ageRange,
    occupation: draft.occupation,
    city: draft.city,
    bio: draft.bio.trim(),
    styles: draft.styles,
    device: draft.device.trim(),
    availability: draft.availability,
    matchProfile: draft.matchProfile
  })
  lastSavedForm.value = JSON.stringify(draft)
  savedAt.value = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  savedTimer = window.setTimeout(() => { savedAt.value = '' }, 1400)
}

/** v-model 绑在 reactive 对象上会尝试重新赋值 const；这里显式就地合并，保持引用稳定。 */
function updateMatchForm(value: MatchFormValue) {
  Object.assign(matchForm, value)
}

function reset() {
  window.clearTimeout(savedTimer)
  const shared = isCertifiedPhotographer.value ? publishedProfile.value : undefined
  name.value = shared?.name ?? session.name
  role.value = session.role
  Object.assign(matchForm, currentMatchForm())
  gender.value = profile.gender
  ageRange.value = profile.ageRange
  occupation.value = profile.occupation
  city.value = shared?.city ?? profile.city
  bio.value = shared?.bio ?? profile.bio
  styles.value = [...(shared?.tags ?? profile.styles)]
  device.value = shared?.devices?.join('、') ?? profile.device
  availability.value = profile.availability
  matchProfile.value = profile.matchProfile
  savedAt.value = ''
  saveError.value = ''
  lastSavedForm.value = formSnapshot()
}

async function reloadPublic() {
  if (!isCertifiedPhotographer.value) return
  loadingPublic.value = true
  await loadPublishedProfile()
  loadingPublic.value = false
  if (publishedProfile.value) reset()
}

onMounted(reloadPublic)
onBeforeUnmount(() => {
  window.clearTimeout(savedTimer)
  studioStore.stop()
})
</script>

<template>
  <div class="profile-page">
    <header class="profile-head">
      <RouterLink class="profile-back" to="/discover"><ArrowLeft :size="14" />返回约拍</RouterLink>
      <span class="profile-eyebrow">PERSONAL FILE / 2026</span>
      <h1>你的拍摄档案</h1>
      <p v-if="isCertifiedPhotographer">称呼、简介、风格和作品会展示在公开主页。匹配偏好仅自己可见。</p>
      <p v-else>资料保存在这台设备的浏览器里。匹配时会参考 MBTI、星座、五行与偏好。改完点「保存修改」。</p>
    </header>

    <div class="profile-layout">
      <aside class="profile-card">
        <div class="appearance">
          <button type="button" class="profile-avatar-edit" aria-label="更换头像" @click="editingAvatar = true">
            <img class="profile-avatar" :src="avatarSrc" :alt="name + '的头像'" />
            <span class="profile-avatar-hint"><Camera :size="13" />更换头像</span>
          </button>
          <button type="button" class="wallpaper-button" @click="openWallpaperPicker"><Image :size="15" />选择壁纸</button>
        </div>
        <button v-if="personalize.avatar" type="button" class="profile-avatar-reset" @click="resetAvatar">恢复默认头像</button>
        <p v-if="avatarError" role="alert">{{ avatarError }}</p>
        <AvatarCamera v-if="editingAvatar" @close="editingAvatar = false" />
        <strong class="profile-name">{{ name || '未命名' }}</strong>
        <span class="profile-role">{{ roleText }}<i />{{ city }}</span>
        <p class="profile-bio" :class="{ 'is-empty': !bio.trim() }">{{ bio.trim() || '还没有写一句话简介。' }}</p>

        <div class="profile-completeness">
          <div><span>资料完整度</span><b>{{ completeness }}%</b></div>
          <i><span :style="{ width: `${completeness}%` }" /></i>
        </div>

        <dl class="profile-meta">
          <div><dt>加入拍社</dt><dd>{{ sinceLabel }}</dd></div>
        </dl>

        <RouterLink v-if="!isCertifiedPhotographer && session.orderAccountId" class="button button-ghost"
          to="/studio/office?view=profile">申请摄影师认证</RouterLink>
        <RouterLink v-if="isCertifiedPhotographer || localPortfolioId" class="button button-ghost"
          :to="{ name: 'photographer', params: { id: session.photographerId || localPortfolioId } }">查看作品主页</RouterLink>
        <RouterLink v-else-if="!session.orderAccountId" class="button button-ghost"
          :to="{ name: 'login', query: { redirect: '/studio', orderSession: '1' } }">使用认证摄影师账号登录</RouterLink>
        <p v-if="!isCertifiedPhotographer" class="profile-note"><ShieldCheck :size="14" /><span>换浏览器或清缓存后需要重新填写。</span></p>
      </aside>

      <div class="profile-form">
        <section class="profile-section">
          <div class="profile-section-head"><span>01</span><h2>基础资料</h2><small>会用在约拍与接拍</small></div>
          <div class="profile-fields">
            <label class="profile-field">
              <span>显示称呼</span>
              <input v-model="name" type="text" :maxlength="isCertifiedPhotographer ? 40 : 20" placeholder="你的称呼" />
            </label>

            <fieldset class="profile-field">
              <legend>性别</legend>
              <div class="profile-chips">
                <button v-for="item in GENDERS" :key="item" type="button" :class="{ active: gender === item }" :aria-pressed="gender === item" @click="gender = item">{{ item }}</button>
              </div>
            </fieldset>

            <fieldset class="profile-field">
              <legend>年龄段</legend>
              <div class="profile-chips">
                <button v-for="item in AGE_RANGES" :key="item" type="button" :class="{ active: ageRange === item }" :aria-pressed="ageRange === item" @click="ageRange = ageRange === item ? '' : item">{{ item }}</button>
              </div>
            </fieldset>

            <div class="profile-row">
              <label class="profile-field">
                <span>职业</span>
                <select v-model="occupation">
                  <option value="">先不填</option>
                  <option v-for="item in OCCUPATIONS" :key="item" :value="item">{{ item }}</option>
                </select>
              </label>
              <label v-if="!isCertifiedPhotographer" class="profile-field">
                <span>常驻城市</span>
                <select v-model="city">
                  <option v-for="item in cityOptions" :key="item" :value="item">{{ item }}</option>
                </select>
              </label>
            </div>

            <label class="profile-field">
              <span>一句话简介 <small>{{ bio.length }} / 60</small></span>
              <input v-model="bio" type="text" maxlength="60" placeholder="例如：想拍一组有风的街头人像" />
            </label>
          </div>
        </section>

        <section class="profile-section">
          <div class="profile-section-head"><span>02</span><h2>拍摄偏好</h2><small>用于推荐与搭子匹配</small></div>
          <div class="profile-fields">
            <fieldset class="profile-field">
              <legend>喜欢的风格（可多选）</legend>
              <div class="profile-chips profile-chips--styles">
                <button v-for="item in styleOptions" :key="item" type="button" :class="{ active: styles.includes(item) }" :aria-pressed="styles.includes(item)" @click="toggleStyle(item)">{{ item }}</button>
              </div>
            </fieldset>

            <div class="profile-row">
              <label v-if="!isCertifiedPhotographer" class="profile-field">
                <span>常用机型</span>
                <input v-model="device" type="text" :maxlength="isCertifiedPhotographer ? undefined : 30"
                  :placeholder="isCertifiedPhotographer ? '例如：索尼 A7M5、手机' : '例如：索尼 A7M5 / 手机'" />
              </label>
              <fieldset class="profile-field">
                <legend>方便的时间</legend>
                <div class="profile-chips">
                  <button v-for="item in AVAILABILITY" :key="item" type="button" :class="{ active: availability === item }" :aria-pressed="availability === item" @click="availability = item">{{ item }}</button>
                </div>
              </fieldset>
            </div>
          </div>
        </section>

        <section class="profile-section">
          <div class="profile-section-head"><span>03</span><h2>身份与匹配</h2><small>影响入口与推荐</small></div>
          <div class="profile-row">
            <label class="profile-field">
              <span>身份</span>
              <select v-model="role">
                <option value="">先不选</option>
                <option v-for="item in identities" :key="item.key" :value="item.key">{{ item.label }}</option>
              </select>
              <small>此处的身份用于推荐。工作台权限由拍社摄影师认证开通。</small>
            </label>
          </div>

          <div class="profile-match">
            <div class="profile-match-head">
              <strong>匹配资料</strong>
              <span>选填。只用于后端给客户推荐摄影师时排序；不公开展示，也不能拿来筛客户。</span>
            </div>
            <MatchFields :model-value="matchForm" target-label="摄影师" id-prefix="profile-match" @update:model-value="updateMatchForm" />
          </div>

          <label class="profile-switch">
            <input v-model="matchProfile" type="checkbox" />
            <span class="profile-switch-track"><i /></span>
            <span class="profile-switch-copy">
              <strong>推荐摄影师时使用匹配资料</strong>
              <small>关闭后不再发送匹配偏好。生日仅在本机用于推算星座与五行。</small>
            </span>
          </label>
        </section>

        <PortfolioPanel id="portfolio" :store="studioStore" @unauthorized="handleUnauthorized" />
      </div>
    </div>

    <Transition name="profile-action-bar">
      <div v-if="showActions" class="profile-actions">
        <div class="profile-action-status" aria-live="polite">
          <span v-if="savedAt && !dirty" class="profile-saved"><Check :size="14" />已保存 · {{ savedAt }}</span>
          <span v-else-if="saveError" class="profile-hint" role="alert">{{ saveError }}</span>
          <span v-else-if="publishedProfileError" class="profile-hint" role="alert">{{ publishedProfileError }}</span>
        </div>
        <div class="profile-action-buttons">
          <button v-if="publishedProfileError" class="profile-reset" type="button" @click="reloadPublic">重试读取</button>
          <button class="profile-reset" type="button" :disabled="!dirty || saving" @click="reset"><RotateCcw :size="14" />还原</button>
          <button class="profile-save" type="button" :disabled="!dirty || saving || loadingPublic || (isCertifiedPhotographer && !publishedProfile)" @click="save"><Check :size="15" />{{ saving ? '正在保存…' : '保存修改' }}</button>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.profile-page {
  --p-ink: #eef2f5;
  --p-ink-2: rgba(238, 242, 245, .7);
  --p-ink-3: rgba(238, 242, 245, .46);
  --p-line: rgba(238, 242, 245, .12);
  --p-coral: #e9896b;
  --p-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  max-width: 1180px;
  margin: 0 auto;
  padding: clamp(22px, 4vw, 48px) 0 96px;
  color: var(--p-ink);
  /* 2026-11-16：壁纸层是 App.vue 里的 fixed 节点（z-index 0），页面内容抬到它上面 */
  position: relative;
  z-index: 1;
}

.profile-back { display: inline-flex; align-items: center; gap: 6px; min-height: 34px; color: var(--p-ink-3); font-size: 11px; transition: color .2s ease; }
.profile-back:hover { color: var(--p-coral); }
.profile-eyebrow { display: block; margin-top: 14px; font: 9px/1 var(--p-mono); letter-spacing: .22em; color: var(--p-coral); }
.profile-head h1 { margin: 12px 0 12px; font-family: 'Noto Serif SC', 'Songti SC', serif; font-size: clamp(36px, 4.8vw, 58px); font-weight: 600; letter-spacing: -.06em; line-height: 1.04; }
.profile-head p { margin: 0; max-width: 600px; color: var(--p-ink-3); font-size: 12.5px; line-height: 1.85; }

.profile-layout { display: grid; grid-template-columns: minmax(0, 330px) minmax(0, 1fr); gap: clamp(26px, 4vw, 56px); align-items: start; margin-top: 34px; }

.profile-card {
  position: sticky;
  top: 100px;
  display: grid;
  gap: 0;
  padding: 22px;
  border-radius: 22px;
  border: 1px solid var(--p-line);
  background:
    radial-gradient(110% 80% at 15% 0%, rgba(233, 139, 107, .1), transparent 55%),
    linear-gradient(165deg, rgba(238, 242, 245, .045), rgba(238, 242, 245, .012));
  box-shadow: 0 30px 70px rgba(0, 0, 0, .22);
}
.profile-avatar { width: 88px; height: 88px; border-radius: 50%; border: 1px solid rgba(238, 242, 245, .2); object-fit: cover; }
.profile-name { margin-top: 14px; font-family: 'Noto Serif SC', 'Songti SC', serif; font-size: 28px; font-weight: 600; letter-spacing: -.03em; line-height: 1.15; }
.profile-role { display: inline-flex; align-items: center; gap: 7px; margin-top: 7px; color: var(--p-ink-3); font: 9.5px var(--p-mono); letter-spacing: .05em; }
.profile-role i { width: 3px; height: 3px; border-radius: 50%; background: var(--p-coral); }
.profile-bio { margin: 15px 0 0; color: var(--p-ink-2); font-size: 12px; line-height: 1.75; }
.profile-bio.is-empty { color: rgba(238, 242, 245, .3); }

.profile-completeness { margin-top: 20px; display: grid; gap: 7px; }
.profile-completeness div { display: flex; justify-content: space-between; align-items: baseline; }
.profile-completeness span { font-size: 9.5px; letter-spacing: .06em; color: var(--p-ink-3); }
.profile-completeness b { font: 500 12px var(--p-mono); color: var(--p-coral); }
.profile-completeness > i { display: block; height: 3px; border-radius: 999px; background: rgba(238, 242, 245, .1); overflow: hidden; }
.profile-completeness > i > span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #f4a688, #e9896b); transition: width .35s ease; }

.profile-meta { display: grid; gap: 0; margin: 20px 0 0; padding: 0; border-top: 1px solid var(--p-line); }
.profile-meta div { display: flex; justify-content: space-between; gap: 12px; padding: 9px 0; border-bottom: 1px solid rgba(238, 242, 245, .07); }
.profile-meta dt { color: var(--p-ink-3); font-size: 10px; }
.profile-meta dd { margin: 0; color: var(--p-ink-2); font: 9.5px var(--p-mono); text-align: right; }
.profile-note { display: flex; gap: 7px; margin: 16px 0 0; color: rgba(238, 242, 245, .34); font-size: 9.5px; line-height: 1.65; }
.profile-note svg { flex: 0 0 auto; margin-top: 1px; color: var(--p-coral); }

.profile-form { display: grid; gap: 0; min-width: 0; }
.profile-panel { min-width: 0; }
.profile-section { padding: 22px 0; border-top: 1px solid var(--p-line); }
.profile-section:first-child { padding-top: 0; border-top: 0; }
.profile-section-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 15px; }
.profile-section-head span { font: 9.5px/1 var(--p-mono); letter-spacing: .08em; color: var(--p-coral); }
.profile-section-head h2 { margin: 0; font-size: 14px; font-weight: 500; letter-spacing: .02em; color: var(--p-ink); }
.profile-section-head small { margin-left: auto; color: var(--p-ink-3); font-size: 9.5px; }

.profile-fields { display: grid; gap: 14px; }
.profile-row { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.profile-field { display: grid; gap: 7px; min-width: 0; margin: 0; padding: 0; border: 0; }
.profile-field > span, .profile-field legend { padding: 0; color: var(--p-ink-3); font-size: 10.5px; letter-spacing: .02em; }
.profile-field > span small { margin-left: 4px; color: rgba(238, 242, 245, .3); font-size: 9px; }
.profile-field input,
.profile-field select {
  width: 100%;
  min-height: 42px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid var(--p-line);
  background: rgba(238, 242, 245, .03);
  color: var(--p-ink);
  font-size: 12px;
  outline: none;
  transition: border-color .2s ease, background .2s ease;
}
.profile-field select { padding-right: 28px; }
.profile-field input:focus, .profile-field select:focus { border-color: rgba(233, 139, 107, .65); background: rgba(233, 139, 107, .05); }
.profile-field input::placeholder { color: rgba(238, 242, 245, .3); }

.profile-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.profile-chips button {
  min-height: 34px;
  padding: 0 13px;
  border-radius: 999px;
  border: 1px solid var(--p-line);
  background: transparent;
  color: var(--p-ink-3);
  font-size: 10.5px;
  transition: border-color .18s ease, background .18s ease, color .18s ease;
}
.profile-chips button:hover { border-color: rgba(233, 139, 107, .5); color: #f3d9cd; }
.profile-chips button.active { border-color: rgba(233, 139, 107, .75); background: rgba(233, 139, 107, .14); color: #ffd9c9; }
.profile-chips--styles button { min-height: 36px; }

.profile-match {
  margin-top: 16px;
  padding: 14px;
  border: 1px solid var(--p-line);
  border-radius: 14px;
  background: rgba(238, 242, 245, .02);
}
.profile-match-head { display: grid; gap: 3px; margin-bottom: 12px; }
.profile-match-head strong { font-size: 11.5px; font-weight: 500; color: var(--p-ink-2); }
.profile-match-head span { font-size: 9.5px; line-height: 1.65; color: var(--p-ink-3); }
.profile-switch { position: relative; display: flex; align-items: flex-start; gap: 11px; margin-top: 18px; padding: 12px 13px; border-radius: 12px; border: 1px solid var(--p-line); background: rgba(238, 242, 245, .02); cursor: pointer; }
.profile-switch input { position: absolute; inset: 0 auto auto 0; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.profile-switch-track { position: relative; flex: 0 0 auto; width: 36px; height: 21px; margin-top: 1px; border-radius: 999px; background: rgba(238, 242, 245, .16); transition: background .25s ease; }
.profile-switch-track i { position: absolute; left: 3px; top: 3px; width: 15px; height: 15px; border-radius: 50%; background: #cfd9dd; transition: transform .25s cubic-bezier(.2, .8, .2, 1); }
.profile-switch input:checked + .profile-switch-track { background: rgba(233, 139, 107, .85); }
.profile-switch input:checked + .profile-switch-track i { transform: translateX(15px); background: #1b2225; }
.profile-switch input:focus-visible + .profile-switch-track { outline: 2px solid var(--p-coral); outline-offset: 3px; }
.profile-switch-copy { display: grid; gap: 2px; }
.profile-switch-copy strong { font-size: 11.5px; font-weight: 500; }
.profile-switch-copy small { color: var(--p-ink-3); font-size: 9.5px; line-height: 1.6; }

.profile-actions {
  position: sticky;
  bottom: 16px;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 28px;
  padding: 12px 14px;
  border: 1px solid var(--p-line);
  border-radius: 16px;
  background: rgba(10, 14, 18, .88);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 20px 50px rgba(0, 0, 0, .35);
}
.profile-action-status { flex: 1; min-width: 0; min-height: 1.3em; }
.profile-action-buttons { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
.profile-hint { color: var(--p-ink-3); font-size: 10px; }
.profile-saved { display: inline-flex; align-items: center; gap: 6px; color: #8fc9a8; font-size: 10.5px; }
.profile-action-bar-enter-active, .profile-action-bar-leave-active { transition: opacity .24s ease, transform .24s ease; }
.profile-action-bar-enter-from, .profile-action-bar-leave-to { opacity: 0; transform: translateY(10px); }
@media (prefers-reduced-motion: reduce) {
  .profile-action-bar-enter-active, .profile-action-bar-leave-active { transition: none; }
}
.profile-reset { display: inline-flex; align-items: center; gap: 6px; min-height: 42px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(238, 242, 245, .2); background: transparent; color: var(--p-ink-2); font-size: 11.5px; }
.profile-reset:hover { border-color: rgba(238, 242, 245, .38); color: var(--p-ink); }
.profile-save { display: inline-flex; align-items: center; gap: 7px; min-height: 42px; padding: 0 20px; border: 0; border-radius: 999px; background: linear-gradient(135deg, #f2a080, #e98b6b 60%, #d9734f); color: #1b2225; font-size: 12px; font-weight: 700; box-shadow: 0 14px 32px rgba(233, 139, 107, .24); transition: transform .2s ease; }
.profile-save:hover { transform: translateY(-2px); }

@media (max-width: 980px) {
  .profile-layout { grid-template-columns: 1fr; }
  .profile-card { position: relative; top: auto; }
}
@media (max-width: 620px) {
  .profile-row { grid-template-columns: 1fr; }
  .profile-actions { flex-wrap: wrap; }
  .profile-action-status, .profile-action-buttons { width: 100%; }
  .profile-save { flex: 1; justify-content: center; }
}
@media (prefers-reduced-motion: reduce) {
  .profile-save:hover { transform: none; }
  .profile-completeness > i > span { transition: none; }
}

/* ---- 2026-11-16 用户：头像上传 + 全局壁纸入口 ---- */
.profile-avatar-edit {
  position: relative; justify-self: start; display: inline-block;
  width: 88px; height: 88px; padding: 0; border: 0; border-radius: 50%;
  background: none; cursor: pointer;
}
.profile-avatar-edit .profile-avatar { display: block; }
.profile-avatar-edit:focus-visible { outline: 2px solid rgba(233, 139, 107, .7); outline-offset: 3px; }
.profile-avatar-hint {
  position: absolute; left: 50%; bottom: 5px; transform: translateX(-50%);
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 9px;
  border-radius: 999px; background: rgba(9, 13, 17, .8); color: #ffd9c9;
  font-size: 9.5px; white-space: nowrap; opacity: 0; pointer-events: none;
  transition: opacity .2s ease;
}
.profile-avatar-edit:hover .profile-avatar-hint,
.profile-avatar-edit:focus-visible .profile-avatar-hint { opacity: 1; }
@media (hover: none) { .profile-avatar-hint { opacity: .94; } }
.profile-avatar-reset {
  justify-self: start; margin-top: 8px; padding: 0; border: 0; background: none;
  color: rgba(238, 242, 245, .46); font-size: 10.5px; text-decoration: underline;
  text-underline-offset: 3px; cursor: pointer; transition: color .2s ease;
}
.profile-avatar-reset:hover { color: #e9896b; }

.appearance { display:flex; align-items:center; justify-content:space-between; gap:12px }
.wallpaper-button { display:flex; align-items:center; gap:7px; color:#ffe0d3; background:#241b18a6; border:1px solid #ffc3a866; padding:10px 14px; border-radius:20px; cursor:pointer }
.wallpaper-button:hover { background:#693d2e }
#portfolio { margin-top:28px; scroll-margin-top:92px; padding-bottom:60px }


/* ===== 2026-11-16 用户：圆角 + 液态渐变玻璃（替换原来的灰面） ===== */
.profile-page {
  --lg-line: rgba(255, 255, 255, .17);
  --lg-warm: rgba(233, 139, 107, .24);
  --lg-cool: rgba(112, 146, 214, .22);
  --lg-teal: rgba(108, 188, 176, .16);
}
.profile-page .profile-card {
  padding: 24px;
  border: 1px solid var(--lg-line);
  border-radius: 26px;
  isolation: isolate;
  overflow: hidden;
  background:
    radial-gradient(125% 150% at 6% -8%, var(--lg-warm), transparent 56%),
    radial-gradient(115% 140% at 104% 110%, var(--lg-cool), transparent 62%),
    linear-gradient(158deg, rgba(255, 255, 255, .11), rgba(255, 255, 255, .038) 46%, rgba(255, 255, 255, .075));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .20), 0 36px 80px -42px rgba(0, 0, 0, 1);
  backdrop-filter: blur(18px) saturate(150%);
  -webkit-backdrop-filter: blur(18px) saturate(150%);
}
.profile-page .profile-card::before {
  content: ''; position: absolute; inset: -30% -20%; z-index: -1; pointer-events: none;
  background:
    radial-gradient(38% 44% at 26% 28%, rgba(244, 166, 136, .34), transparent 62%),
    radial-gradient(36% 42% at 76% 72%, rgba(112, 146, 214, .32), transparent 64%),
    radial-gradient(30% 36% at 60% 6%, rgba(108, 188, 176, .18), transparent 66%);
  filter: blur(42px); opacity: .92;
  animation: ps-glass-drift 20s ease-in-out infinite alternate;
}
@keyframes ps-glass-drift {
  from { transform: translate3d(-3%, -2%, 0) scale(1); }
  to { transform: translate3d(4%, 3%, 0) scale(1.1); }
}
.profile-page .profile-avatar { border-color: rgba(255, 255, 255, .35); box-shadow: 0 0 0 4px rgba(233, 139, 107, .14), 0 16px 34px -18px rgba(0, 0, 0, .9); }
.profile-page .profile-field input,
.profile-page .profile-field select,
.profile-page .profile-field textarea {
  min-height: 46px; border-radius: 14px; border: 1px solid rgba(255, 255, 255, .16);
  background:
    radial-gradient(120% 160% at 0% 0%, rgba(112, 146, 214, .13), transparent 62%),
    linear-gradient(180deg, rgba(255, 255, 255, .085), rgba(255, 255, 255, .03));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .13);
}
.profile-page .profile-field input:focus,
.profile-page .profile-field select:focus,
.profile-page .profile-field textarea:focus {
  border-color: rgba(233, 139, 107, .72);
  background: linear-gradient(180deg, rgba(233, 139, 107, .12), rgba(233, 139, 107, .04));
  box-shadow: 0 0 0 3px rgba(233, 139, 107, .14), inset 0 1px 0 rgba(255, 255, 255, .16);
}
.profile-page .profile-chips button {
  border: 1px solid rgba(255, 255, 255, .15); border-radius: 999px;
  background: linear-gradient(160deg, rgba(255, 255, 255, .08), rgba(255, 255, 255, .025));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .12);
  color: rgba(238, 242, 245, .66);
}
.profile-page .profile-chips button:hover { border-color: rgba(233, 139, 107, .5); color: #ffd9c9; background: rgba(233, 139, 107, .10); }
.profile-page .profile-chips button.active {
  color: #1b2225; border-color: transparent;
  background: linear-gradient(135deg, #f4a688 0%, #e9896b 58%, #d9734f 100%);
  box-shadow: 0 10px 24px -12px rgba(233, 139, 107, .6), inset 0 1px 0 rgba(255, 255, 255, .36);
}
.profile-page .profile-switch {  border: 1px solid rgba(255, 255, 255, .14); border-radius: 16px;
  background: linear-gradient(160deg, rgba(255, 255, 255, .075), rgba(255, 255, 255, .028));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .12);
}
.profile-page .profile-section { border-top-color: rgba(255, 255, 255, .10); }
.profile-page .profile-actions {
  border: 1px solid rgba(255, 255, 255, .16); border-radius: 20px;
  background: linear-gradient(160deg, rgba(20, 26, 34, .82), rgba(10, 14, 18, .72));
  backdrop-filter: blur(18px) saturate(150%);
  -webkit-backdrop-filter: blur(18px) saturate(150%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .14), 0 26px 60px -30px rgba(0, 0, 0, 1);
}
.profile-page .profile-save {
  background: linear-gradient(135deg, #f6b092 0%, #ee946f 52%, #d9734f 100%);
  box-shadow: 0 18px 40px -18px rgba(233, 139, 107, .65), inset 0 1px 0 rgba(255, 255, 255, .45);
}
.profile-page .profile-reset { border-radius: 999px; border-color: rgba(255, 255, 255, .18); background: rgba(255, 255, 255, .05); }
@media (max-width: 980px) {
  .profile-page .profile-card { position: relative; top: auto; }
}
@media (prefers-reduced-motion: reduce) {
  .profile-page .profile-card::before { animation: none; }
}
</style>
