import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { windowsChannel } from '../src/channel.mjs'
import { windowsCommand } from '../src/cli.mjs'
import { connect } from '../src/roam.mjs'
import { offerSignIn } from '../src/sign-in.mjs'
import { openSession, register, isSession } from '../src/worker.mjs'

const origin = 'http://127.0.0.1:37856'

function fixture() {
  const space = { hostId: 'local', id: 'repo::path', path: process.cwd(), kind: 'worktree' }
  const orca = {
    host: { call: async name => name === 'workspace.readContext'
      ? { workspaceId: space.id } : { workspaces: [space] } },
    storage: new Map()
  }
  const calls = [], tabs = [], sessions = []
  const cli = async args => {
    calls.push(args)
    switch (args[1]) {
      case 'list': return { tabs }
      case 'create': {
        const url = args[args.indexOf('--url') + 1].replace('/at/w/', '/w/global/')
        tabs.push({ url, browserPageId: 'page-' + tabs.length })
        return tabs.at(-1)
      }
      case 'switch': return {}
      default: throw new Error('unexpected tab operation')
    }
  }
  const server = {
    origin,
    async open(folder, previous) {
      if (previous) return previous
      sessions.push(folder)
      return 'session-' + sessions.length
    }
  }
  return {
    space, orca, calls, tabs, sessions,
    open: (fresh = false) => openSession(orca, fresh, () => {}, async () => ({ orca: cli }), async () => server)
  }
}

test('Open reuses the resolved tab and reopens after a close. New creates one private session', async () => {
  const f = fixture()
  await f.open()
  await f.open()
  assert.deepEqual(f.calls.at(-1), ['tab','switch','--worktree','id:repo::path','--page','page-0','--focus'])
  f.tabs.length = 0
  await f.open()
  assert.equal(f.sessions.length, 1)
  await f.open(true)
  await f.open()
  assert.equal(f.sessions.length, 2)
  assert.equal(f.tabs.length, 2)
  assert.ok(f.calls.at(-1).includes('page-1'))
  assert.deepEqual([...f.orca.storage.values()], ['session-2'])
})

for (const [kind, id] of [
  ['worktree', 'identity:stable-key'],
  ['folder', 'identity:folder-project-key'],
  ['folder', 'folder:standalone'],
  ['worktree', 'id:repo::path']
]) {
  test('keep the Orca selector for ' + kind + ' ' + id + ' across every tab operation', async () => {
    const f = fixture()
    Object.assign(f.space, { kind, id })
    await f.open()
    await f.open()
    await f.open(true)
    assert.deepEqual(f.calls.map(args => args[1]), ['list', 'create', 'list', 'switch', 'list', 'create'])
    for (const args of f.calls) assert.deepEqual(args.slice(2, 4), ['--worktree', id])
  })
}

test('different workspaces and folders never share a stored session', async () => {
  const f = fixture()
  await f.open()
  f.space.id = 'another'
  f.space.kind = 'folder'
  await f.open()
  assert.equal(f.orca.storage.size, 2)
  assert.deepEqual(f.sessions, [process.cwd(), process.cwd()])
  assert.ok(f.calls.at(-1).includes('path:' + process.cwd()))
})

test('a remote workspace with a matching local path still fails closed', async () => {
  const f = fixture()
  f.space.hostId = 'ssh:other'
  await assert.rejects(f.open(), /local worktree/)
  assert.deepEqual(f.calls, [])
  assert.equal(f.orca.storage.size, 0)
})

test('only a matching local session route can be reused', () => {
  for (const route of ['/at/w/abc?app=pi.coding.app', '/w/root/abc/-/~side/files']) {
    assert.ok(isSession(origin + route, origin, 'abc'))
  }
  for (const url of ['https://host/w/abc', 'about:blank', origin + '/w/abc/other', origin + '/w/abc2',
    origin + '/_pi-roam/sign-in/owner/#abc', origin + '/w/other/-/~thing/abc']) {
    assert.equal(isSession(url, origin, 'abc'), false)
  }
})

