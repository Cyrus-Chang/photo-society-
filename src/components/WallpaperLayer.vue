<script setup lang="ts">
import { computed } from 'vue'
import type { PublishedWallpaper } from '../types'
import { wallpaperStyle, type WallpaperChoice } from '../utils/personalize'

const props = defineProps<{ wallpaper: WallpaperChoice | PublishedWallpaper }>()
const style = computed(() => wallpaperStyle(props.wallpaper))
</script>

<template>
  <div v-if="style" class="ps-wallpaper" aria-hidden="true">
    <div class="ps-wallpaper-media" :style="style" />
    <div class="ps-wallpaper-veil" />
  </div>
</template>

<style scoped>
.ps-wallpaper {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}
.ps-wallpaper-media {
  position: absolute;
  inset: -2%;
  background-position: center;
  background-size: cover;
  background-repeat: no-repeat;
  filter: saturate(.92);
  transform: scale(1.01);
}
.ps-wallpaper-veil {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(115% 80% at 50% 0%, rgba(5, 8, 12, .30), rgba(5, 8, 12, .62) 58%, rgba(4, 6, 9, .82) 100%),
    linear-gradient(180deg, rgba(7, 10, 14, .35), rgba(7, 10, 14, .55));
}
@media (prefers-reduced-motion: reduce) {
  .ps-wallpaper-media { transform: none; }
}
</style>
