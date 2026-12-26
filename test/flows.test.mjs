import test from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { windowsChannel } from '../src/channel.mjs'
import { windowsCommand } from '../src/cli.mjs'
import { historyKey, history, remember, inspectChats } from '../src/history.mjs'
import { connect, runningOrigin } from '../src/roam.mjs'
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
    if (args[0] === 'eval') return { result: '[]' }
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
    rows: () => history(orca.storage, historyKey(space)),
    open: (fresh = false, selection) => openSession(orca, fresh, () => {}, async () => ({ orca: cli }), async () => server, { selection })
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
  assert.deepEqual((await f.rows()).map(row => row.id), ['session-2', 'session-1'])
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

test('on first use start locally and install the packaged module exactly once', async t => {
  const scratch = join(homedir(), '.cache', 'agent-scratch')
  await mkdir(scratch, { recursive:true })
  const root = await mkdtemp(join(scratch, 'pi-install-'))
  t.after(() => rm(root, { recursive:true, force:true }))
  const calls = []
  let running = false, ready = false
  const pi = async args => {
    calls.push(args)
    if (args[0] === 'paths') return JSON.stringify({data:root})
    if (args[0] === 'start') { running = true; return 'ignored' }
    if (args[1] === 'list') return '{"plugins":[]}'
    if (args[1] === 'sources') return '{"sources":[]}'
    if (args[1] === 'install') {
      assert.ok(args[2].startsWith(join(root,'orca-companion-')))
      const manifest = JSON.parse(await readFile(join(args[2], 'plugin.json'), 'utf8'))
      assert.equal(manifest.name, 'local.orca')
      ready = true
      return ''
    }
    throw new Error('unexpected invocation')
  }
  const send = async (data, msg) => {
    assert.equal(data, root)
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
  assert.deepEqual((await f.rows()).map(row => row.id), ['replacement'])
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

test('upgrade a v0.1 chat even when the first action is New, then resume and focus it', async () => {
  const f = fixture()
  const key = historyKey(f.space)
  f.orca.storage.set(key, 'legacy')
  assert.deepEqual(await f.rows(), [{ id: 'legacy', at: 0, title: '' }])
  await f.open(true)
  await f.open(false, { key, id: 'legacy' })
  await f.open()
  assert.equal(f.calls.at(-1)[1], 'switch')
  assert.equal(f.sessions.length, 1)
  assert.deepEqual((await f.rows()).map(row => row.id), ['legacy', 'session-1'])
})

test('stale workspace and arbitrary resume requests cannot open tabs or start Pi', async () => {
  const f = fixture()
  const key = historyKey(f.space)
  await assert.rejects(f.open(false, { key, id: 'unrelated' }), /Refresh/)
  f.space.id = 'different'
  await assert.rejects(f.open(true, { key }), /changed/)
  assert.deepEqual(f.calls, [])
  assert.equal(f.orca.storage.size, 0)
})

test('history ignores malformed and duplicated IDs, stays bounded and preserves other chats on replacement', async () => {
  const saved = [null, {}, { id: 'invalid?' }, { id: 'kept', title: 'Valid' }, { id: 'kept' }]
  let rows = await history(new Map([['key', saved]]), 'key')
  assert.deepEqual(rows, [{ id: 'kept', at: 0, title: 'Valid' }])
  for (let i = 0; i < 55; i++) rows = remember(rows, 'id-' + i)
  rows = remember(rows, 'replacement', 'id-10')
  assert.equal(rows.length, 50)
  assert.equal(rows[0].id, 'replacement')
  assert.equal(rows.at(-1).id, 'id-5')
  assert.ok(!rows.some(row => row.id === 'id-10'))
})

test('reading history on a stopped Pi cannot start a server or create a link', async () => {
  const pi = async args => { assert.deepEqual(args, ['paths','--json']); return '{"data":"test"}' }
  assert.equal(await runningOrigin(pi, async (_, msg) => {
    assert.deepEqual(msg, { kind: 'status' })
    throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' })
  }), null)
})

test('title lookup is pinned to a known session, uses no other projects and skips a pending login', async () => {
  const url = origin + '/w/root/known?app=pi.coding.app'
  const rows = [{ id: 'known', title: '' }]
  const tabs = [url.replace('known', 'unrelated'), url + '#other', url.replace('37856', '37857'), url]
    .map((url, i) => ({ url, browserPageId: 'p' + i }))
  let queries = 0
  const cli = async args => {
    queries++
    assert.deepEqual(args.slice(0, 5), ['eval','--page','p3','--expect-url',url])
    windowsCommand('orca.cmd', args)
    return { result: JSON.stringify({ active:true, titles:['  Layout\n update'] }) }
  }
  await inspectChats(cli, tabs, origin, rows, new Map([['p3', 'login']]))
  assert.equal(queries, 0)
  await inspectChats(cli, tabs, origin, rows)
  assert.equal(queries, 1)
  assert.equal(rows[0].title, 'Layout update')
})

test('one prompt can wait indefinitely without renewing an owner link', async () => {
  let links = 0
  const answers = ['offered-ru', ...Array(6).fill('waiting'), 'confirm', 'ready']
  const states = []
  const cli = async args => {
    if (args[0] === 'eval') {
      assert.equal(links, 0)
      return { result: answers.shift() }
    }
  }
  const server = { origin, ownerLink: async () => { links++; return 'stub' } }
  const result = await offerSignIn(cli, server, 'page', sessionUrl, state => states.push(state))
  assert.deepEqual(states, ['login','signing'])
  assert.equal(result, 'resumed')
  assert.equal(links, 1)
})

test('status follows login, repeated Open reuses its prompt and a stale choice cannot affect a new workspace', async () => {
  const commands = new Map(), states = []
  let switchTo, finish, prompts = 0
  const api = {
    commands: { register: (id, fn) => commands.set(id, fn) },
    events: { on: (_, fn) => { switchTo = fn } },
    host: { call: async (_, status) => { if (status) states.push(status) } }
  }
  register(api, async () => ({ page:'one', workspaceId:'a' }), async (_, server, page, url, notify) => {
    prompts++
    notify('login', 'ru')
    return new Promise(resolve => { finish = resolve })
  })
  await switchTo({ context:{workspaceId:'a'} })
  await commands.get('open')()
  await commands.get('open')()
  assert.equal(prompts, 1)
  assert.equal(states.at(-1).text, 'π Войти')
  await switchTo({ context:{workspaceId:'b'} })
  finish('failed')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(states.at(-1).tone, 'neutral')
})

test('only a missing directory belonging to an older Orca build qualifies for relinking', async () => {
  const { missingBundle } = await import('../src/companion.mjs')
  const path = join(process.cwd(), 'plugins', 'local.pi-roam', 'e'.repeat(64), 'roam')
  const old = {
    source: 'dir:' + path, pinned:false, plugins:['local.orca'], running:{ kind:'dir', path },
    listing:{ layer:'app', file:null, shadows:[] }
  }
  assert.ok(await missingBundle(old))
  assert.ok(await missingBundle({ ...old, running:null, wanted:old.running, plugins:[] }))
  for (const change of [
    { pinned:true }, { plugins:['other'] }, { plugins:['local.orca', 'other'] },
    { listing:{ ...old.listing, file:'pi.json' } }, { listing:{ ...old.listing, layer:'policy' } },
    { running:{ kind:'dir', path:path + '-custom' } }, { source:'git:example' }
  ]) assert.equal(await missingBundle({ ...old, ...change }), false)
})
