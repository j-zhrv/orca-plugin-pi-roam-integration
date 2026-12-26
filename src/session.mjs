import { createHash } from 'node:crypto'

const validId = id => typeof id === 'string' && /^[\w-]{1,200}$/.test(id)

export function sessionKey(space) {
  // Keep the same workspace key across upgrades.
  return 'session-' + createHash('sha256').update(JSON.stringify([space.id, space.path])).digest('hex').slice(0, 32)
}

export function lastSession(saved) {
  // v0.2 stored the most recently opened chat first. v0.1 used just the ID.
  if (Array.isArray(saved)) return saved.find(row => validId(row?.id))?.id
  return validId(saved) ? saved : undefined
}

export function isSession(address, origin, id) {
  try {
    const url = new URL(address)
    if (url.origin !== origin || url.username || url.password) return false
    const path = url.pathname.split('/-/')[0].replace(/\/$/, '')
    return (path.startsWith('/w/') || path.startsWith('/at/w/')) && path.endsWith('/' + id)
  } catch { return false }
}

export function isCodingUrl(url, origin) {
  return typeof url === 'string' && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin) &&
    url.startsWith(origin + '/') && /^\/(?:at\/w|w(?:\/[\w-]+)*)\/[\w-]+\?app=pi\.coding\.app$/.test(url.slice(origin.length))
}
