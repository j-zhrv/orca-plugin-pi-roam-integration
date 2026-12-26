import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as entry from './worker.mjs'

test('no selected workspace: refuse without starting a server', async () => {
  const host = mockHost({ results: { 'workspace.readContext': null } })
  const worker = await mountWorker({
    default: api => entry.register(api, {
      getTools: async () => ({
        orca: async () => ({ windows: [{ kind: 'main' }] }),
        pi: async () => { throw new Error('Pi should not start') }
      })
    })
  }, { host })
  try {
    for (const key of ['open', 'new']) {
      assert.equal(await worker.command(key), 'Pi Roam: Select an Orca workspace first.')
    }
    assert.deepEqual(worker.refusals, [])
    assert.equal(host.calls.filter(c => c.method === 'statusBar.update').length, 2)
  } finally {
    await worker.deactivate()
  }
})

test('changing workspaces only resets the status button', async () => {
  const host = mockHost()
  const worker = await mountWorker(entry, { host })
  try {
    const mounted = host.calls.length
    for (const workspaceId of ['identity:a', 'identity:b']) {
      await worker.emit('workspace.changed', {
        context: { workspaceId, displayName: 'Example', branch: 'main', terminals: [] }
      })
    }
    assert.deepEqual(host.calls.slice(mounted).map(call => call.method), ['statusBar.update', 'statusBar.update'])
    assert.deepEqual(worker.posts, [])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})
