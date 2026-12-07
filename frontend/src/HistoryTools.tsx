import { MessageSquare, Pin, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { api, errorText } from './api'
import type { Conversation, Detail } from './api'
import { Dialog } from './Dialog'

export function HistorySearch({ token, history, demoDetails, onClose, onOpen, onError }: {
  token?: string; history: Conversation[]; demoDetails: Detail[]; onClose: () => void
  onOpen: (item: Conversation) => void; onError: (reason: unknown) => void
}) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<Conversation[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const term = query.trim()
  const lower = term.toLocaleLowerCase()
  const items = !term ? history : token ? result : history.filter((entry) => entry.title.toLocaleLowerCase().includes(lower)
    || demoDetails.find((item) => item.id === entry.id)?.messages.some((message) => message.content.toLocaleLowerCase().includes(lower)))

  useEffect(() => {
    if (!token || !term) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const matches = await api.conversations(token, term, controller.signal)
        if (!controller.signal.aborted) setResult(matches)
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(errorText(reason))
          onError(reason)
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, 240)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [term, token, onError])

  function open(item: Conversation) {
    onClose()
    onOpen(item)
  }

  return <Dialog title="Поиск по диалогам" onClose={onClose}>
    <form onKeyDown={(event) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose() }
    }} onSubmit={(event) => {
      event.preventDefault()
      if (!loading && items[0]) open(items[0])
    }}>
      <label className="field history-query">
        <span className="sr-only">Искать по истории</span><Search size={17} aria-hidden />
        <input type="search" maxLength={200} placeholder="Название или текст сообщения"
          value={query} autoFocus onChange={(event) => {
            const next = event.target.value
            if (next.trim() !== term) {
              setLoading(Boolean(token && next.trim()))
              setResult([])
              setError('')
            }
            setQuery(next)
          }} />
      </label>
    </form>
    {error ? <p className="error-text" role="alert">{error}</p>
      : loading ? <p className="muted small" role="status">Ищу по истории…</p>
        : items.length ? <ul className="history-search-results">
          {items.map((item) => <li key={item.id}>
            <button type="button" onClick={() => open(item)}>
              {item.pinned ? <Pin size={16} aria-hidden /> : <MessageSquare size={16} aria-hidden />}
              <span>{item.title}</span>
            </button>
          </li>)}
        </ul>
          : <p className="muted small">{term ? 'По этому запросу диалогов нет.' : 'Здесь появятся ваши диалоги.'}</p>}
  </Dialog>
}

export function RenameDialog({ item, onClose, onSave }: {
  item: Conversation; onClose: () => void; onSave: (title: string) => Promise<void>
}) {
  const [title, setTitle] = useState(item.title)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!title.trim()) return
    setBusy(true)
    setError('')
    try {
      await onSave(title.trim())
      onClose()
    } catch (reason) { setError(errorText(reason)) }
    finally { setBusy(false) }
  }
  return <Dialog title="Переименовать диалог" onClose={() => { if (!busy) onClose() }}>
    <form className="form-stack" onSubmit={submit}>
      <label className="field">Название
        <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} maxLength={255} required />
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="button primary wide" disabled={busy || !title.trim() || title.trim() === item.title}>Сохранить</button>
    </form>
  </Dialog>
}
