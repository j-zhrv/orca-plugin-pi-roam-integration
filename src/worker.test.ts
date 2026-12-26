import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as entry from './worker.mjs'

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
