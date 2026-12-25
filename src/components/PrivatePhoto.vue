<script setup lang="ts">
import { ref, watch } from 'vue'
import { privateApi } from '../services/retouch'
const props = defineProps<{path:string; alt:string; full?:boolean}>()
const get = privateApi()
const url = ref('')
const failed = ref(false)
watch(() => [props.path, props.full], (_, __, cleanup) => {
  let active = true
  let object = ''
  url.value = ''
  failed.value = false
  cleanup(() => { active = false; if (object) URL.revokeObjectURL(object) })
  get<Blob>(props.path + (props.full ? '' : '?thumb=true')).then(file => {
    if (active) url.value = object = URL.createObjectURL(file)
  }).catch(() => { if (active) failed.value = true })
}, {immediate:true})
</script>
<template>
  <img v-if="url" :src="url" :alt="alt" />
  <span v-else>{{ failed ? '图片不可用' : '加载中…' }}</span>
</template>
