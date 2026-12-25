<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { deliveryPath, download, privateApi, provenance, type Model, type Plan, type Project, type Job } from '../services/retouch'
import { makeRequestKey } from '../utils/studioUploads'
import PrivatePhoto from './PrivatePhoto.vue'

import { Aperture, Upload, Plus, Minus, Download, Columns2, Send, Sparkles, Activity, Maximize, ImagePlus, X, Check, Clock3 } from 'lucide-vue-next'
const props = defineProps<{title?:string; id:string; album?:{sources:string[];references:string[]}}>()
const emit=defineEmits<{record:[sources:string[],references:string[]]}>()
const panel = ref<'chat'|'tasks'|'deliver'>('chat')
const compare = ref(false)
const instant = ref(false)
const previewMode = ref<'adjust'|'original'|'result'>('adjust')
const inputFile = ref<HTMLInputElement>()
const refFile = ref<HTMLInputElement>()
const drag = ref(false)
const steps = computed(()=>[
  {name:'原片', ok:!!source.value},
  {name:'拟案', ok:!!plan.value && !dirty.value},
  {name:'试修', ok:preview.value?.state==='succeeded'},
  {name:group.value.length?'同组':'成片',ok:!!latest.value.length && completed.value===group.value.length+1}
])
const resultId = computed(()=>view.value?.sourceAssetId === source.value ? view.value.resultAssetId : undefined)
const currentSource = computed(()=>previewMode.value==='result' && view.value ? view.value.sourceAssetId : source.value)
const auto:Model={modelKey:'auto',label:'自动选择',mode:'按任务解析',available:true}
const currentModel = computed(()=>models.value.find(m=>m.modelKey===selection.value))
function focusSource(a:string){
  if (source.value!==a) {
    view.value=versions.value.find(j=>j.sourceAssetId===a)
    source.value=a
    loadPlan(findPlan(a))
  }
  previewMode.value='adjust'
  zoom.value=1
  compare.value=false
}
function showResult(j:Job) {
  view.value=j
  previewMode.value='result'
  zoom.value=1
}
function zoomBy(n:number) { zoom.value=Math.max(1, Math.min(5,zoom.value+n)) }
function drop(e:DragEvent){
  drag.value=false
  if(e.dataTransfer?.files.length && !busy.value) addFiles(Array.from(e.dataTransfer.files),'source')
}
const path = deliveryPath(props.id)
const api = privateApi()
const asset = (id:string) => '/retouch/assets/'+id
const project = ref<Project>()
const models = ref<Model[]>([])
const jobs = ref<Job[]>([])
const plans = ref<Plan[]>([])
const goal = ref('')
const selection = ref('auto')
const external = ref<string[]>([])

