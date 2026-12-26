import {
  atom, Badge, Button, Callout, EmptyState, env, Heading, IconButton, Input,
  List, ListItem, plugin, read, RelativeTime, Row, set, Spinner, Stack, Text,
  type PanelContext
} from 'orca'
import type { Action, Chat, History } from './protocol'

const data = atom<History | null | undefined>(undefined)
const search = atom('')
const sending = atom(false)
const failure = atom('')
let generation = 0

const text = (ru: string, en: string) => env.locale.startsWith('ru') ? ru : en

async function refresh() {
  const request = ++generation
  try {
    const next = await plugin.request('history.get', { language: env.locale })
    if (request !== generation) return
    if (next?.key !== read(data)?.key || (next?.rows.length ?? 0) <= 5) set(search, '')
    set(data, next)
    set(failure, '')
  } catch {
    if (request !== generation) return
    set(data, null)
    set(failure, text('Не удалось загрузить историю.', 'Could not load history.'))
  }
}

export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(plugin.on('history.changed', refresh))
  ctx.subscriptions.push(plugin.on('roam.status', status => {
    const value = read(data)
    if (value) set(data, { ...value, ...status })
  }))
  void refresh()
}

async function open(key: string, action: Action, id?: string) {
  if (read(sending) || key !== read(data)?.key) return
  set(sending, true)
  set(failure, '')
  try {
    const result = await plugin.request('history.open', { key, action, ...(id ? { id } : {}) }, { timeoutMs: 120000 })
    if (key === read(data)?.key) {
      set(failure, result.message)
      if (!result.message) set(search, '')
    }
  } catch {
    set(failure, text('Не удалось открыть чат. Повторите попытку.', 'Could not open chat. Try again.'))
  } finally {
    set(sending, false)
  }
}

function title(chat: Chat) {
  if (chat.title) return chat.title
  if (!chat.at) return text('Сохранённый чат', 'Saved chat')
  const date = new Date(chat.at).toLocaleString(env.locale, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit'
  })
  return text('Чат · ', 'Chat · ') + date
}

export default function Panel() {
  const value = read(data)
  const error = read(failure) || value?.detail
  const filter = read(search)
  const reload = <IconButton icon="refresh" label={text('Обновить', 'Refresh')} onPress={refresh} variant="ghost" />
  if (value === undefined) return <Spinner label={text('Загрузка истории', 'Loading history')} />
  if (!value) return (
    <EmptyState icon="folder" title={error || text('Выберите локальный проект', 'Select a local workspace')}>
      <Button onPress={refresh} variant="outline">{text('Обновить', 'Refresh')}</Button>
    </EmptyState>
  )
  const { key, name, state, rows } = value
  const waiting = state === 'login'
  const busy = read(sending) || ['Opening', 'Starting', 'Setting up', 'signing'].includes(state)
  const matches = rows.filter(chat => title(chat).toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Text truncate weight="semibold">{name || 'Pi Roam'}</Text>
        {busy ? <Spinner label={text('Открытие', 'Opening')} labelHidden /> :
          waiting ? <Badge tone="warning">{text('Нужен вход', 'Sign in')}</Badge> :
          state === 'ready' ? <Badge tone="success">{text('Открыто', 'Open')}</Badge> : null}
      </Row>
      {error ? <Callout tone="danger">{error}</Callout> : null}
      <Row wrap gap="sm">
        {rows.length > 0 || waiting ?
          <Button disabled={busy} icon={waiting ? 'link' : 'play'} onPress={() => open(key, 'open')}>
            {waiting ? text('Войти', 'Sign in') : text('Продолжить', 'Continue')}
          </Button> : null}
        <Button disabled={busy} icon="add" variant={rows.length ? 'outline' : 'solid'} onPress={() => open(key, 'new')}>
          {text('Новый чат', 'New chat')}
        </Button>
      </Row>
      <Stack gap="sm">
        <Row justify="between" align="center">
          <Heading level={3}>{text('Недавние', 'Recent chats')}</Heading>
          {reload}
        </Row>
        {rows.length > 5 ? <Input label={text('Поиск', 'Search')} labelHidden type="search"
          placeholder={text('Найти чат', 'Find a chat')} value={filter} onChange={v => set(search, v)} /> : null}
        {rows.length === 0 ? <Text muted>{text('Здесь появятся чаты, открытые в этом проекте.', 'Chats opened in this workspace will appear here.')}</Text> :
          matches.length === 0 ? <Text muted>{text('Чатов не найдено', 'No matching chats')}</Text> :
          <List label={text('История чатов', 'Chat history')}>
            {matches.map(chat =>
              <ListItem key={chat.id} disabled={busy} current={chat.id === rows[0].id}
                onPress={() => open(key, 'resume', chat.id)}>
                <Stack gap="xs">
                  <Text truncate weight="medium">{title(chat)}</Text>
                  <Text size="xs" muted>
                    {chat.id === rows[0].id ? 'Alt+P' : null}
                    {chat.id === rows[0].id && chat.at ? ' · ' : null}
                    {chat.at ? <RelativeTime at={chat.at} /> : null}
                  </Text>
                </Stack>
              </ListItem>)}
          </List>}
      </Stack>
    </Stack>
  )
}
