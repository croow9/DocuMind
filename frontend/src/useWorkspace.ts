import { useCallback, useEffect, useRef, useState } from 'react'
import { answer, api, ApiError, errorText } from './api'
import type { Conversation, Detail, Document, Message, OwnProfile, Profile, Scope, Session } from './api'
import { demoAnswer, demoDocuments, demoHistory } from './demo'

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

export function useWorkspace(session: Session | null, onExpired: () => void) {
  const token = session?.token
  const [history, setHistory] = useState<Conversation[]>(token ? [] : demoHistory)
  const [documents, setDocuments] = useState<Document[]>(token ? [] : demoDocuments)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [ownProfiles, setOwnProfiles] = useState<OwnProfile[]>([])
  const [active, setActive] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [scope, setScope] = useState<Scope>(documentScope)
  const [error, setError] = useState('')
  const [resourceError, setResourceError] = useState('')
  const [loadingResources, setLoadingResources] = useState(Boolean(token))
  const [loadingConversation, setLoadingConversation] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [stage, setStage] = useState('')
  const generation = useRef<AbortController | null>(null)
  const loading = useRef<AbortController | null>(null)
  const resources = useRef(0)
  const demoConversations = useRef(new Map(demoHistory.map((item) => [item.id, item])))

  const report = useCallback((reason: unknown) => {
    if (reason instanceof ApiError && reason.status === 401) onExpired()
    else setError(errorText(reason))
  }, [onExpired])

  const refresh = useCallback(async () => {
    if (!token) return
    const request = ++resources.current
    setLoadingResources(true)
    try {
      const [nextHistory, nextDocuments, nextProfiles, nextOwn] = await Promise.all([
        api.conversations(token), api.documents(token), api.profiles(token), api.ownProfiles(token),
      ])
      if (request !== resources.current) return
      setHistory(nextHistory)
      setDocuments(nextDocuments)
      setProfiles(nextProfiles)
      setOwnProfiles(nextOwn)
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
    setStreaming(false)
    setStage('')
    setError('')
  }

  function newConversation() {
    reset()
    setActive(null)
    setMessages([])
  }

  async function openConversation(item: Conversation) {
    reset()
    setActive(item)
    setMessages([])
    if (!token) {
      setMessages(demoConversations.current.get(item.id)?.messages ?? [])
      return
    }
    const controller = new AbortController()
    loading.current = controller
    setLoadingConversation(true)
    try {
      const detail = await api.conversation(token, item.id, controller.signal)
      if (!controller.signal.aborted) setMessages(detail.messages)
    } catch (reason) {
      if (!controller.signal.aborted) report(reason)
    } finally {
      if (!controller.signal.aborted) setLoadingConversation(false)
    }
  }

  function storeDemo(conversation: Conversation, transcript: Message[]) {
    const detail: Detail = { ...conversation, messages: transcript }
    demoConversations.current.set(detail.id, detail)
    setHistory((previous) => previous.some((item) => item.id === detail.id)
      ? previous.map((item) => item.id === detail.id ? detail : item)
      : [detail, ...previous])
    setActive(detail)
    setMessages(transcript)
  }

  async function send(question: string, restoreDraft: () => void) {
    if (generation.current || loadingConversation) return
    setError('')
    const user = message('user', question)
    const assistant = { ...message('assistant', ''), pending: true }
    const title = Array.from(question.replace(/\s+/g, ' ')).slice(0, 60).join('')

    if (!token) {
      const detail = active ?? { id: localId(), title, created_at: user.created_at }
      storeDemo(detail, [...messages, user, { ...assistant, ...demoAnswer(question, scope), pending: false }])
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
    setStreaming(true)
    setStage('')
    setMessages([...messages, user, assistant])
    try {
      if (!chat) {
        chat = await api.createConversation(token, signal)
        if (signal.aborted) return
        setActive(chat)
        setHistory((previous) => [chat!, ...previous])
      }
      const conversation = chat
      started = true
      for await (const event of answer(token, conversation.id, question, scope, signal)) {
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
          case 'status':
            setStage(event.data.text)
            break
          case 'sources':
            sources = event.data
            setMessages((items) => updateLast(items, { citations: sources }))
            break
          case 'token':
            text += event.data.text
            setMessages((items) => updateLast(items, { content: text }))
            break
          case 'done':
            finished = true
            setMessages((items) => updateLast(items, { pending: false }))
            break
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
          setMessages(requested ? [...messages, user] : messages)
          if (signal.aborted) setError('Ответ остановлен.')
          if (started && chat) {
            try {
              const saved = await api.conversation(token, chat.id)
              if (generation.current === controller) {
                setMessages(saved.messages)
                setActive(saved)
                setHistory((previous) => previous.map((item) => item.id === saved.id ? saved : item))
                if (saved.messages.length === messages.length) restoreDraft()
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

  return {
    active, documents, error, resourceError, loadingResources, history, profiles, ownProfiles,
    loadingConversation, messages, scope, stage, streaming, newConversation, openConversation, refresh,
    report, send, stop, setError, setScope, setDocuments, setHistory, setOwnProfiles,
  }
}
