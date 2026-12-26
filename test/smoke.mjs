// Run explicitly. Never start or change the default Pi.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../src/roam.mjs'
import { tools } from '../src/cli.mjs'

const { pi } = await tools()
const scratch = process.env.PI_TEST_ROOT || join(homedir(), '.cache', 'agent-scratch')
await mkdir(scratch, { recursive: true })
const root = await mkdtemp(join(scratch, 'orca-pi-'))
const run = args => pi([...args, '--dir', join(root, 'server'), ...(args[0] === 'start' ? ['--port', '0'] : [])])
const folder = join(root, 'A local project — пример')
try {
  await mkdir(folder)
  const first = await connect(run, console.log)
  const id = await first.open(folder)
  assert.equal(await first.open(folder, id), id)
  assert.notEqual(await first.open(folder), id)
  await run(['stop'])
  const next = await connect(run, console.log)
  assert.equal(await next.open(folder, id), id)
  console.log('OK: cold start, setup, resume, new session, restart')
} finally {
  await run(['stop'])
  await rm(root, { recursive: true, force: true })
}
