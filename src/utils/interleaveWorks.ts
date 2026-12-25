import type { WorkCard } from '../types'

export function interleaveWorks(works: WorkCard[]): WorkCard[] {
  const byPhotographer = new Map<string, WorkCard[]>()
  for (const work of works) {
    const id = work.photographerId || work.id
    const group = byPhotographer.get(id)
    if (group) group.push(work)
    else byPhotographer.set(id, [work])
  }

  const groups = [...byPhotographer.values()].map(works => ({ works, next: 0 }))
  if (groups.length < 2) return works

  const largestGroup = groups.reduce((size, group) => Math.max(size, group.works.length), 0)
  const maxRun = Math.ceil(largestGroup / (works.length - largestGroup + 1))
  const result: WorkCard[] = []
  let previous: (typeof groups)[number] | undefined

  while (result.length < works.length) {
    const remaining = works.length - result.length
    let next: (typeof groups)[number] | undefined
    for (const group of groups) {
      const remainingInGroup = group.works.length - group.next
      if (!remainingInGroup) continue
      // If this author's quota won't fit after one more divider, use a work now.
      if (remainingInGroup > (remaining - remainingInGroup) * maxRun) {
        next = group
        break
      }
      if (group !== previous && (!next || group.next / group.works.length < next.next / next.works.length)) {
        next = group
      }
    }
    if (!next) break
    result.push(next.works[next.next++])
    previous = next
  }
  return result
}
