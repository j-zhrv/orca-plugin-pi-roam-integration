// Pi Roam 1.12 local control protocol. A single line of JSON in each direction.
// Windows pipes require proof from the server before we send any workspace data.
import { createConnection } from 'node:net'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import { tmpdir } from 'node:os'

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

export function windowsChannel(data, key) {
  const name = digest(win32.join(data, 'server.sock').toLowerCase()).slice(0, 32)
  const nonce = randomBytes(16).toString('hex')
  const expected = createHmac('sha256', key).update('pi-roam-channel-v1\0').update(nonce).digest('hex')
  return {
    path: '\\\\.\\pipe\\pi-roam-' + name,
    nonce,
    verify(line) {
      const proof = Buffer.from(line)
      return proof.length === expected.length && timingSafeEqual(proof, Buffer.from(expected))
    }
  }
}

async function channel(data) {
  if (process.platform === 'win32') {
    return windowsChannel(data, await readFile(join(data, 'server.key'), 'utf8'))
  }
  const path = join(data, 'server.sock')
  const mac = process.platform === 'darwin'
  if (Buffer.byteLength(path) <= (mac ? 103 : 108)) return { path }
  const runtime = mac ? tmpdir() : process.env.XDG_RUNTIME_DIR
  if (!runtime) throw new Error('Pi Roam socket path is too long')
  const link = join(runtime, 'pi', digest(data).slice(0, 16))
  if (await realpath(link) !== await realpath(data)) throw new Error('Unexpected Pi Roam socket directory')
  return { path: join(link, 'server.sock') }
}

export async function request(data, message) {
  const endpoint = await channel(data)
  return new Promise((resolve, reject) => {
    const socket = createConnection(endpoint.path)
    let verifying = !!endpoint.verify
    const send = () => socket.write(JSON.stringify(message) + '\n')
    const fail = error => { socket.destroy(); reject(error) }
    socket.setEncoding('utf8')
    // A busy Pi can stall for several seconds. Wait on the original request:
    // replaying orca-open after a timeout could create a second session.
    const login = message.name === 'owner-link'
    socket.setTimeout(login ? 12000 : 45000, () => fail(new Error(login
      ? 'Pi Roam sign-in timed out.'
      : 'Pi Roam did not respond within 45 seconds. Check pi-roam status, then retry Alt+P.')))
    socket.once('error', fail)
    socket.once('end', () => fail(new Error('Pi Roam closed the connection')))
    socket.once('connect', () => verifying ? socket.write(endpoint.nonce + '\n') : send())
    let buffer = ''
    socket.on('data', chunk => {
      buffer += chunk
      if (buffer.length > 65536) return fail(new Error('Oversized Pi Roam response'))
      if (!buffer.includes('\n')) return
      const [line] = buffer.split('\n')
      buffer = ''
      if (verifying) {
        if (!endpoint.verify(line)) return fail(new Error('Pi Roam server verification failed'))
        verifying = false
        return send()
      }
      socket.destroy()
      try { resolve(JSON.parse(line)) }
      catch { reject(new Error('Invalid Pi Roam response')) }
    })
  })
}