const source = ref('')
const group = ref<string[]>([])
const refs = ref<string[]>([])
const plan = ref<Plan>()
const preserve = ref('五官、肤色、构图')
const exposure = ref(0)
const warmth = ref(0)
const busy = ref(false)
const promptText = ref('')
const turns = ref<{user:boolean; text:string}[]>([])
const thread = ref<HTMLElement>()
function reply(text:string) {
  turns.value.push({user:false,text})
  void Promise.resolve().then(() => thread.value?.scrollTo(0,thread.value.scrollHeight))
}
// 问答只读当前项目。自然语言指令调用方案 API，执行与交付仍须本人确认。
async function ask(raw:string) {
  const text = raw.trim()
  if (!text) return
  turns.value.push({user:true,text})
  promptText.value = text
  try {
    if (/^(查看|显示|查询)?(订单需求|客户需求|修图偏好|需求|客户修改要求)[？?]?$/.test(text)) {
      reply([project.value?.scope || '本单没有记录修图偏好。',last.value?.note].filter(Boolean).join(' · '))
    } else if (/^(查看|查询)?(进度|任务进度|交付状态)[？?]?$/.test(text)) {
      await refreshJobs()
      const count = jobs.value.filter(j=>j.state==='succeeded').length
      reply('本单已有 '+count+' 个成片版本，'+jobs.value.filter(j=>j.state==='failed').length+' 次失败。'+
        (last.value ? {sent:'等待客户收片。',revise:'客户要求修改。',accepted:'客户已确认收片。'}[last.value.state] : '尚未交付。'))
    } else if (/模型|可用工具/.test(text)) {
      reply(models.value.map(m => m.label+' · '+(m.reason || m.mode)).join('，'))
    } else if (/^(你好|帮助|你能做什么|怎么用)[？?！!。]?$/.test(text)) {
      reply('我可以查订单需求、查进度和拟修图方案。选择一张原片，然后告诉我想调亮、调暖还是清理背景。')
    } else if (/发布|交付|定稿|下载|收片/.test(text) || /^试修(一张)?$/.test(text)) {
      reply('请在下方核对版本与费用，使用对应按钮操作。聊天不会替你执行任务或发布成片。')
    } else {
      goal.value = text
      if (!source.value) {
        reply('已记录目标。导入获授权的原片后，点击「生成方案」。')
      } else {
        const relative = plan.value && JSON.stringify(refs.value) === JSON.stringify(plan.value.referenceAssetIds) && /暖度调低|降低暖度|少点暖|冷一点|暖一点|亮一点|暗一点/.test(text)
        if (relative) {
          warmth.value = Math.max(-1,Math.min(1,Number((warmth.value+(/暖一点/.test(text)?.1:/暖度调低|降低暖度|少点暖|冷一点/.test(text)?-.1:0)).toFixed(2))))
          exposure.value = Math.max(-2,Math.min(2,Number((exposure.value+(/亮一点/.test(text)?.1:/暗一点/.test(text)?-.1:0)).toFixed(2))))
        }
        await propose(Boolean(relative))
        const p = plan.value!
        describe(p)
        if(instant.value && p.modelKey==='local' && p.estimatedCny===0){
          await start('preview')
          reply('已提交本地试修。结果会显示在画布中。')
        }
      }
    }
    promptText.value = ''
  } catch (e) {
    reply('未完成。'+String(e))
  }
}
const message = ref('')
const transfer = ref('')
const chosen = ref<Record<string,string>>({})
const view = ref<Job>()
const zoom = ref(1)
const split = ref(50)
const last = computed(() => project.value?.batches.slice(-1)[0])
const labels = {queued:'排队中',running:'处理中',succeeded:'已完成',failed:'失败',canceled:'已取消'}
const versions = computed(() => jobs.value.filter(j => j.state==='succeeded' && j.resultAssetId))
const current = computed(() => jobs.value.filter(j => plan.value && j.planId===plan.value.planId && j.planRevision===plan.value.revision))
const preview = computed(() => current.value.find(j => j.kind==='preview'))
const latest = computed(() => current.value.filter((j,i,list) => list.findIndex(x => x.sourceAssetId===j.sourceAssetId)===i))
const active = computed(() => latest.value.some(j => ['queued','running'].includes(j.state)))
const completed = computed(() => latest.value.filter(j => j.state==='succeeded').length)
const selected = computed(() => Object.values(chosen.value).filter(Boolean))
const findPlan = (id:string) => plans.value.find(p => p.sourceAssetId===id)
const input = computed(() => ({
  sourceAssetId:source.value, groupAssetIds:group.value, referenceAssetIds:refs.value,
  goal:goal.value.trim(), modelSelection:selection.value,
  preserve:preserve.value.split(/[、,，]/).map(s => s.trim()).filter(Boolean)
}))
function describe(p:Plan) {
  const analysis = p.referenceAnalysis
  const tone = analysis
    ? `参考 ${analysis.count} 张 · ${analysis.labels.join('、')}。已生成${analysis.mode}预览。`
    : `曝光 ${exposure.value} EV，暖度 ${warmth.value}。`
  reply(`V${p.revision} · ${tone}可对比原片，或继续描述想改变的地方。`)
}
const previewPath = computed(() => {
  if (previewMode.value === 'result' && resultId.value) return asset(resultId.value)
  const p = plan.value
  return p && !dirty.value ? `/retouch/plans/${p.planId}/${p.revision}/preview` : asset(source.value)
})
const saved = ref('')
const dirty = computed(() => JSON.stringify(input.value)!==saved.value)
let disposed = false
let timer:number|undefined
onBeforeUnmount(() => { disposed = true; clearTimeout(timer) })

