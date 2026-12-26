import { defineCheck } from 'orca/testing'
import type { History } from './protocol'

const now = Date.now()
const demo = (state: string, names: string[], detail = '') => ({
  requests: {
    'history.get': (): History => ({
      state, detail, name: 'studio', key: 'demo',
      rows: names.map((title, i) => ({ id: 'demo-' + i, title, at: now - (i + 1) ** 3 * 240000 }))
    })
  }
})

export default defineCheck({
  welcome: demo('idle', []),
  login: demo('login', ['']),
  recent: demo('ready', ['Design tokens and typography', 'Refactor the workspace menu', 'A very long chat title that wraps across several lines when the sidebar is narrow', 'Check the retry logic', 'Session history', 'Mobile layout']),
  failure: demo('error', [''], 'Install the Pi Roam CLI from pi.dev/roam and reopen Orca.')
})
