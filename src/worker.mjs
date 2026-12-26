import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { tools } from './cli.mjs'
import { connect, runningOrigin } from './roam.mjs'
import { offerSignIn } from './sign-in.mjs'
import { history, historyKey, isSession, inspectChats, remember } from './history.mjs'
export { isSession }

function workspaceSelector({ id, kind, path }) {
  // workspace.list can return a complete CLI selector, including for folder-backed projects.
  if (/^(identity|folder|id):/.test(id)) return id
  return kind === 'folder' ? 'path:' + path : 'id:' + id
}

async function workspace(orca) {
  const context = await orca.host.call('workspace.readContext')
  if (!context?.workspaceId) throw new Error('Select an Orca workspace first.')
  const { workspaces } = await orca.host.call('workspace.list')
  const space = workspaces.find(w => w.id === context.workspaceId)
  if (!space || (space.hostId && space.hostId !== 'local') || !isAbsolute(space.path)) {
    throw new Error('Select a local worktree or folder. Remote workspaces are not supported.')
  }
  if (!await stat(space.path).then(s => s.isDirectory(), () => false)) {
    throw new Error('Workspace folder is unavailable.')
  }
  return { space, key: historyKey(space), name: context.displayName || space.name, scope: ['--worktree', workspaceSelector(space)] }
}

export async function openSession(orca, fresh, progress, getTools = tools, getServer = connect, options = {}) {
  const { space, key, scope } = await workspace(orca)
  const { selection, busy } = options
  if (selection && selection.key !== key) throw new Error('Workspace changed. Refresh Pi Roam history.')
  const rows = await history(orca.storage, key)
  const saved = fresh ? undefined : selection?.id ?? rows[0]?.id
  if (saved !== undefined && !rows.some(row => row.id === saved)) throw new Error('Refresh Pi Roam history.')
  const { orca: cli, pi } = await getTools()
  const { tabs } = await cli(['tab', 'list', ...scope])
  const server = await getServer(pi, progress)
  await inspectChats(cli, tabs, server.origin, rows, busy)
  const id = await server.open(space.path, saved)
  // Persist before showing the tab so a failed launch can be retried.
  await orca.storage.set(key, remember(rows, id, saved))
  const base = { cli, server, workspaceId: space.id }
  const url = server.origin + '/at/w/' + id + '?app=pi.coding.app'
  const match = tabs.find(tab => tab.browserPageId && isSession(tab.url, server.origin, id))
  if (match) {
    try {
      await cli(['tab', 'switch', ...scope, '--page', match.browserPageId, '--focus'])
      if (match.loadError) await cli(['reload', ...scope, '--page', match.browserPageId, '--expect-url', match.url])
      return { ...base, page: match.browserPageId, url: match.url }
    } catch (error) {
      if (error.code !== 'browser_tab_not_found') throw error
    }
  }
  const { browserPageId: page } = await cli(['tab', 'create', ...scope, '--url', url, '--focus'])
  return { ...base, page, url }
}

const labels = {
  idle: ['Pi Roam', 'Pi Roam', 'neutral'],
  Opening: ['Opening…', 'Открытие…', 'accent'],
  Starting: ['Starting…', 'Запуск…', 'accent'],
  'Setting up': ['Setting up…', 'Настройка…', 'accent'],
  login: ['Sign in', 'Войти', 'warning'],
  signing: ['Signing in…', 'Вход…', 'accent'],
  ready: ['Pi Roam', 'Pi Roam', 'success'],
  error: ['Error', 'Ошибка', 'danger']
}

