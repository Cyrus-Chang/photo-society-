<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { deliveryPath, download, privateApi, provenance, type Project } from '../services/retouch'
import PrivatePhoto from './PrivatePhoto.vue'
const props = defineProps<{id:string}>()
const path = deliveryPath(props.id)
const api = privateApi()
const project = ref<Project>()
const note = ref('')
const busy = ref(false)
const message = ref('')
const consent = ref(false)
async function act(task?:()=>Promise<unknown>) {
  if (busy.value) return
  busy.value = true
  message.value = ''
  try {
    await task?.()
    project.value = await api<Project>(path)
  } catch(e) { message.value = String(e) }
  finally { busy.value = false }
}
function upload(e:Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file && consent.value) void act(async () => {
    await api(path+'/inputs?role=reference&authorized=true', file)
    message.value = '参考图已交给本单摄影师'
    input.value = ''
    consent.value = false
  })
}
onMounted(() => act())
</script>
<template>
  <section class="order-detail-section">
    <h3>修图与交片 <button class="text-button" :disabled="busy" @click="act()">刷新</button></h3>
    <p v-if="message" role="status">{{ message }}</p>
    <template v-if="project">
      <p>确认需求 · {{ project.scope || '未填写风格，请通过订单留言核对' }}</p>
      <RouterLink v-if="project.role === 'photographer'" class="button button-ghost"
        :to="{name:'studio-office', query:{order:id}}">AI 修图 · 进入工作台</RouterLink>
      <div v-else-if="project.batches.slice(-1)[0]?.state !== 'accepted'">
        <label><input v-model="consent" type="checkbox" /> 我有权授权摄影师在站内使用此参考图修本单照片</label>
        <input aria-label="上传本单参考图" type="file" accept="image/png,image/jpeg" :disabled="busy || !consent" @change="upload" />
      </div>
      <p v-if="!project.batches.length">等待摄影师交片</p>
      <article v-for="batch in [...project.batches].reverse()" :key="batch.version">
        <h4>第 {{ batch.version }} 批 · {{ {sent:'待收片',revise:'已提出修改',accepted:'已收片'}[batch.state] }}</h4>
        <p v-if="batch.note">修改要求 · {{ batch.note }}</p>
        <details>
          <summary>查看 {{ batch.items.length }} 张成片</summary>
          <div class="sheets">
            <figure v-for="item in batch.items" :key="item.assetId">
              <PrivatePhoto :path="path+'/'+batch.version+'/'+item.assetId" alt="交付成片" />
              <figcaption>{{ provenance(item) }}</figcaption>
              <button class="text-button" @click="download(path+'/'+batch.version+'/'+item.assetId).catch(e => message=String(e))">下载原尺寸</button>
            </figure>
          </div>
        </details>
        <fieldset v-if="project.role==='client' && batch.state==='sent'" :disabled="busy">
          <textarea v-model="note" aria-label="修改要求" maxlength="800" placeholder="需要调整哪些照片？" />
          <button class="button button-ghost" :disabled="!note.trim()" @click="act(() => api(path,{action:'revise',version:batch.version,note}))">提出修改</button>
          <button class="button" @click="act(() => api(path,{action:'accept',version:batch.version}))">确认收片</button>
        </fieldset>
      </article>
    </template>
  </section>
</template>
<style scoped>
article { margin-top:18px; border-top:1px solid #8885; padding-top:12px }
.sheets { display:flex; flex-wrap:wrap; gap:14px }
figure { margin:0; width:min(220px,100%); overflow-wrap:anywhere }
img, textarea { width:100% }
fieldset { border:none; padding:12px 0 }
summary, button { cursor:pointer }
</style>
