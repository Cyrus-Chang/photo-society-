<script setup lang="ts">
import { ArrowLeft } from 'lucide-vue-next'
import AgentMatch from '../components/AgentMatch.vue'
</script>

<template>
  <div class="match-page">
    <header class="match-head">
      <RouterLink class="match-back" to="/discover"><ArrowLeft :size="15" />回到约拍</RouterLink>
      <span class="match-eyebrow">AI MATCH / 2026</span>
      <h1>从一句话，<em>约到你想拍的现场。</em></h1>
      <p>先用城市、日期或风格找作品。接着可以改条件、查路线，或确认套餐和交付细节。</p>
    </header>

    <AgentMatch />
  </div>
</template>