async function run(task:()=>Promise<unknown>) {
  if (busy.value) return
  busy.value = true
  message.value = ''
  try { await task() }
  catch(e) { message.value = String(e) }
  finally { busy.value = false; transfer.value = '' }
}
function loadPlan(p?:Plan) {
  plan.value = p
  if (!p) {
    exposure.value = warmth.value = 0
    goal.value = project.value?.scope || ''
    previewMode.value = 'adjust'
    preserve.value='五官、肤色、构图'
    group.value = []
    refs.value = project.value?.references.slice(-1) || []
    return
  }
  source.value = p.sourceAssetId
  goal.value = p.goal
  group.value = [...p.groupAssetIds]
  refs.value = [...p.referenceAssetIds]
  selection.value = p.modelSelection
  preserve.value = p.preserve.join('、')
  const params = p.operations.find(op => op.type==='light')?.params
  exposure.value = params?.exposure ?? 0
  warmth.value = params?.warmth ?? 0
  saved.value = JSON.stringify(input.value)
}
async function refreshJobs() {
  clearTimeout(timer)
  const list = await api<Job[]>('/retouch/jobs')
  const previous = new Set(versions.value.map(j => j.jobId))
  jobs.value = list.filter(j => project.value?.sources.includes(j.sourceAssetId))
  const result = versions.value.find(j => !previous.has(j.jobId) && j.sourceAssetId === source.value && j.planId === plan.value?.planId && j.planRevision === plan.value?.revision)
  if (result && !dirty.value) {
    showResult(result)
    zoom.value = 1
  }
  if (!disposed && jobs.value.some(j => !j.awaitingImport && !j.errorCode && ['queued','running'].includes(j.state))) {
    timer = window.setTimeout(() => refreshJobs().catch(e => message.value=String(e)), 1800)
  }
}
async function init() {
  const doc:Project = props.id ? await api<Project>(path) : {
    role:'photographer',sources:[...props.album?.sources || []],references:[...props.album?.references || []],
    scope:null,batches:[],automatic:auto
  }
  if (doc.role!=='photographer') throw Error('仅本单摄影师可进入工作台')
  models.value = [doc.automatic,...await api<Model[]>('/retouch/models')]
  chosen.value = Object.fromEntries(doc.sources.map(id => [id, '']))
  project.value = doc
  goal.value = doc.scope || ''
  plans.value = (await api<Plan[]>('/retouch/plans')).filter(p => doc.sources.includes(p.sourceAssetId))
  source.value = doc.sources[0] || ''
  loadPlan(plans.value[0])
  await refreshJobs()
  view.value = versions.value.find(j=>j.sourceAssetId===source.value) || versions.value[0]
  for (const p of plans.value.slice(0,8).reverse()) {
    turns.value.push({user:true,text:p.goal})
    if (p.referenceAnalysis) describe(p)
    else reply('方案 V'+p.revision+' · '+p.modelVersion+(p.confirmed?' · 已确认':' · 草稿'))
  }
}
onMounted(() => run(init))
function upload(e:Event, role:string, job?:Job) {
  const el = e.target as HTMLInputElement
  const files = Array.from(el.files || [])
  el.value = ''
  addFiles(files,role,job)
}
function addFiles(files:File[],role:string,job?:Job) {
  void run(async () => {
    if (!files.length) return
    if (files.some(f=>!['image/png','image/jpeg'].includes(f.type) || f.size>10485760)) throw Error('限 JPG 或 PNG，单张最多 10 MiB')
    if (files.length>6) throw Error('一次最多上传 6 张')
    if (!job && !window.confirm('确认有权将所选图片用于此项目修图？'+(external.value.length?' 允许外传至 '+external.value.join('、'):' 仅在站内使用。'))) return
    const query = new URLSearchParams({role, authorized:'true'})
    external.value.forEach(key => query.append('allowExternal',key))
    for (const [i,file] of files.entries()) {
      transfer.value = '正在保存 '+file.name+' · '+(i+1)+' / '+files.length
      if (job) {
        await api('/retouch/jobs/'+job.jobId+'/import',file)
        await refreshJobs()
      } else {
        const {assetId} = await api<{assetId:string}>((props.id ? path+'/inputs' : '/retouch/assets')+'?'+query,file)
        if (role==='source') {
          project.value!.sources.push(assetId)
          chosen.value[assetId] = ''
          if (!source.value) source.value = assetId
          else if (group.value.length<5) group.value.push(assetId)
        } else {
          project.value!.references.push(assetId)
          if (i === 0) refs.value = []
          refs.value.push(assetId)
        }
        if (!props.id && !disposed) emit('record',[...project.value!.sources],[...project.value!.references])
      }
    }

    external.value = []
    if ((role === 'reference' && source.value) || (role === 'source' && !plan.value && refs.value.length)) {
      goal.value = promptText.value.trim() || project.value?.scope || '参考图片光色，保留肤色和画面细节'
      await propose()
      describe(plan.value!)
      promptText.value = ''
    }
  })
}
async function propose(custom=false) {
  if(currentModel.value?.available===false) throw Error(currentModel.value.reason || '模型不可用')
  const p = plan.value
  const next = await api<Plan>('/retouch/plans',{
    ...input.value,
    ...(custom && p && { operations:p.operations.map(op => ({
      type:op.type, params:op.type === 'light' ? {exposure:exposure.value, warmth:warmth.value} : op.params
    })) }), ...(p && {planId:p.planId,revision:p.revision})
  })
  plans.value.unshift(next)
  loadPlan(next)
  previewMode.value="adjust"
  view.value = undefined
}
// 网络中断时保留相同幂等键。仅收到服务端响应后允许发起新尝试。
const keys = new Map<string,string>()
async function start(kind:'preview'|'batch') {
  const p = plan.value!
  if(dirty.value || currentModel.value?.available===false) throw Error('先保存模型与参数变更')
  if (!p.confirmed) {
    await api('/retouch/plans/'+p.planId+'/confirm',{revision:p.revision})
    p.confirmed = true
  }
  const body = {planId:p.planId,revision:p.revision,kind,previewJobId:kind==='batch' ? preview.value?.jobId : undefined}
  const id = JSON.stringify(body)
  const key = keys.get(id) || makeRequestKey()
  keys.set(id,key)
  await api('/retouch/jobs',body,key)
  keys.delete(id)
  await refreshJobs()
}
async function copyPrompt() {
  await navigator.clipboard.writeText(plan.value!.prompt)
  message.value = '已复制'
}
async function publish() {
  await api(path,{action:'publish',version:project.value!.batches.length,assetIds:selected.value})
  project.value = await api<Project>(path)
  message.value = '已发布到原订单'
}

