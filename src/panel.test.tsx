import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { History } from './protocol'

const workspace = (names: string[]): History => ({
  key: 'project', name: 'Example', state: 'idle', detail: '',
  rows: names.map((title, i) => ({ id: 'chat-' + i, at: Date.now() - i * 60000, title }))
})

test('search, reopen by stable ID, then clear the filter on a project switch', async () => {
  let data = workspace(['One', 'Two', 'Three', 'Four', 'Five', 'Six'])
  const actions: unknown[] = []
  const host = mockHost({ requests: {
    'history.get': () => data,
    'history.open': input => { actions.push(input); return { message: '' } }
  } })
  const view = await mount(panel, { host, locale: 'en' })
  try {
    await view.type({ label: 'Search' }, 'tWo')
    assert.equal(view.find({ text: 'One' }), null)
    await view.press({ type: 'ListItem' })
    assert.deepEqual(actions, [{ key: 'project', action: 'resume', id: 'chat-1' }])
    await view.type({ label: 'Search' }, 'missing')
    assert.ok(view.find({ text: 'No matching chats' }))
    data = { ...workspace(['Another']), key: 'other' }
    await view.post('history.changed', null)
    assert.ok(view.find({ text: 'Another' }))
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.warnings, [])
  } finally { await view.unmount() }
})

test('Russian controls follow login and error states without losing history', async () => {
  const actions: unknown[] = []
  const host = mockHost({ requests: {
    'history.get': () => workspace(['First']),
    'history.open': input => { actions.push(input); return { message: '' } }
  } })
  const view = await mount(panel, { host, locale: 'ru-RU', theme: 'dark' })
  try {
    await view.post('roam.status', { state:'login', detail:'' })
    await view.press({ text: 'Войти' })
    await view.post('roam.status', { state:'ready', detail:'' })
    await view.press({ text: 'Продолжить' })
    await view.press({ text: 'Новый чат' })
    assert.deepEqual(actions, ['open', 'open', 'new'].map(action => ({ key:'project', action })))
    await view.post('roam.status', { state:'error', detail:'Try again' })
    assert.ok(view.find({ text:'Try again' }))
    assert.ok(view.find({ text:'First' }))
    assert.deepEqual(view.refusals, [])
    assert.deepEqual(view.errors, [])
  } finally { await view.unmount() }
})