test('on first use start locally and install the packaged module exactly once', async () => {
  const calls = []
  let running = false, ready = false
  const pi = async args => {
    calls.push(args)
    if (args[0] === 'paths') return JSON.stringify({data:'test'})
    if (args[0] === 'start') { running = true; return 'ignored' }
    if (args[1] === 'list') return '{"plugins":[]}'
    if (args[1] === 'install') {
      const manifest = JSON.parse(await readFile(join(args[2], 'plugin.json'), 'utf8'))
      assert.equal(manifest.name, 'local.orca')
      ready = true
      return ''
    }
    throw new Error('unexpected invocation')
  }
  const send = async (data, msg) => {
    assert.equal(data, 'test')
    if (!running) throw Object.assign(new Error('offline'), {code: 'ENOENT'})
    if (msg.kind === 'status') return { kind:'running', port:37856 }
    assert.equal(msg.args.folder, '/a folder/код')
    return ready ? {kind:'answer', value:{session:'test-id'}} : {kind:'unknown'}
  }
  for (let i = 0; i < 2; i++) {
    const server = await connect(pi, () => {}, send)
    assert.equal(server.origin, origin)
    assert.equal(await server.open('/a folder/код'), 'test-id')
  }
  assert.deepEqual(calls.filter(a => a[0] === 'start'), [['start','--host','127.0.0.1']])
  assert.equal(calls.filter(a => a[1] === 'install').length, 1)
})

test('respect an intentionally disabled companion', async () => {
  const pi = async args => {
    if (args[0] === 'paths') return '{"data":"test"}'
    assert.equal(args[1], 'list')
    return '{"plugins":[{"name":"local.orca","state":"off"}]}'
  }
  const server = await connect(pi, () => {}, async (_, msg) => msg.kind === 'status'
    ? {kind:'running',port:3456} : {kind:'unknown'})
  await assert.rejects(server.open('/work'), /local.orca.*off/)
})

test('repeated keypresses coalesce while a command is running, then allow retry', async () => {
  const handlers = new Map()
  const api = { host:{call: async () => {}}, commands:{register:(id, fn)=>handlers.set(id, fn)} }
  const calls = []
  register(api, async (_, fresh) => { calls.push(fresh) })
  await Promise.all([handlers.get('open')(), handlers.get('open')()])
  await handlers.get('new')()
  assert.deepEqual(calls, [false,true])
})

test('Windows launcher quotes spaces, rejects shell expansion and refuses invalid pipe proof', () => {
  const cmd = windowsCommand('C:\\Program Files\\pi-roam.cmd', ['paths','--json'])
  assert.match(cmd, /"C:\\Program Files\\pi-roam.cmd"/)
  assert.throws(() => windowsCommand('test.cmd', ['%PATH%']))
  const channel = windowsChannel('C:\\Pi', 'dummy')
  assert.equal(channel.verify('x'.repeat(64)), false)
  assert.equal(channel.verify('invalid'), false)
})

test('an archived session is replaced, not focused, even if the old tab is open', async () => {
  const f = fixture()
  await f.open()
  const calls = []
  await openSession(f.orca, false, () => {}, async () => ({
    orca: async args => { calls.push(args); return {tabs:f.tabs} }
  }), async () => ({ origin, open: async (folder, prior) => {
    assert.equal(prior, 'session-1')
    return 'replacement'
  }}))
  assert.equal(calls.at(-1)[1], 'create')
  assert.deepEqual([...f.orca.storage.values()], ['replacement'])
})

test('a failed tab launch retains the session id for a safe retry', async () => {
  const f = fixture()
  await assert.rejects(openSession(f.orca, false, () => {}, async () => ({
    orca: async args => {
      if (args[1] === 'create') throw new Error('tab unavailable')
      return {tabs:[]}
    }
  }), async () => ({origin,open:async ()=>'saved'})), /tab unavailable/)
  await f.open()
  assert.equal(f.sessions.length,0)
  assert.ok(f.tabs[0].url.includes('/saved?'))
})

const sessionUrl = origin + '/at/w/session-id?app=pi.coding.app'

