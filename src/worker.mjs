import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { tools } from './cli.mjs'
import { connect } from './roam.mjs'

export function isSession(address, origin, id) {
  try {
    const url = new URL(address)
    if (url.origin !== origin || url.username || url.password) return false
    // Pi resolves /at/w/<id> into /w/<parent>/.../<id> on arrival.
    const path = url.pathname.split('/-/')[0].replace(/\/$/, '')
    return (path.startsWith('/w/') || path.startsWith('/at/w/')) && path.endsWith('/' + id)
  } catch { return false }
}

function workspaceSelector({ id, kind, path }) {
  // workspace.list can return a complete CLI selector, including for folder-backed projects.
  if (/^(identity|folder|id):/.test(id)) return id
  return kind === 'folder' ? 'path:' + path : 'id:' + id
}

export async function openSession(orca, fresh, progress, getTools = tools, getServer = connect) {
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
  const { orca: cli, pi } = await getTools()
  const selector = workspaceSelector(space)
  const scope = ['--worktree', selector]
  // Resolve the target before making any changes in Pi.
  const { tabs } = await cli(['tab', 'list', ...scope])
  const key = 'session-' + createHash('sha256').update(JSON.stringify([space.id, space.path])).digest('hex').slice(0, 32)
  const saved = fresh ? null : await orca.storage.get(key)
  const server = await getServer(pi, progress)
  const id = await server.open(space.path, typeof saved === 'string' ? saved : undefined)
  // Persist before showing the tab so a failed launch can be retried without creating a second session.
  if (id !== saved) await orca.storage.set(key, id)
  const url = server.origin + '/at/w/' + id + '?app=pi.coding.app'
  const match = tabs.find(tab => tab.browserPageId && isSession(tab.url, server.origin, id))
  if (match) {
    try {
      await cli(['tab', 'switch', ...scope, '--page', match.browserPageId, '--focus'])
      if (match.loadError) await cli(['reload', ...scope, '--page', match.browserPageId, '--expect-url', match.url])
      return
    } catch (error) {
      if (error.code !== 'browser_tab_not_found') throw error
    }
  }
  await cli(['tab', 'create', ...scope, '--url', url, '--focus'])
}

export function register(orca, open = openSession) {
  const status = (text, tone, tooltip) => orca.host.call('statusBar.update', {
    id: 'roam', text: 'π ' + text, tone, tooltip: tooltip.slice(0, 256)
  })
  let pending
  for (const command of ['open', 'new']) {
    orca.commands.register(command, () => {
      if (pending) return 'Pi Roam is already opening.'
      const progress = text => status(text + '…', 'accent', 'Opening Pi Roam in this workspace')
      pending = (async () => {
        try {
          await progress('Opening')
          await open(orca, command === 'new', progress)
          await status('Pi Roam', 'success', 'Opened · If signed out, run pi-roam login --link and paste the link in Orca’s browser.')
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Could not open Pi Roam'
          await status('Error', 'danger', message)
          return 'Pi Roam: ' + message
        } finally {
          pending = undefined
        }
      })()
      // The first Pi build can outlive a palette command. The status item keeps this worker alive.
      let timer
      const slow = new Promise(resolve => {
        timer = setTimeout(() => resolve('Opening Pi Roam… See the status bar for progress.'), 2500)
      })
      return Promise.race([pending, slow]).finally(() => clearTimeout(timer))
    })
  }
}

export default function activate(orca) {
  register(orca)
}
