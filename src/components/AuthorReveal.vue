<script setup lang="ts">
import { ref, watch } from 'vue'
import { authorReveal } from '../utils/authorReveal'

const stage = ref<HTMLElement>()
const card = ref<HTMLElement>()
const landed = ref(false)

watch(stage, (element, _, cleanup) => {
  const reveal = authorReveal.value
  if (!element || !card.value || !reveal) return
  landed.value = false
  const { origin } = reveal
  const scale = Math.min(
    Math.max(1.08, 560 / origin.width),
    innerWidth * .86 / origin.width,
    innerHeight * .66 / origin.height
  )
  const dx = (innerWidth - origin.width) / 2 - origin.left
  const dy = (innerHeight - origin.height) / 2 - origin.top
  element.animate([
    { transform: 'translate(0, 0) scale(1)' },
    { transform: `translate(${dx}px, ${dy}px) scale(${scale})` }
  ], { duration: 480, easing: 'cubic-bezier(.18,.8,.2,1)', fill: 'both' })
  const flip = card.value.animate([
    { transform: 'rotateY(0deg)' },
    { transform: 'rotateY(720deg)' }
  ], { delay: 180, duration: 940, easing: 'cubic-bezier(.44,.03,.19,1)', fill: 'both' })
  let active = true
  cleanup(() => { active = false })
  void flip.finished.then(() => { if (active) landed.value = true }, () => {})
}, { flush: 'post' })

watch(() => [landed.value, authorReveal.value?.ready], ([finished, ready]) => {
  if (finished && ready) authorReveal.value = null
})
</script>

<template>
  <Teleport to="body">
    <Transition name="author-reveal">
      <div v-if="authorReveal" class="reveal-screen" role="status">
        <div ref="stage" class="reveal-stage" :style="{
          left: authorReveal.origin.left + 'px', top: authorReveal.origin.top + 'px',
          width: authorReveal.origin.width + 'px', height: authorReveal.origin.height + 'px',
          '--image-fit': authorReveal.fit, '--image-position': authorReveal.position
        }">
          <div ref="card" class="reveal-card">
            <img :src="authorReveal.image" alt="" />
            <div class="reveal-back" aria-hidden="true"><b>拍</b></div>
          </div>
        </div>
        <span class="reveal-caption">正在打开{{ authorReveal.work.photographerName }}的主页</span>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.reveal-screen { position: fixed; inset: 0; z-index: 1100; background: #080d14; }
.reveal-stage { position: absolute; perspective: 1000px; }
.reveal-card { position: relative; width: 100%; height: 100%; transform-style: preserve-3d; }
.reveal-card img { object-fit: var(--image-fit, cover); object-position: var(--image-position, center); }
.reveal-card img, .reveal-back {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 1px solid #e7b4a277;
  border-radius: 15px;
  background: #151c24;
  box-shadow: 0 14px 44px #0007;
  backface-visibility: hidden;
}
.reveal-back {
  display: grid;
  place-items: center;
  transform: rotateY(180deg);
  background: radial-gradient(ellipse at 30% 20%, #3b2c30, #111b25 76%);
}
.reveal-back::before { content: ''; position: absolute; inset: 7%; border: 1px solid #f4a88965; border-radius: 9px; }
.reveal-back b { color: #ffb69a; font: 500 clamp(24px, 6vw, 48px)/1 var(--display, serif); }
.reveal-caption {
  position: absolute;
  inset: auto 16px max(18px, 6vh);
  color: #e9e1de;
  text-align: center;
  font-size: 13px;
  letter-spacing: .05em;
}
.author-reveal-enter-active, .author-reveal-leave-active { transition: opacity .2s ease; }
.author-reveal-enter-from, .author-reveal-leave-to { opacity: 0; }
</style>
