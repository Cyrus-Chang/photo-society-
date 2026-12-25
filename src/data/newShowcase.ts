import type { WorkCard } from '../types'
import { makeAvatar } from '../utils/avatar'
import showcase from './showcase-portfolio.json'

const { photographer } = showcase
export const showcaseWorks: WorkCard[] = showcase.works.map(({ image, title, style, story }) => ({
  id: `${photographer.id}-${image}`, imageUrl: `/works/paishe-new/${image}.webp`,
  title, story, styles: [style], photographerId: photographer.id, photographerName: photographer.name,
  photographerAvatar: makeAvatar(photographer.name), shootDate: '', canBook: false, city: '', location: '未标注'
}))
// 首页螺旋墙只放精选封面，发现页和摄影师主页使用完整作品集。
export const wallAdditions = showcaseWorks.filter((_, i) => showcase.wallImages.includes(showcase.works[i].image))
wallAdditions.splice(2, 0, {
  id: 'showcase-yuan', title: '渊', imageUrl: '/works/paishe-new/11.webp',
  styles: ['Cosplay'], photographerId: '', photographerName: '', photographerAvatar: makeAvatar('渊'),
  story: '出镜 Coser · 渊', shootDate: '', canBook: false, city: '', location: '未标注'
})