export function register(orca, open = openSession, signIn = offerSignIn) {
  const watching = new Map()
  let workspaceId, current, pending
  let locale = Intl.DateTimeFormat().resolvedOptions().locale
  let state = 'idle', detail = '', revision = 0
  const changed = () => orca.panels?.post('history.changed', null)
  const status = async (next, message = '') => {
    revision++
    state = next
    detail = message
    const ru = locale.startsWith('ru')
    const [en, translated, tone] = labels[next]
    const hint = next === 'login'
      ? (ru ? 'Войти в Pi Roam в этом профиле (Alt+P)' : 'Sign in to Pi Roam in this profile (Alt+P)')
      : (ru ? 'Открыть чат (Alt+P) · Новый чат (Alt+Shift+P)' : 'Open chat (Alt+P) · New chat (Alt+Shift+P)')
    orca.panels?.post('roam.status', { state, detail })
    await orca.host.call('statusBar.update', {
      id: 'roam', text: 'π ' + (ru ? translated : en), tone, tooltip: (message || hint).slice(0, 256)
    })
  }

  function watch(tab) {
    const { page, cli, server, url } = tab
    const report = (next, message) => {
      if (current === page) void status(next, message).catch(() => {})
    }
    if (watching.has(page)) {
      report(watching.get(page))
      return
    }
    const notify = (next, language) => {
      if (language) locale = language
      watching.set(page, next)
      report(next)
    }
    watching.set(page, 'Opening')
    void signIn(cli, server, page, url, notify).then(result => {
      if (result === 'cancel') report('login')
      else if (result === 'failed' || result === 'unavailable') {
        report('error', 'Retry Alt+P. If signed out, open a fresh pi-roam login --link in this profile.')
      } else {
        report('ready')
        if (result === 'resumed') changed()
      }
    }).catch(() => report('error', 'Retry Alt+P.')).finally(() => watching.delete(page))
  }

  function run(fresh, selection) {
    if (pending) return Promise.resolve('Pi Roam is already opening.')
    current = undefined
    pending = (async () => {
      try {
        await status('Opening')
        const tab = await open(orca, fresh, status, tools, connect, { selection, busy: watching })
        if (tab && workspaceId && tab.workspaceId !== workspaceId) return
        current = tab?.page
        if (current) watch(tab)
        else await status('ready')
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not open Pi Roam'
        await status('error', message)
        return 'Pi Roam: ' + message
      } finally {
        pending = undefined
        changed()
      }
    })()
    return pending
  }

  async function snapshot() {
    const before = revision
    let target
    try { target = await workspace(orca) } catch { return null }
    const { key, name, scope } = target
    const rows = await history(orca.storage, key)
    if (rows.length && !pending) {
      try {
        const { orca: cli, pi } = await tools()
        const origin = await runningOrigin(pi)
        const { tabs } = origin ? await cli(['tab', 'list', ...scope]) : { tabs: [] }
        const titles = rows.map(row => row.title)
        const info = origin ? await inspectChats(cli, tabs, origin, rows, watching) : { state: 'idle' }
        if (before === revision && !pending && info) {
          if (info.waitingPage) current = info.waitingPage
          if (info.language) locale = info.language
          // A newer command may already have promoted another chat. Never overwrite it.
          if (rows.some((row, i) => row.title !== titles[i])) await orca.storage.set(key, rows)
          if (before === revision && state !== 'error' && info.state !== state) await status(info.state)
        }
      } catch { /* Saved chats remain accessible when the server is offline. */ }
    }
    return { key, name, rows, state, detail }
  }

  orca.events?.on('workspace.changed', ({ context }) => {
    if (workspaceId === context?.workspaceId) return
    workspaceId = context?.workspaceId
    current = undefined
    changed()
    const reset = status('idle')
    if (workspaceId) void snapshot().catch(() => {})
    return reset
  })

  orca.panels?.handle('history.get', async ({ language } = {}) => {
    if (typeof language === 'string') locale = language
    return snapshot()
  })
  orca.panels?.handle('history.open', async selection => {
    if (!selection || typeof selection.key !== 'string' || !['open','new','resume'].includes(selection.action) ||
        (selection.action === 'resume' && typeof selection.id !== 'string')) throw new Error('Invalid selection')
    const { key, action, id } = selection
    const message = await run(action === 'new', { key, id: action === 'resume' ? id : undefined })
    return { message: message ?? '' }
  })

  for (const command of ['open', 'new']) {
    orca.commands.register(command, () => {
      let timer
      const slow = new Promise(resolve => {
        timer = setTimeout(() => resolve('Opening Pi Roam… See the status bar for progress.'), 2500)
      })
      return Promise.race([run(command === 'new'), slow]).finally(() => clearTimeout(timer))
    })
  }
}

export default function activate(orca) {
  register(orca)
}
