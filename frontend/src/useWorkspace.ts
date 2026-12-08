import { useCallback, useEffect, useRef, useState } from 'react'
import { answer, api, ApiError, errorText, scopeForMessage, searchScope } from './api'
import type { Conversation, Detail, Document, FeedbackValue, Message, OwnProfile, Profile, Scope, Session, TurnAction } from './api'
import { demoAnswer, demoDocuments } from './demo'
import { readDemoChats, saveDemoChats } from './demoStorage'

const documentScope: Scope = { mode: 'documents', ids: [] }

function localId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) => value.toString(16)).join('-')
}

function message(role: Message['role'], content: string): Message {
  return { id: localId(), role, content, created_at: new Date().toISOString(), citations: [] }
}

function updateLast(messages: Message[], update: Partial<Message>) {
  return [...messages.slice(0, -1), { ...messages[messages.length - 1], ...update }]
}

function sortedHistory(items: Conversation[]) {
  return [...items].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
    || Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id))
}

export function useWorkspace(session: Session | null, onExpired: () => void) {
  const token = session?.token
  const [storedDemo] = useState(() => token ? new Map<string, Detail>() : readDemoChats())
  const [history, setHistory] = useState<Conversation[]>(() => sortedHistory([...storedDemo.values()]))
  const [documents, setDocuments] = useState<Document[]>(token ? [] : demoDocuments)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [ownProfiles, setOwnProfiles] = useState<OwnProfile[]>([])
  const [active, setActive] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [scope, setScope] = useState<Scope>(documentScope)
  const [error, setError] = useState('')
  const [resourceError, setResourceError] = useState('')
  const [loadingResources, setLoadingResources] = useState(true)
  const [loadingConversation, setLoadingConversation] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [stage, setStage] = useState('')
  const [steps, setSteps] = useState<string[]>([])
  const generation = useRef<AbortController | null>(null)
  const loading = useRef<AbortController | null>(null)
  const resources = useRef(0)
  const demoConversations = useRef(storedDemo)

  const report = useCallback((reason: unknown) => {
    if (reason instanceof ApiError && reason.status === 401) onExpired()
    else setError(errorText(reason))
  }, [onExpired])

  useEffect(() => {
    if (token) return
    demoConversations.current = saveDemoChats(storedDemo)
    function syncDemo() {
      demoConversations.current = readDemoChats()
      setHistory(sortedHistory([...demoConversations.current.values()]))
    }
    window.addEventListener('storage', syncDemo)
    return () => window.removeEventListener('storage', syncDemo)
  }, [storedDemo, token])

  const refresh = useCallback(async () => {
    const request = ++resources.current
    setLoadingResources(true)
    try {
      const [nextProfiles, personal] = await Promise.all([
        api.profiles(),
        token ? Promise.all([api.conversations(token), api.documents(token), api.ownProfiles(token)]) : undefined,
      ])
      if (request !== resources.current) return
      setProfiles(nextProfiles)
      if (personal) {
        const [nextHistory, nextDocuments, nextOwn] = personal
        setHistory(nextHistory)
        setDocuments(nextDocuments)
        setOwnProfiles(nextOwn)
      }
      setResourceError('')
    } catch (reason) {
      if (request !== resources.current) return
      if (reason instanceof ApiError && reason.status === 401) onExpired()
      else setResourceError(errorText(reason))
    } finally {
      if (request === resources.current) setLoadingResources(false)
    }
  }, [token, onExpired])

  useEffect(() => {
    void refresh()
    return () => {
      resources.current += 1
      generation.current?.abort()
      loading.current?.abort()
    }
  }, [refresh])

  const indexing = documents.some((document) => document.status === 'pending' || document.status === 'processing')
  useEffect(() => {
    if (!token || !indexing) return
    let cancelled = false
    let timer: number
    const poll = async () => {
      try {
        const next = await api.documents(token)
        if (!cancelled) setDocuments(next)
      } catch (reason) {
        if (!cancelled && reason instanceof ApiError && reason.status === 401) onExpired()
      } finally {
        if (!cancelled) timer = window.setTimeout(poll, 2500)
      }
    }
    timer = window.setTimeout(poll, 2500)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [indexing, onExpired, token])

  const stop = () => generation.current?.abort()

  function reset() {
    loading.current?.abort()
    generation.current?.abort()
    generation.current = null
    setLoadingConversation(false)
    setUnavailable(false)
    setStreaming(false)
    setStage('')
    setSteps([])
    setError('')
  }

  function newConversation() {
    reset()
    setActive(null)
    setMessages([])
  }

  async function openConversation(id: string) {
    reset()
    const item = history.find((entry) => entry.id === id) ?? { id, title: 'Диалог', created_at: '' }
    setActive(item)
    setMessages([])
    if (!token) {
      const detail = readDemoChats().get(id)
      if (detail) { setActive(detail); setMessages(detail.messages) }
      else { setUnavailable(true); setError('Демодиалог недоступен в этом браузере.') }
      return
    }
    const controller = new AbortController()
    loading.current = controller
    setLoadingConversation(true)
    try {
      const detail = await api.conversation(token, id, controller.signal)
      if (!controller.signal.aborted) { setActive(detail); setMessages(detail.messages) }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setUnavailable(true)
        report(reason)
      }
    } finally {
      if (!controller.signal.aborted) setLoadingConversation(false)
    }
  }

  function storeDemo(conversation: Conversation, transcript: Message[]) {
    const detail: Detail = { ...conversation, messages: transcript }
    demoConversations.current = saveDemoChats(demoConversations.current, detail)
    setHistory(sortedHistory([...demoConversations.current.values()]))
    setActive(detail)
    setMessages(transcript)
  }

  async function updateConversation(item: Conversation, changes: { title?: string; pinned?: boolean }) {
    const updated = token ? await api.updateConversation(token, item.id, changes) : { ...item, ...changes }
    const cached = demoConversations.current.get(item.id)
    if (!token && cached) demoConversations.current = saveDemoChats(demoConversations.current, { ...cached, ...updated })
    setHistory((previous) => sortedHistory(previous.map((entry) => entry.id === item.id ? updated : entry)))
    setActive((previous) => previous?.id === item.id ? updated : previous)
  }

  async function send(question: string, restoreDraft: () => void, onCreated: (id: string) => void, action?: TurnAction, newScope?: Scope) {
    if (generation.current || loadingConversation || unavailable) return
    setError('')
    const chosenScope = newScope ?? (action?.mode === 'retry' ? scopeForMessage(action.message.search_scope, scope) : scope)
    const user = action?.mode === 'retry' ? action.message : {
      ...message('user', question), search_scope: searchScope(chosenScope), reply_to: action?.message.id,
    }
    const transcript = action?.mode === 'retry' ? messages : [...messages, user]
    const assistant = { ...message('assistant', ''), pending: true }
    const title = Array.from(question.replace(/\s+/g, ' ')).slice(0, 60).join('')

    if (!token) {
      const detail = active ?? { id: localId(), title, created_at: user.created_at }
      storeDemo(detail, [...transcript, { ...assistant, ...demoAnswer(question, chosenScope), pending: false, reply_to: user.id }])
      if (!active) onCreated(detail.id)
      return
    }

    const controller = new AbortController()
    generation.current = controller
    const { signal } = controller
    let chat = active
    let requested = false
    let started = false
    let finished = false
    let sources: Message['citations'] = []
    let text = ''
    let questionId = user.id
    setStreaming(true)
    setStage('')
    setSteps([])
    setMessages([...transcript, assistant])
    try {
      if (!chat) {
        chat = await api.createConversation(token, signal)
        if (signal.aborted) return
        setActive(chat)
        onCreated(chat.id)
        setHistory((previous) => sortedHistory([chat!, ...previous]))
      }
      const conversation = chat
      started = true
      for await (const event of answer(token, conversation.id, question, chosenScope, signal, action)) {
        if (signal.aborted) break
        if (!requested) {
          requested = true
          if (!messages.length && conversation.title === 'Новый диалог') {
            const updated = { ...conversation, title }
            setActive(updated)
            setHistory((previous) => previous.map((item) => item.id === updated.id ? updated : item))
          }
        }
        switch (event.event) {
          case 'accepted': {
            questionId = event.data.message_id
            const id = questionId
            if (action?.mode !== 'retry') {
              setMessages((items) => items.map((item) => item.id === user.id ? { ...item, id } : item))
            }
            break
          }
          case 'status':
            setStage(event.data.text)
            setSteps((previous) => [...previous, event.data.text])
            if (event.data.stage === 'warning') setMessages((items) => updateLast(items, { warning: event.data.text }))
            break
          case 'sources':
            sources = event.data
            setMessages((items) => updateLast(items, { citations: sources }))
            break
          case 'token':
            text += event.data.text
            setMessages((items) => updateLast(items, { content: text }))
            break
          case 'done': {
            finished = true
            const used = new Set(event.data.citations)
            const citedSources = sources.filter((source) => used.has(source.number))
            setMessages((items) => updateLast(items, {
              id: event.data.message_id, pending: false, reply_to: questionId, citations: citedSources,
            }))
            break
          }
          case 'error':
            throw new ApiError(502, event.data.detail)
        }
        if (finished) break
      }
      if (!finished && !signal.aborted) throw new ApiError(502, 'Поток прервался. Отправьте вопрос ещё раз.')
    } catch (reason) {
      if (!signal.aborted) {
        if (reason instanceof ApiError && reason.status < 500 && !requested) started = false
        report(reason)
      }
    } finally {
      if (generation.current === controller) {
        setStage('')
        if (!finished) {
          setMessages(requested ? transcript.map((item) => item.id === user.id ? { ...item, id: questionId } : item) : messages)
          if (signal.aborted) setError('Ответ остановлен.')
          if (started && chat) {
            try {
              const saved = await api.conversation(token, chat.id)
              if (generation.current === controller) {
                setMessages(saved.messages)
                setActive(saved)
                setHistory((previous) => previous.map((item) => item.id === saved.id ? saved : item))
                if (action?.mode !== 'retry' && saved.messages.length === messages.length) restoreDraft()
              }
            } catch {
              if (generation.current === controller && !requested) restoreDraft()
            }
          } else if (!requested) restoreDraft()
        }
        if (generation.current === controller) {
          generation.current = null
          setStreaming(false)
        }
      }
    }
  }

  async function setFeedback(messageId: string, selected: FeedbackValue | null) {
    if (!token || !active) return
    try {
      const { feedback } = await api.setFeedback(token, active.id, messageId, selected)
      setMessages((items) => items.map((item) => item.id === messageId ? { ...item, feedback } : item))
    } catch (reason) { report(reason) }
  }

  return {
    active, documents, error, resourceError, loadingResources, history, profiles, ownProfiles,
    demoDetails: [...demoConversations.current.values()],
    loadingConversation, unavailable, messages, scope, stage, steps, streaming, newConversation, openConversation, refresh, updateConversation,
    report, send, stop, setError, setScope, setDocuments, setHistory, setOwnProfiles, setFeedback,
  }
}