const picker = ref(false)
const modeName = (m?:Model)=>m?.mode==='manual'?'手动导入':m?.mode==='api'?'云端 API':m?.mode==='local'?'本地处理':'自动路由'
async function switchModel(m:Model){
  picker.value=false
  if(m.modelKey===selection.value) return
  const unchanged = !dirty.value
  selection.value=m.modelKey
  instant.value=false
  if(!m.available) { message.value=m.label+' · '+m.reason+'，无法执行。请选择可用模型。'; return }
  if(plan.value && unchanged) {
    await propose(true)
    reply('已切换至 '+m.label+'，另存为 V'+plan.value.revision+'。先前版本仍可回看。')
  }
}
async function refreshModels(){
  const list=await api<Model[]>('/retouch/models')
  models.value=[project.value?.automatic||auto,...list]
}
const savedVersions = computed(()=>versions.value.filter(j=>j.sourceAssetId===source.value))
const awaiting = computed(()=>jobs.value.filter(j=>j.awaitingImport))
const progressText = computed(()=>latest.value.length ? completed.value+' / '+latest.value.length : '待执行')
const relativeZoom = computed(()=>Math.round(zoom.value*100)+'%')
function selectVersion(e:Event){
  const j = versions.value.find(v=>v.jobId===(e.target as HTMLSelectElement).value)
  if(j) showResult(j)
}
</script>
<template>
  <section class="lab" @keydown.esc="picker=false">
    <div v-if="message || transfer" class="notice" role="status">{{ transfer || message }}<button aria-label="关闭提示" @click="message=''"><X :size="14"/></button></div>
    <div v-if="!project" class="loading"><button @click="run(init)" :disabled="busy">{{ busy?'正在同步项目…':'重新连接修图服务' }}</button></div>
    <template v-else>
      <section class="workspace">
        <div class="tools">
          <strong class="project-name" :title="title">{{ title }}</strong>
          <div class="modes">
            <button :class="{on:previewMode==='original'}" @click="previewMode='original';compare=false">原片</button>
            <button :class="{on:previewMode==='adjust'}" @click="previewMode='adjust'">调色预览</button>
            <button :disabled="!savedVersions.length" :class="{on:previewMode==='result'}" @click="showResult(savedVersions[0])">成片</button>
          </div>
          <button :disabled="!source || previewMode==='original'" :class="{on:compare}" @click="compare=!compare"><Columns2 :size="16"/>对比</button>
          <div class="spacer"/>
          <button :disabled="!source || zoom===1" aria-label="缩小" @click="zoomBy(-.5)"><Minus :size="15"/></button>
          <button title="适应窗口" @click="zoom=1">{{ relativeZoom }}</button>
          <button :disabled="!source || zoom===5" aria-label="放大" @click="zoomBy(.5)"><Plus :size="15"/></button>
          <button v-if="resultId" title="下载由当前版本生成的成片" @click="run(()=>download(asset(resultId!)))"><Download :size="16"/>导出</button>
        </div>
        <input ref="inputFile" type="file" hidden multiple accept="image/png,image/jpeg" @change="upload($event,'source')"/>
        <input ref="refFile" type="file" hidden multiple accept="image/png,image/jpeg" @change="upload($event,'reference')"/>
        <div class="stage" :class="{vacant:!source,drag}" @dragover.prevent="drag=true" @dragleave.self="drag=false" @drop.prevent="drop">
          <template v-if="!source">
            <div class="edge tl"/><div class="edge tr"/><div class="edge bl"/><div class="edge br"/>
            <small class="readout">01 / CANVAS</small>
            <div class="initial">
              <div class="optic" aria-hidden="true">
                <svg viewBox="0 0 200 200">
                  <circle cx="100" cy="100" r="95" stroke-dasharray="1 4" opacity=".55"/>
                  <circle cx="100" cy="100" r="86" stroke-dasharray="80 12 25 18" />
                  <circle cx="100" cy="100" r="69" stroke-dasharray="1 3" stroke-width="6" opacity=".45"/>
                  <circle cx="100" cy="100" r="54" opacity=".42"/>
                  <path v-for="n in 4" :key="n" :transform="'rotate('+n*90+' 100 100)'" d="M100 0v24 M96 7h8"/>
                </svg>
                <Aperture :size="56" :stroke-width="1.2"/>
              </div>
              <h2>导入原片，开始创作</h2>
              <p>拖放到画布 · JPG / PNG · 单张不超过 10 MiB</p>
              <button class="primary" :disabled="busy" @click="inputFile?.click()"><Upload :size="16"/>选择原片</button>
            </div>
            <small class="meter">RGB　 /　 LIGHT & COLOR</small>
          </template>
          <div v-else class="viewport" tabindex="0">
            <div class="frame" :style="{width:relativeZoom,height:relativeZoom}">
              <PrivatePhoto v-if="compare || previewMode==='original'" :path="asset(currentSource)" full alt="原片"/>
              <div v-if="previewMode!=='original'" class="overlay" :style="{clipPath:compare?'inset(0 0 0 '+split+'%)':'none'}">
                <PrivatePhoto :path="previewPath" full :alt="previewMode==='result'?'成片':'光色预览'"/>
              </div>
              <div class="divider" v-if="compare" :style="{left:split+'%'}"/>
            </div>
          </div>
        </div>
        <div v-if="compare" class="compare"><span>原片</span><input aria-label="对比分界" type="range" v-model.number="split"/>{{ previewMode==='result'?'成片':'光色预览' }}</div>
        <div v-if="source || project.references.length" class="stripTitle">
          <strong>素材带</strong><small>{{ project.sources.length }} 原片 · {{ project.references.length }} 参考</small>
          <div class="spacer"/>
          <button v-if="source" :disabled="busy" @click="inputFile?.click()"><Plus :size="14"/>原片</button>
        </div>
        <div v-if="source || project.references.length" class="strip">
          <div v-for="(a,i) in project.sources" :key="a" class="tile">
            <button :class="{picked:source===a}" @click="focusSource(a)" :disabled="busy"><PrivatePhoto :path="asset(a)" :alt="'原片 '+(i+1)"/></button>
            <label v-if="source!==a"><input type="checkbox" :value="a" v-model="group" :disabled="busy || (group.length>=5 && !group.includes(a))"/>同组 {{ i+1 }}</label>
            <small v-else>主片 {{ i+1 }}</small>
          </div>
          <label class="tile" v-for="(a,i) in project.references" :key="a"><PrivatePhoto :path="asset(a)" alt="参考图"/><span><input type="checkbox" :value="a" v-model="refs" :disabled="busy || (refs.length>=6 && !refs.includes(a) && ['auto','local'].includes(selection))"/>参考 {{ i+1 }}</span></label>
          <span v-if="!project.sources.length" class="muted">选 1 张试修，再勾选最多 5 张同组照片</span>
        </div>
        <div v-if="source" class="version">
          <Clock3 :size="15"/>成片版本
          <select :disabled="!savedVersions.length" :value="view?.sourceAssetId===source ? view.jobId : ''" aria-label="切换成片版本" @change="selectVersion">
            <option value="" disabled>{{ savedVersions.length?'选择版本':'暂无成片' }}</option>
            <option v-for="j in savedVersions" :key="j.jobId" :value="j.jobId">{{ provenance(j) }}</option>
          </select>
        </div>
      </section>

      <aside class="inspector">
        <div class="model">
          <button class="chooser" aria-label="选择修图模型" :aria-expanded="picker" :disabled="busy" @click="picker=!picker">
            <Sparkles :size="17"/><strong>{{ currentModel?.label || '选择修图模型' }}</strong>
            <small>{{ modeName(currentModel) }}</small><span>⌄</span>
          </button>
          <div class="choices" v-if="picker">
            <button v-for="m in models" :key="m.modelKey" @click="run(()=>switchModel(m))" :disabled="busy" :class="{on:m.modelKey===selection}">
              <Check v-if="m.modelKey===selection" :size="13"/>{{ m.label }}<small>{{ m.reason || modeName(m) }}</small>
            </button>
            <button @click="run(refreshModels)">刷新服务端目录</button>
          </div>
          <p v-if="currentModel?.reason" class="warn">{{ currentModel.reason }} · 当前只能查看，无法执行</p>
          <details v-if="models.some(m=>m.mode==='api' && m.available)">
            <summary>本次上传授权 · {{ external.length || '不外传' }}</summary>
            <label v-for="m in models.filter(m=>m.mode==='api' && m.available)" :key="m.modelKey">
              <input type="checkbox" v-model="external" :value="m.modelKey"/>允许发送到 {{ m.label }}
            </label>
          </details>
        </div>
        <div class="tabs">
          <button :class="{on:panel==='chat'}" @click="panel='chat'"><Sparkles :size="14"/>修图对话</button>
          <button :class="{on:panel==='tasks'}" @click="panel='tasks'"><Activity :size="15"/>任务 {{ progressText }}</button>
          <button v-if="id" :class="{on:panel==='deliver'}" @click="panel='deliver'">交付</button>
        </div>
        <div class="actions">
          <div class="steps">
            <span v-for="(step,i) in steps" :key="step.name" :class="{done:step.ok}">{{ step.ok?'✓':'0'+(i+1) }} {{ step.name }}</span>
          </div>
          <section v-show="panel==='chat'" class="chat">
            <div class="thread" role="log" ref="thread">
              <article v-if="!turns.length || last?.note" class="intro"><strong>修图 Agent</strong><small>当前项目</small>
                <p>{{ project.scope || '先导入原片，再上传喜欢的照片。我会分析光线与色调，生成可对比的预览。' }}</p>
                <p v-if="last?.note">修改要求 · {{ last.note }}</p>
              </article>
              <p v-for="(turn,i) in turns" :key="i" :class="{mine:turn.user}">{{ turn.text }}</p>
            </div>
            <button type="button" class="ref-action" :disabled="busy" @click="refFile?.click()">
              <ImagePlus :size="19"/>
              <span>{{ refs.length ? '更换参考图' : '上传参考图' }}
                <small>{{ refs.length ? '已选 '+refs.length+' 张 · 可在素材带多选' : '最多 6 张 · JPG / PNG' }}</small>
              </span>
            </button>
            <div class="chips">
              <button v-for="q in refs.length ? ['只学色调','只学明暗','效果淡一点'] : ['自然提亮','暖调夜景','查看进度']" :key="q" @click="run(()=>ask(q))" :disabled="busy">{{ q }}</button>
            </div>
            <form class="composer" @submit.prevent="run(()=>ask(promptText))">
              <textarea v-model="promptText" aria-label="与修图 Agent 聊天" :disabled="busy" maxlength="800" placeholder="描述修图目标，Enter 发送" @keydown.enter.exact="e=>{if(!e.isComposing){e.preventDefault();run(()=>ask(promptText))}}" />
              <button class="primary" :disabled="busy || !promptText.trim()" aria-label="发送修图指令"><Send :size="16"/></button>
            </form>
            <label class="auto"><input v-model="instant" type="checkbox" :disabled="busy || !['auto','local'].includes(selection)"/>自动试修一张（仅免费本地处理）</label>
          </section>
          <section v-show="panel==='tasks'">
            <button @click="run(refreshJobs)">刷新任务</button>
            <progress v-if="latest.length" :value="completed" :max="latest.length"/>
            <p v-if="!jobs.length">还没有执行任务。生成方案后即可试修。</p>
            <article v-for="j in jobs" :key="j.jobId">
              <strong>原片 {{ project.sources.indexOf(j.sourceAssetId)+1 }} · {{ j.awaitingImport?'等待手动导入':labels[j.state] }}</strong>
              <p>{{ provenance(j) }}</p>
              <p v-if="j.errorCode" class="warn">{{ j.errorCode==='OUTCOME_UNKNOWN'?'结果未知，请人工核账，禁止重发':j.errorCode }}</p>
              <button v-if="j.resultAssetId" @click="focusSource(j.sourceAssetId);showResult(j)">查看成片</button>
            </article>
          </section>
          <section v-if="id && panel==='deliver'">
            <p v-if="last?.state==='accepted'">已确认收片</p>
            <p v-else-if="last?.state==='sent'">等待客户反馈</p>
            <template v-else>
              <p>每张原片选择一个版本，单批最多六张。</p>
              <label v-for="a in project.sources.filter(a=>versions.some(j=>j.sourceAssetId===a))" :key="a">原片 {{ project.sources.indexOf(a)+1 }}
                <select v-model="chosen[a]"><option value="">本批不发布</option><option v-for="j in versions.filter(j=>j.sourceAssetId===a)" :key="j.jobId" :value="j.resultAssetId">{{ provenance(j) }}</option></select>
              </label>
              <button class="primary" :disabled="busy || !selected.length || selected.length>6" @click="run(publish)">发布 {{ selected.length }} 张到原订单</button>
            </template>
          </section>
          <fieldset :disabled="busy" class="editing">
            <details>
              <summary>修图目标与保留项</summary>
              <textarea v-model="goal" maxlength="800" placeholder="修图目标" aria-label="修图目标"/>
              <input type="text" aria-label="保留项" v-model="preserve" placeholder="保留项用顿号分隔"/>
              <small v-if="plan?.modelKey==='local'">本地仅调光色，自动减弱对肤色相近区域的改色。局部清理需授权云端模型。</small>
            </details>
            <p v-if="plan">V{{ plan.revision }} · {{ plan.confirmed?'已锁定':'拟用' }} {{ plan.modelVersion }} · {{ plan.estimatedCny==null?'估价未知':'整组 ¥'+plan.estimatedCny }}
              <small v-if="plan.recipeIds.length" :title="plan.recipeIds.join('、')">已参考 {{ plan.recipeIds.length }} 个修图配方</small></p>
            <div v-if="plan?.modelKey==='midjourney' && !dirty">
              <p>请自行核实上传授权，站内限定参考图不得外传。</p>
              <textarea readonly :value="plan.prompt"/><button @click="run(copyPrompt)">复制提示词</button>
            </div>
            <label v-for="j in awaiting" :key="j.jobId">V{{ j.planRevision }} · 第 {{ project.sources.indexOf(j.sourceAssetId)+1 }} 张导入成片
              <input type="file" accept="image/jpeg,image/png" @change="upload($event,'result',j)"/>
            </label>
          </fieldset>
        </div>
        <div class="execute">
          <p v-if="preview?.errorCode" class="warn">{{ preview.errorCode==='OUTCOME_UNKNOWN'?'结果未知，需人工核账':preview.errorCode }}</p>
          <small v-if="!source" class="muted">选择原片后可生成修图方案</small>
          <button v-else-if="!currentModel?.available" @click="picker=true">更换不可用模型</button>
          <button v-else-if="!plan || dirty" class="primary" :disabled="busy" @click="run(()=>{goal=goal.trim() || '调整光色';return propose()})">{{ plan?'另存为新版本':'生成方案' }}</button>
          <button v-else-if="preview?.state!=='succeeded'" class="primary" :disabled="busy || active" @click="run(()=>start('preview'))">{{ active?'查看任务进度':preview?'重试单张':plan.modelKey==='midjourney'?'确认并等待手动导入':'确认并试修一张' }}</button>
          <button v-else-if="group.length && completed<group.length+1" class="primary" :disabled="busy || active" @click="run(()=>start('batch'))">{{ active?'同组处理中':'定稿并处理同组 '+group.length+' 张' }}</button>
          <button v-else class="primary" @click="id ? panel='deliver' : run(()=>download(asset(preview!.resultAssetId!)))">{{ id?'选择交付版本':'下载试修成片' }}</button>
        </div>
      </aside>
    </template>
  </section>
