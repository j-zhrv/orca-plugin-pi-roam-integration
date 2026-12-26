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
  const other = join(root, 'Another project')
  await Promise.all([mkdir(folder), mkdir(other)])
  const [first, second] = await Promise.all([connect(run, console.log), connect(run, console.log)])
  const [id, another] = await Promise.all([first.open(folder), second.open(other)])
  assert.notEqual(id, another)
  assert.equal(await second.open(other, another), another)
  assert.equal(await first.open(folder, id), id)
  assert.notEqual(await first.open(folder), id)
  await run(['stop'])
  const next = await connect(run, console.log)
  assert.equal(await next.open(folder, id), id)
  console.log('OK: concurrent cold start, setup, separate sessions, resume, new session, restart')
} finally {
  await run(['stop'])
  await rm(root, { recursive: true, force: true })
}
