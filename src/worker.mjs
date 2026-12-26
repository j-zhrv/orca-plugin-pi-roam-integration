import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { tools } from './cli.mjs'
import { connect } from './roam.mjs'
import { offerSignIn } from './sign-in.mjs'
import { sessionKey, lastSession, isSession } from './session.mjs'

function workspaceSelector({ id, kind, path }) {
  // workspace.list can return a complete CLI selector, including for folder-backed projects.
  if (/^(identity|folder|id):/.test(id)) return id
  return kind === 'folder' ? 'path:' + path : 'id:' + id
}

// Worker context can follow the main window even when a detached project
// has focus. Snapshot the window before starting Pi or publishing progress.
export async function workspace(orca, cli) {
  const { windows } = await cli(['window', 'list']).catch(error => {
    // Older single-window CLIs have no window command.
    if (error.code === 'unknown_command') return { windows: [{ kind: 'main' }] }
    throw error
  })
  const focused = windows.find(w => w.focused) ?? (windows.length === 1 ? windows[0] : null)
  if (!focused) throw new Error('Focus the Orca project window and retry.')
  const detached = focused.kind !== 'main'
  let id, raw
  if (detached) {
    const view = focused.view?.activeWorkspace
    if (!view?.workspaceKey || view.hostId !== 'local') {
      throw new Error('Select a local worktree or folder in this window.')
    }
    raw = view.workspaceKey
    id = raw
  } else {
    id = (await orca.host.call('workspace.readContext'))?.workspaceId
  }
  if (!id) throw new Error('Select an Orca workspace first.')
  const { workspaces } = await orca.host.call('workspace.list')
  let space = workspaces.find(w => w.id === id || (raw && w.id === 'id:' + raw))
  if (!space && raw) {
    // Window views use raw worktree IDs. The plugin host normally uses identity: selectors.
    const { worktree } = await cli(['worktree', 'show', '--worktree', 'id:' + raw])
    if (worktree.id === raw && worktree.hostId === 'local') {
      space = workspaces.find(w => w.id === worktree.address?.worktree && w.path === worktree.path)
    }
  }
  if (!space || (space.hostId && space.hostId !== 'local') || !isAbsolute(space.path)) {
    throw new Error('Select a local worktree or folder. Remote workspaces are not supported.')
  }
  return { space, key: sessionKey(space), scope: ['--worktree', workspaceSelector(space)], detached, raw }
}

export async function openSession(orca, target, fresh, progress, { orca: cli, pi }, getServer = connect) {
  const { space, key, scope } = target
  if (!await stat(space.path).then(s => s.isDirectory(), () => false)) {
    throw new Error('Workspace folder is unavailable.')
  }
  const saved = fresh ? undefined : lastSession(await orca.storage.get(key))
  const { tabs } = await cli(['tab', 'list', ...scope])
  const server = await getServer(pi, progress)
  const id = await server.open(space.path, saved)
  // Persist before showing the tab so a failed launch can be retried.
  await orca.storage.set(key, id)
  const base = { cli, server }
  const url = server.origin + '/at/w/' + id + '?app=pi.coding.app'
  const match = tabs.find(tab => tab.browserPageId &&
    (!target.raw || !tab.worktreeId || tab.worktreeId === target.raw) && isSession(tab.url, server.origin, id))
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
  error: ['Error', 'Ошибка', 'danger']
}

export function register(orca, { getTools = tools, getServer = connect, open = openSession, signIn = offerSignIn } = {}) {
  const pending = new Map()
  const watching = new Map()
  let active, revision = 0
  let locale = Intl.DateTimeFormat().resolvedOptions().locale

  // Orca shares one status item across windows. Only the foreground job may update it.
  async function status(job, next, message = '') {
    job.state = next
    if (active !== job) return
    const ru = locale.startsWith('ru')
    const [en, translated, tone] = labels[next]
    const hint = next === 'login'
      ? (ru ? 'Войти в Pi Roam в этом профиле (Alt+P)' : 'Sign in to Pi Roam in this profile (Alt+P)')
      : (ru ? 'Открыть чат (Alt+P) · Новый чат (Alt+Shift+P)' : 'Open chat (Alt+P) · New chat (Alt+Shift+P)')
    await orca.host.call('statusBar.update', {
      id: 'roam', text: 'π ' + (ru ? translated : en), tone, tooltip: (message || hint).slice(0, 256)
    })
  }

  function watch(job, { page, cli, server, url }) {
    const existing = watching.get(page)
    if (existing) {
      if (active === job) {
        active = existing
        return status(existing, existing.state)
      }
      return
    }
    watching.set(page, job)
    const report = (next, message) => {
      void status(job, next, message).catch(() => {})
    }
    const notify = (next, language) => {
      if (language && active === job) locale = language
      report(next)
    }
    void signIn(cli, server, page, url, notify).then(result => {
      if (result === 'cancel') report('login')
      else if (result === 'failed' || result === 'unavailable') {
        report('error', 'Retry Alt+P. If signed out, open a fresh pi-roam login --link in this profile.')
      } else report('idle')
    }).catch(() => report('error', 'Retry Alt+P.')).finally(() => watching.delete(page))
  }

  async function run(fresh) {
    // Capture the workspace before any status update or tab operation.
    const ticket = ++revision
    const job = {}
    let key
    try {
      const toolbox = await getTools()
      const target = await workspace(orca, toolbox.orca)
      job.detached = target.detached
      job.workspaceId = target.space.id
      const existing = pending.get(target.key)
      if (existing) {
        if (ticket === revision) {
          active = existing
          await status(existing, existing.state)
        }
        return
      }
      key = target.key
      pending.set(key, job)
      if (ticket === revision) active = job
      const progress = next => status(job, next)
      await progress('Opening')
      const tab = await open(orca, target, fresh, progress, toolbox, getServer)
      if (tab?.page) await watch(job, tab)
      else await progress('idle')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not open Pi Roam'
      if (ticket === revision && !key) active = job
      await status(job, 'error', message)
      return 'Pi Roam: ' + message
    } finally {
      if (key) pending.delete(key)
    }
  }

  orca.events?.on('workspace.changed', ({ context }) => {
    const id = context?.workspaceId
    if (active?.workspaceId === id || active?.detached) return
    revision++
    active = [...pending.values(), ...watching.values()].find(job => job.workspaceId === id) || { workspaceId: id }
    return status(active, active.state || 'idle')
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
