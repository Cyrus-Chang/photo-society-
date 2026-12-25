import { computed } from 'vue'
import { makeAvatar } from './avatar'
import { personalize } from './personalize'
import { profile } from './profile'
import { session, sessionAuthEnabled } from './session'

// The seeded browser account's old author ID. This only affects its own
// browser's presentation. Server-side permissions still use the session cookie.
const legacyPortfolioIds = new Map([['cyrus', 'p-cyrus'], ['cyrus_chang', 'p-cyrus']])
export const localPortfolioId = computed(() => {
  if (sessionAuthEnabled || !session.authed || session.orderAccountId) return undefined
  return legacyPortfolioIds.get(session.loginName.toLowerCase())
})

export const localPortfolioProfile = computed(() => ({
  name: session.name,
  avatar: personalize.avatar || makeAvatar(session.name),
  city: profile.city,
  bio: profile.bio.trim(),
  tags: profile.styles,
  devices: profile.device.trim() ? [profile.device.trim()] : []
}))
