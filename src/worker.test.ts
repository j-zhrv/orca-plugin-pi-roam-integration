import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as entry from './worker.mjs'
declare const process: { cwd(): string }

test('no selected workspace: refuse without starting a server', async () => {
  const host = mockHost({ results: { 'workspace.readContext': null } })
  const worker = await mountWorker(entry, { host })
  try {
    for (const key of ['open', 'new']) {
      assert.equal(await worker.command(key), 'Pi Roam: Select an Orca workspace first.')
    }
    assert.deepEqual(worker.refusals, [])
    assert.equal(host.calls.filter(c => c.method === 'statusBar.update').length, 4)
  } finally {
    await worker.deactivate()
  }
})

test('the history panel handles workspace changes and refuses a stale selection before opening Pi', async () => {
  const context = { workspaceId:'identity:example', displayName:'Example', branch:'main', terminals:[] }
  const host = mockHost({ results: {
    'workspace.readContext': context,
    'workspace.list': { workspaces: [{ id:context.workspaceId, kind:'folder', hostId:'local', name:'Example', branch:null, path:process.cwd() }], truncated:false }
  } })
  const worker = await mountWorker(entry, { host })
  try {
    await worker.emit('workspace.changed', { context })
    assert.ok(worker.posts.some(p => p.event === 'history.changed'))
    const value = await worker.request('history.get', { language: 'ru' })
    assert.deepEqual(value?.rows, [])
    const result = await worker.request('history.open', { key:'wrong', action:'new' })
    assert.ok(result.message.includes('Workspace changed'))
    assert.deepEqual(worker.refusals, [])
  } finally { await worker.deactivate() }
})
