export type Chat = { id: string; at: number; title: string }
export type Status = { state: string; detail: string }
export type History = Status & { key: string; name: string; rows: Chat[] }
export type Action = 'open' | 'new' | 'resume'

declare module 'orca' {
  interface PluginRequests {
    'history.get': { input: { language: string }; output: History | null }
    'history.open': { input: { key: string; action: Action; id?: string }; output: { message: string } }
  }
  interface PluginPanelEvents {
    'history.changed': null
    'roam.status': Status
  }
}