</template>
<style scoped>
.lab { --edge:#25313d; --cyan:#65edee; --muted:#90a4b9; display:grid; grid-template-columns:minmax(0,1fr) clamp(330px,26vw,415px); min-height:0; min-width:0; position:relative; color:#e4edf5; background:#0b1017; font:14px/1.5 system-ui,sans-serif }
.lab * { box-sizing:border-box }
button,select,textarea,input { font:inherit; color:inherit }
button { border:1px solid transparent; display:inline-flex; align-items:center; justify-content:center; gap:7px; padding:7px 10px; background:transparent; border-radius:7px; cursor:pointer; white-space:nowrap; font-size:13px }
button:hover:not(:disabled),button.on { background:#1c323f; color:var(--cyan) }
button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible { outline:2px solid var(--cyan) }
button:disabled { opacity:.4; cursor:default }
button.primary { background:linear-gradient(105deg,#71f4dc,#55dce9); color:#071b22; font-weight:650; padding:10px 17px; box-shadow:0 2px 22px #50e0ff12 }
button.primary:hover:not(:disabled) { color:#071b22; background:#a8fff7 }
input[type=checkbox] { width:15px; height:15px; flex:none; margin:0 }
input[type=checkbox],progress { accent-color:var(--cyan) }
input[type=file] { max-width:100% }
input[type=text],select,textarea { display:block; width:100%; min-width:0; border:1px solid var(--edge); border-radius:7px; background:#0a1119; padding:8px; margin:5px 0 }
textarea { resize:vertical; min-height:60px }
small,.muted,.auto { color:var(--muted); font-size:12px }
small { display:block }
p { margin:6px 0; overflow-wrap:anywhere }
summary { cursor:pointer; color:#b9c9d9; font-size:13px; padding:6px 0 }
.spacer { flex:1 }
.workspace { display:flex; flex-direction:column; min-width:0; min-height:0; background:#0c121b }
.tools,.stripTitle,.strip,.version,.row,.compare,.tabs,.steps,.chips,.composer,.auto { display:flex; align-items:center; gap:8px }
.tools,.stripTitle,.strip,.version,.compare { padding:8px 16px }
.tools { border-bottom:1px solid var(--edge); gap:3px; flex-wrap:wrap }
.tools button { padding:6px 8px }
.actions textarea { line-height:1.6 }
.project-name { max-width:150px; font-size:13px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; margin-right:10px }
@media(max-width:1300px){.project-name { flex-basis:100%; max-width:100%; padding:2px 0 6px }}
.modes { display:flex; background:#080d13; border-radius:8px; padding:3px }
.stage { flex:1; min-height:0; position:relative; background:#171819; isolation:isolate }
.stage.vacant { display:grid; place-items:center; overflow:auto; background:radial-gradient(ellipse at 50% 43%,#10344b88,transparent 54%),radial-gradient(#293b4c 0.75px,transparent .95px) center / 22px 22px,#080e16 }
.stage.drag { outline:2px dashed var(--cyan); outline-offset:-10px }
.edge { position:absolute; width:18px; height:18px; border:solid #508295; border-width:1px 0 0 1px; top:23px; left:23px }
.tr,.br { left:auto;right:23px; transform:rotate(90deg) }
.bl,.br { top:auto;bottom:23px; transform:rotate(-90deg) }
.br { transform:rotate(180deg) }
.readout,.meter { position:absolute; font:10px monospace; letter-spacing:2px; color:#7395a8 }
.readout { left:48px; top:20px }
.meter { bottom:20px;right:48px }
.initial { text-align:center; padding:34px 8px }
.optic { width:clamp(112px,20vh,205px); aspect-ratio:1; display:grid;place-items:center;position:relative; margin:0 auto 20px; color:#7cf4ff; filter:drop-shadow(0 0 18px #3ddcef66); background:radial-gradient(circle,#35e8fd18 0 37%,transparent 39%);border-radius:50% }
.optic svg:first-child { fill:none;stroke:#5ed5ec;position:absolute; inset:0;width:100%;opacity:.78 }
.initial h2 { font-size:clamp(19px,2vw,26px); letter-spacing:1px; margin:0 }
.initial p { font-size:13px; color:#90a6bb; margin:9px 0 22px }
.initial button+button { margin-left:10px; background:#0e1925; border-color:#2a3b4c; padding:10px 15px }
.viewport,.overlay,.defs { position:absolute;inset:0 }
.viewport { overflow:auto; overscroll-behavior:contain }
.frame { position:relative }
.frame :deep(img) { display:block; width:100%; height:100%; object-fit:contain }
.divider { position:absolute;top:0;bottom:0;width:1px;background:white;box-shadow:0 0 4px #111 }
.compare input { flex:1;accent-color:var(--cyan) }
.stripTitle,.version { border-top:1px solid var(--edge);font-size:13px }
.stripTitle { padding-block:5px }
.strip { overflow-x:auto; gap:12px; padding-top:1px; min-height:82px }
.tile { display:grid;gap:3px; text-align:center; font-size:12px }
.tile :deep(img),.slot,.tile button { width:86px;height:60px; display:block;object-fit:cover;border-radius:6px;background:#1a2330 }
.slot { border:1px dashed #54677a; display:grid; flex-shrink:0; color:var(--cyan) }
.tile button { padding:0; border:0 }
.tile button.picked { outline:2px solid var(--cyan); outline-offset:-2px }
.version { color:#a6bacd;white-space:nowrap;padding-block:4px }
.version select { max-width:64%; margin-left:auto; padding:5px }
.inspector { background:#101823;display:flex; flex-direction:column; min-height:0; min-width:0; border-left:1px solid var(--edge) }
.model,.execute { padding:13px 16px;position:relative; background:#101924 }
.execute { border-top:1px solid var(--edge) }
.execute button,.chooser { width:100%; border-color:#304355 }
.chooser { justify-content:flex-start; padding:11px 13px;background:#152434;color:#e2feff }
.chooser svg,.intro strong {color:var(--cyan)}
.chooser small,.choices small { margin-left:auto }
.choices {position:absolute;z-index:4;left:16px;right:16px;top:60px;padding:6px;border:1px solid #406175;border-radius:10px;background:#11202e;box-shadow:0 18px 50px #0008}
.choices { max-height:60vh; overflow:auto }
.choices button { width:100%; justify-content:flex-start;padding:10px;white-space:normal;text-align:left }
.tabs { padding:0 12px; border-bottom:1px solid var(--edge); gap:4px }
.tabs button {flex:1; padding:11px 6px;border-radius:0;color:#9eb0c3 }
.tabs button.on {border-bottom:2px solid var(--cyan);background:none;color:var(--cyan)}
.actions { overflow:auto; padding:14px 16px; flex:1;min-height:0;scrollbar-width:thin;scrollbar-color:#324654 transparent;display:flex;flex-direction:column;gap:14px }
.actions>* { flex-shrink:0 }
.steps {justify-content:space-between; color:#8ba5bd;font:12px monospace }
.steps span { border-bottom:2px solid #2a3949; flex:1; padding:3px 0 7px;white-space:nowrap }
.steps .done {color:var(--cyan);border-color:#42d3d4}
.chat { flex:1 0 auto;display:flex;flex-direction:column;gap:10px }
.thread { flex:1; min-height:112px;max-height:clamp(145px,24vh,340px);overflow:auto;scrollbar-width:thin }
.thread>p,article {padding:11px 13px;border-radius:4px 12px 12px;background:#192736;margin-bottom:8px;font-size:13px;line-height:1.65 }
.intro { padding:0; background:none; color:#a7bed2; margin-bottom:12px }
.intro strong { font-size:14px }
.thread .mine { margin-left:12%; background:#154458;border-radius:13px 4px 13px 13px }
.intro small {float:right}
.chips { flex-wrap:wrap;gap:5px }
.chips button { font-size:12px; padding:5px 10px; border:1px solid #314657; color:#bfd2e1; border-radius:20px }
.composer { align-items:flex-end; border-radius:12px; padding:10px; background:#0b131c; border:1px solid #314758 }
.composer:focus-within {border-color:#56cadd}
.composer textarea {border:0;resize:none;padding:2px;margin:0;outline:0;min-height:58px}
.composer button {padding:10px}
.editing {min-width:0;border:0;border-top:1px solid var(--edge);margin:0;padding:10px 0 0}
.row {justify-content:space-between}
.row button {padding-inline:0}
.ref-action { width:100%; justify-content:flex-start; gap:12px; text-align:left; padding:10px 12px; background:#142531; border:1px dashed #41606d; color:var(--cyan) }
.ref-action small { margin-top:2px; color:#aac0ce; font-size:11px }
.editing summary {cursor:pointer; color:#bacee0; font-size:13px}
.editing p {font-size:12px;color:#bacee0}
.warn {color:#ffb586;font-size:13px}
.notice {position:absolute;z-index:7;top:66px;left:15px;max-width:65%;padding:8px 14px;background:#263542;color:white;border:1px solid #608091;border-radius:10px;overflow-wrap:anywhere}
.loading {margin:auto}
@media(max-width:760px){.lab {display:block;overflow:auto}.workspace {min-height:65vh}.stage {min-height:360px}.inspector {min-height:670px}.thread {max-height:320px}.version {flex-wrap:wrap}.tools,.stripTitle {padding-inline:8px}.tools button {font-size:12px;padding-inline:5px}.notice {position:fixed;top:70px}}
</style>
