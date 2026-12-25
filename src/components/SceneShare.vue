<script setup lang="ts">
import { computed } from 'vue'
import { BarChart3, Info } from 'lucide-vue-next'
import type { PortfolioWork } from '../types'

const props = defineProps<{ works: PortfolioWork[] }>()

const total = computed(() => props.works.length)
const rows = computed(() => {
  const counts = new Map<string, number>()
  for (const work of props.works) {
    for (const style of new Set(work.styles)) counts.set(style, (counts.get(style) ?? 0) + 1)
  }
  return [...counts]
    .map(([name, count]) => ({ name, count, ratio: count / total.value }))
    .sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name))
    .slice(0, 3)
})

const narrow = computed(() => {
  const top = rows.value[0]
  return top && top.ratio > 0.6 ? top : null
})

const ratioText = (ratio: number) => `${Math.round(ratio * 100)}%`
const barWidth = (ratio: number) => `${Math.max(4, ratio * 100)}%`
</script>

<template>
  <section class="sf-scene" aria-live="polite">
    <div class="sf-scene-head">
      <span class="sf-scene-kicker">SCENE COVERAGE / 场景覆盖</span>
      <h2>这位作者都拍些什么场景</h2>
      <p class="sf-scene-lede">
        把作品里的场景标签数一遍，看重心落在哪。偏窄不等于不好——只是先让你心里有数，再决定要不要聊。
      </p>
    </div>

    <template v-if="rows.length">
      <div class="sf-scene-figures">
        <div class="sf-scene-figure">
          <span>作品总数</span>
          <b>{{ total }}</b>
          <small>张（可统计的作品）</small>
        </div>
        <div class="sf-scene-figure">
          <span>Top {{ rows.length }} 场景</span>
          <b>{{ rows.map((row) => row.name).join(' / ') }}</b>
          <small>按张数降序</small>
        </div>
      </div>

      <ul class="sf-scene-list">
        <li v-for="(row, index) in rows" :key="row.name" class="sf-scene-row">
          <span class="sf-scene-rank">{{ String(index + 1).padStart(2, '0') }}</span>
          <span class="sf-scene-name">{{ row.name }}</span>
          <span class="sf-scene-bar"><i :style="{ width: barWidth(row.ratio) }" /></span>
          <span class="sf-scene-count">{{ row.count }} 张</span>
          <span class="sf-scene-ratio">{{ ratioText(row.ratio) }}</span>
        </li>
      </ul>

      <p v-if="narrow" class="sf-scene-narrow">
        <Info :size="14" />
        场景覆盖偏窄：{{ ratioText(narrow.ratio) }} 的作品集中在「{{ narrow.name }}」，其他场景样本较少。
      </p>

      <footer class="sf-scene-foot">
        <span class="sf-scene-source"><BarChart3 :size="13" />数据来源：当前可见作品</span>
        <small class="sf-scene-caliber">每个标签的占比为命中作品数除以可见作品总数。同一件作品可含多个标签。</small>
      </footer>
    </template>

    <div v-else class="sf-scene-empty">
      <p>还没有可统计的作品，等作者上传样张后再看场景分布。</p>
    </div>
  </section>
</template>
