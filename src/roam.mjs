import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { request } from './channel.mjs'

const companion = fileURLToPath(new URL('../roam', import.meta.url))
const offline = ['ENOENT', 'ECONNREFUSED']

async function channel(pi, send) {
  const { data } = JSON.parse(await pi(['paths', '--json']))
  if (!data || typeof data !== 'string') throw new Error('Upgrade the Pi Roam CLI to 1.12 or later.')
  const status = () => send(data, { kind: 'status' }).catch(error => {
    if (!offline.includes(error.code)) throw error
    return { kind: 'offline' }
  })
  return { data, status }
}

// Looking at history must never start Pi, install anything or issue an owner link.
export async function runningOrigin(pi, send = request) {
  const { status } = await channel(pi, send)
  const state = await status()
  return state.kind === 'running' ? originOf(state) : null
}

function originOf(state) {
  if (state.kind !== 'running' || !Number.isInteger(state.port) || state.port < 1 || state.port > 65535) {
    throw new Error('Pi Roam is not ready. Check pi-roam status.')
  }
  return 'http://127.0.0.1:' + state.port
}

export async function connect(pi, progress, send = request) {
  const { data, status } = await channel(pi, send)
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
  const origin = originOf(state)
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
      let answer = await open()
      if (answer.kind === 'unknown') {
        const { plugins } = JSON.parse(await pi(['plugin', 'list', '--json']))
        const installed = plugins.find(p => p.name === 'local.orca')
        if (installed) throw new Error('Check local.orca in Pi Roam → Plugins (' + installed.state + ')')
        await progress('Setting up')
        try {
          await pi(['plugin', 'install', companion, '--yes'])
        } catch {
          throw new Error('Could not install local.orca. Check Pi Roam → Plugins and the server log.')
        }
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
