import { installCompanion } from './companion.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { request } from './channel.mjs'

const starting = new Map()
const prepared = new Map()
const offline = ['ENOENT', 'ECONNREFUSED']

// Share startup and companion installation per Pi data directory. Each
// workspace still sends its own orca-open command with its own folder.
async function start(pi, data, progress, send) {
  const status = () => send(data, { kind: 'status' }).catch(error => {
    if (!offline.includes(error.code)) throw error
    return { kind: 'offline' }
  })
  let state = await status()
  if (state.kind === 'offline') {
    await progress('Starting')
    await pi(['start', '--host', '127.0.0.1'])
    state = await status()
  }
  for (let n = 0; state.kind === 'starting' && n < 100; n++) {
    await delay(250)
    state = await status()
  }
  if (state.kind !== 'running' || !Number.isInteger(state.port) || state.port < 1 || state.port > 65535) {
    throw new Error('Pi Roam is not ready. Check pi-roam status.')
  }
  return 'http://127.0.0.1:' + state.port
}

function prepare(pi, data, progress, repairOnly) {
  const task = installCompanion(pi, data, progress, repairOnly).catch(error => {
    prepared.delete(data)
    throw error
  })
  prepared.set(data, task)
  return task
}

export async function connect(pi, progress, send = request) {
  const { data } = JSON.parse(await pi(['paths', '--json']))
  if (!data || typeof data !== 'string') throw new Error('Upgrade the Pi Roam CLI to 1.12 or later.')
  if (!starting.has(data)) {
    starting.set(data, start(pi, data, progress, send).finally(() => starting.delete(data)))
  }
  const origin = await starting.get(data)
  return {
    origin,
    async ownerLink() {
      const answer = await send(data, { kind: 'command', name: 'owner-link' })
      const prefix = origin + '/_pi-roam/sign-in/owner/#'
      const link = answer.value
      if (answer.kind !== 'answer' || typeof link !== 'string' || !link.startsWith(prefix) ||
          !/^[A-Za-z0-9_-]{43}$/.test(link.slice(prefix.length))) {
        throw new Error('Pi Roam did not return a local sign-in link.')
      }
      return link
    },
    async open(folder, resume) {
      const open = () => send(data, { kind: 'command', name: 'orca-open', args: { folder, resume } })
      // A deleted source can keep serving from memory until Pi next starts.
      const checked = prepared.get(data) ?? prepare(pi, data, progress, true)
      await checked
      let answer = await open()
      if (answer.kind === 'unknown') {
        // A different workspace may already have acted on the same missing command.
        if (prepared.get(data) === checked) prepare(pi, data, progress, false)
        await prepared.get(data)
        answer = await open()
      }
      const session = answer.value?.session
      if (answer.kind !== 'answer' || typeof session !== 'string' || !/^[\w-]{1,200}$/.test(session)) {
        throw new Error('Cannot open this folder. Check This device and local.orca in Pi Roam.')
      }
      return session
    }
  }
}
