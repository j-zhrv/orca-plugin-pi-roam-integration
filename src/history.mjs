import { createHash } from 'node:crypto'

const limit = 50
const validId = id => typeof id === 'string' && /^[\w-]{1,200}$/.test(id)

export function historyKey(space) {
  // Keep the v0.1 key so a single saved session needs no separate migration.
  return 'session-' + createHash('sha256').update(JSON.stringify([space.id, space.path])).digest('hex').slice(0, 32)
}

function titleOf(text) {
  if (typeof text !== 'string' || text.startsWith('Orca · ') || text === 'Pi Roam') return ''
  return text.replace(/[\s\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 120)
}

export async function history(storage, key) {
  const saved = await storage.get(key)
  if (validId(saved)) return [{ id: saved, at: 0, title: '' }]
  if (!Array.isArray(saved)) return []
  const seen = new Set()
  const rows = []
  for (const row of saved) {
    if (!validId(row?.id) || seen.has(row.id)) continue
    seen.add(row.id)
    const at = Number.isSafeInteger(row.at) && row.at > 0 && row.at < 8640000000000000 ? row.at : 0
    rows.push({ id: row.id, at, title: titleOf(row.title) })
    if (rows.length === limit) break
  }
  return rows
}

export function remember(rows, id, requested) {
  if (!validId(id)) throw new Error('Invalid Pi Roam session.')
  const title = rows.find(row => row.id === id)?.title || ''
  // Pi replaces archived or deleted sessions. Drop only the one it replaced.
  return [{ id, title, at: Date.now() }, ...rows.filter(row => row.id !== id && row.id !== requested)].slice(0, limit)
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

// Ask one matching Pi tab for names of known sessions only. No messages or other
// folders' rows are requested. A hidden rail may only expose the current title.
export async function inspectChats(cli, tabs, origin, rows, busy = new Map()) {
  if (!rows.length) return
  const matches = tabs.filter(t => t.browserPageId && !t.loadError && isCodingUrl(t.url, origin))
  const current = matches.find(t => isSession(t.url, origin, rows[0].id))
  if (current && busy.has(current.browserPageId)) {
    return { state: busy.get(current.browserPageId), waitingPage: current.browserPageId }
  }
  const tab = current || matches.find(t => !busy.has(t.browserPageId) &&
    rows.some(row => isSession(t.url, origin, row.id)))
  if (!tab) return { state: 'idle' }
  const ids = rows.map(row => row.id).filter(validId).join(' ')
  if (ids.length > 5600) return
  const expression = "JSON.stringify({out:document.documentElement.hasAttribute('data-pi-roam-signed-out')," +
    "active:!!document.querySelector('[data-coding-session]'),ru:navigator.language.startsWith('ru'),titles:'" + ids + "'.split(' ').map(id=>" +
    "document.querySelector('[data-coding-row='+CSS.escape(id)+'] [data-coding-row-name]')?.textContent || " +
    "(document.querySelector('[data-coding-session='+CSS.escape(id)+']') && " +
    "document.querySelector('[data-coding-title=session]')?.textContent))})"
  try {
    const { result } = await cli(['eval', '--page', tab.browserPageId, '--expect-url', tab.url, '--expression', expression])
    const { titles, active, out, ru } = JSON.parse(result)
    if (!Array.isArray(titles) || titles.length !== rows.length) return
    if (active && !out) rows.forEach((row, index) => { row.title = titleOf(titles[index]) || row.title })
    return { state: current && out ? 'login' : current && active ? 'ready' : 'idle', language: ru ? 'ru' : 'en' }
  } catch { /* Missing or closed tabs still have their saved history. */ }
}
