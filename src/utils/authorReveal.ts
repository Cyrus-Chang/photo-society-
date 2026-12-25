import { shallowRef } from 'vue'
import type { WorkCard } from '../types'

export const authorReveal = shallowRef<{
  work: WorkCard
  image: string
  origin: DOMRect
  fit: string
  position: string
  ready: boolean
} | null>(null)
