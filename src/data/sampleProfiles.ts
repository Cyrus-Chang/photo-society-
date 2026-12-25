import profiles from './sample-profiles.json'
import availability from './photographer-availability.json'

export function sampleProfile(id: string) {
  if (!Object.prototype.hasOwnProperty.call(profiles, id)) return
  const info = profiles[id as keyof typeof profiles]
  const slot = availability.photographers[id as keyof typeof profiles]
  return {
    ...info, avatar: `/media/avatars/${id}.svg`,
    wallpaper: { kind: 'preset' as const, id: info.cover },
    zodiac: slot.zodiac, mbti: slot.mbti, communication: slot.commStyle,
    location: slot.place, nextSlot: `${slot.day} ${slot.start}–${slot.end}`
  }
}