test('only an owner link for the connected loopback server is accepted', async () => {
  const token = 'a'.repeat(43)
  const good = origin + '/_pi-roam/sign-in/owner/#' + token
  for (const value of [good, good + '?extra', good + '/extra', good.replace('37856', '37857'),
    good.replace('127.0.0.1', 'example.org'), good.replace('owner', 'invite'), null]) {
    const server = await connect(async () => '{"data":"test"}', () => {}, async (_, message) => {
      if (message.kind === 'status') return { kind:'running', port:37856 }
      assert.deepEqual(message, { kind:'command', name:'owner-link' })
      return { kind:'answer', value }
    })
    if (value === good) assert.equal(await server.ownerLink(), good)
    else await assert.rejects(server.ownerLink(), { message:'Pi Roam did not return a local sign-in link.' })
  }
})

test('ignore other pages, origins, credentials, fragments and unrelated queries', async () => {
  let calls = 0
  const cli = async () => { calls++ }
  for (const url of ['https://example.org', sessionUrl + '#other', sessionUrl + '&next=other',
    sessionUrl.replace('127.0.0.1', 'user@127.0.0.1'), origin + '/?app=pi.home.app',
    sessionUrl.replace('37856', '37857'), origin + '/_pi-roam/sign-in/owner/']) {
    await offerSignIn(cli, { origin }, 'page', url)
  }
  await offerSignIn(cli, { origin:'https://example.org' }, 'page', 'https://example.org/at/w/id?app=pi.coding.app')
  await offerSignIn(cli, { origin }, undefined, sessionUrl)
  assert.equal(calls, 0)
})

test('a signed-in tab, cancellation or navigation never requests an owner link', async () => {
  for (const responses of [['skip'], ['offered','cancel'], ['offered','confirm','skip'], ['offered','confirm']]) {
    const server = { origin, ownerLink:async () => { requests++ } }
    let requests = 0
    const cli = async args => {
      assert.equal(args[0], 'eval')
      if (!responses.length) throw new Error('navigated')
      return { result:responses.shift() }
    }
    await offerSignIn(cli, server, 'page', sessionUrl)
    assert.equal(requests, 0)
  }
})

test('confirmed sign-in pins one tab, keeps the link out of argv and resumes the same conversation', async () => {
  for (const url of [sessionUrl, sessionUrl.replace('/at/w/', '/w/root/')]) {
    const calls = []
    const marker = 'private test value'
    const answers = ['offered', 'confirm', 'ready']
    const cli = async (args, stdin) => {
      windowsCommand('orca.cmd', args)
      assert.equal(args[args.indexOf('--page') + 1], 'page')
      assert.ok(!args.join(' ').includes(marker))
      if (args[0] !== 'wait') {
        assert.equal(args[args.indexOf('--expect-url') + 1], args[0] === 'goto' ? origin + '/?app=pi.home.app' : url)
      }
      calls.push(args[0])
      if (args[0] === 'fill') {
        assert.ok(args.includes('--value-stdin'))
        assert.equal(stdin, marker)
      } else assert.equal(stdin, undefined)
      if (args[0] === 'goto') assert.equal(args[args.indexOf('--url') + 1], url)
      return { result:answers.shift() }
    }
    const server = { origin, ownerLink:async () => { calls.push('owner-link'); return marker } }
    assert.equal(await offerSignIn(cli, server, 'page', url), 'resumed')
    assert.deepEqual(calls, ['eval','eval','eval','owner-link','fill','wait','goto'])
  }
})

test('a failed handoff never retries a link, navigates away or surfaces child output', async () => {
  const answers = ['offered', 'confirm', 'ready']
  const calls = []
  const cli = async (args, stdin) => {
    calls.push(args[0])
    if (args[0] === 'fill') throw new Error(stdin)
    return { result:answers.shift() }
  }
  const server = { origin, ownerLink:async () => 'private test value' }
  assert.equal(await offerSignIn(cli, server, 'page', sessionUrl), 'failed')
  assert.deepEqual(calls, ['eval','eval','eval','fill','eval'])
})
