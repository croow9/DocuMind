import {
  BookOpen, ChevronDown, ChevronRight, CircleAlert, History, LoaderCircle, Menu, Moon,
  PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Pencil, RotateCcw, Sun, Upload, X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { AccountPage } from './AccountPage'
import { AsyncContent } from './AsyncContent'
import { AuthPage, authPaths } from './AuthPage'
import type { AuthMode } from './AuthPage'
import { Composer } from './Composer'
import { CitationFlight, type CitationOrigin } from './CitationFlight'
import { CopyButton } from './CopyButton'
import { ConfirmDialog, Dialog, ProfileDialog } from './Dialog'
import { ExportMenu } from './ExportMenu'
import { HistorySearch, RenameDialog } from './HistoryTools'
import { LibraryReader } from './LibraryReader'
import { CitationList, LibraryPage, Materials, ProfilesPage, Sidebar } from './Panels'
import type { Page, Panel } from './Panels'
import { SourceReader } from './SourceReader'
import { api, ApiError, errorText, scopeForMessage } from './api'
import type { Account, Conversation, Document, Message, OwnProfile, Scope, Session, Source, TurnAction } from './api'
import { examples, filteredAnswer } from './demo'
import { clearOAuthDestination, readOAuthReturn } from './oauth'
import { useWorkspace } from './useWorkspace'
import { WorkspaceTool } from './WorkspaceTools'
import { answerMarkdown, transcriptMarkdown } from './transcriptExport'
import { readTab, readTabJson, saveTab } from './tabStorage'
import { chatPath, locationPath, readChatLink } from './chatLinks'

const sessionKey = 'documind-session'
const themeKey = 'documind-theme'
const sidebarKey = 'documind-sidebar-collapsed'
const Answer = lazy(() => import('./Answer'))
const PdfViewer = lazy(() => import('./PdfViewer'))
const DraftEditor = lazy(() => import('./DraftEditor'))
const pagePaths = { chat: '/', library: '/library', profiles: '/web-profiles', account: '/profile' } satisfies Record<Page, string>

function currentAuthPage(): AuthMode | null {
  return (Object.keys(authPaths) as AuthMode[]).find((mode) => authPaths[mode] === location.pathname) ?? null
}

function authReturnPath(signedIn?: boolean) {
  const previous = history.state?.authReturnPath
  const chat = typeof previous === 'string' ? readChatLink(previous) : null
  if (chat) return signedIn === undefined || chat.private === signedIn ? chatPath(chat.id, chat.answerId) : pagePaths.chat
  if (previous === pagePaths.account && signedIn === false) return pagePaths.chat
  const path = typeof previous === 'string' ? previous.split('#', 1)[0] : null
  return Object.values(pagePaths).find((candidate) => candidate === path) ?? pagePaths.chat
}

function currentPage(signedIn: boolean): Page {
  const path = currentAuthPage() ? authReturnPath(signedIn) : location.pathname
  if (path === pagePaths.account) return signedIn ? 'account' : 'chat'
  if (path === pagePaths.library) return 'library'
  if (path === pagePaths.profiles) return 'profiles'
  return 'chat'
}

function readSession(): Session | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null')
    return typeof value?.email === 'string' && typeof value?.token === 'string' ? value : null
  } catch {
    return null
  }
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])
  return matches
}

export default function App() {
  const [session, setSession] = useState(readSession)
  const [oauthReturn, setOAuthReturn] = useState(readOAuthReturn)
  const [authMode, setAuthMode] = useState(() => currentAuthPage() ?? oauthReturn?.mode ?? null)
  const [oauthError, setOAuthError] = useState('')
  const [expiredEmail, setExpiredEmail] = useState('')
  const returnFocus = useRef<HTMLElement | null>(null)
  const oauthExchange = useRef<Promise<Session> | null>(null)
  const prefersDark = useMedia('(prefers-color-scheme: dark)')
  const [theme, setTheme] = useState(() => localStorage.getItem(themeKey))
  const dark = theme ? theme === 'dark' : prefersDark

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#141416' : '#f7f8f3')
  }, [dark])

  const saveSession = useCallback((next: Session | null) => {
    if (next) sessionStorage.setItem(sessionKey, JSON.stringify(next))
    else sessionStorage.removeItem(sessionKey)
    setSession(next)
  }, [])

  useEffect(() => {
    function protectPrivateLink() {
      const path = locationPath()
      if (session || !readChatLink(path)?.private) return false
      history.replaceState({ authReturnPath: path, authReason: 'Войдите, чтобы открыть диалог.' }, '', authPaths.login)
      setAuthMode('login')
      return true
    }
    function syncAuthPage() {
      if (protectPrivateLink()) return
      const current = currentAuthPage()
      setAuthMode(current)
      setOAuthReturn(null)
      setOAuthError('')
      if (!current) setExpiredEmail('')
    }
    protectPrivateLink()
    window.addEventListener('popstate', syncAuthPage)
    return () => window.removeEventListener('popstate', syncAuthPage)
  }, [session])

  useLayoutEffect(() => {
    if (session && authMode && !oauthReturn) {
      history.replaceState(null, '', authReturnPath(true))
      setAuthMode(null)
    } else if (!authMode) {
      returnFocus.current?.focus({ preventScroll: true })
      returnFocus.current = null
    }
  }, [authMode, oauthReturn, session])

  const expired = useCallback(() => {
    const previous = readSession()
    if (!previous) return
    history.replaceState({ authReturnPath: locationPath() }, '', authPaths.login)
    setExpiredEmail(previous.email)
    saveSession(null)
    setAuthMode('login')
  }, [saveSession])

  function openAuth(reason?: string) {
    if (document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement
    history.pushState({ authReturnPath: locationPath(), authReason: reason }, '', authPaths.login)
    setAuthMode('login')
  }

  const closeAuth = useCallback((next: Session | null = null) => {
    history.replaceState(null, '', authReturnPath(Boolean(next)))
    setExpiredEmail('')
    setOAuthReturn(null)
    setOAuthError('')
    setAuthMode(null)
    if (next) saveSession(next)
  }, [saveSession])

  useEffect(() => {
    if (!oauthReturn) return
    const { provider, mode, returnPath, code, state, error } = oauthReturn
    history.replaceState({ authReturnPath: returnPath }, '', authPaths[mode])
    clearOAuthDestination(provider)
    if (session) {
      closeAuth(session)
      return
    }
    if (error || !code || !state) {
      setOAuthError(error === 'access_denied' ? 'Вы отменили вход. Попробуйте снова или войдите по почте.'
        : 'Не удалось подтвердить вход. Запустите его ещё раз.')
      setOAuthReturn(null)
      return
    }

    let active = true
    // Keep a single exchange while React replays effects in development.
    oauthExchange.current ??= api.oauthComplete(provider, code, state)
    oauthExchange.current.then((next) => {
      if (active) closeAuth(next)
    }).catch((reason: unknown) => {
      if (!active) return
      setOAuthError(errorText(reason))
      setOAuthReturn(null)
    })
    return () => { active = false }
  }, [closeAuth, oauthReturn, session])

  const toggleTheme = () => {
    const next = dark ? 'light' : 'dark'
    localStorage.setItem(themeKey, next)
    setTheme(next)
  }

  return <>
    {!oauthReturn && <div hidden={Boolean(authMode && !session)}>
      <Workspace key={session?.email ?? 'demo'} session={session} authOpen={Boolean(authMode && !session)} dark={dark} onTheme={toggleTheme}
        onSignIn={openAuth} onSignOut={() => saveSession(null)} onExpired={expired}
        onPasswordChanged={(token) => { if (session) saveSession({ ...session, token }) }} />
    </div>}
    {authMode && !session && <AuthPage mode={authMode} returnPath={authReturnPath(false)} oauthReturnPath={authReturnPath()} expiredEmail={expiredEmail}
      reason={typeof history.state?.authReason === 'string' ? history.state.authReason : undefined}
      dark={dark} onTheme={toggleTheme} onBack={() => closeAuth()} onSession={closeAuth}
      oauthCallback={oauthReturn?.provider ?? null} oauthError={oauthError} onDismissOAuthError={() => setOAuthError('')}
      onMode={(mode) => { history.replaceState(history.state, '', authPaths[mode]); setAuthMode(mode) }} />}
  </>
}

const questionIdeas = [
  { label: 'Кратко пересказать', question: 'Кратко перескажи основные идеи в моих документах.' },
  { label: 'Выделить шаги', question: 'Какие практические шаги описаны в документах?' },
  { label: 'Найти связанные темы', question: 'Какие темы повторяются в нескольких документах?' },
]

function Welcome() {
  const [firstVisit] = useState(() => !readTab('documind-welcome-seen'))
  useEffect(() => {
    if (firstVisit) saveTab('documind-welcome-seen', '1')
  }, [firstVisit])
  return <section className="welcome" aria-labelledby="welcome-title" data-intro={firstVisit}>
    <div className="welcome-hero">
      <img className="hero-art" src="/archive.webp" alt="" fetchPriority="high" />
      <div className="hero-text">
        <h1 id="welcome-title">Спросите<br className="hero-break" /> документы</h1>
        <p>Ответы со ссылками на источники.</p>
      </div>
      <div className="archive-stack" aria-hidden="true">
        <div className="archive-leaf leaf-back" />
        <div className="archive-leaf leaf-middle" />
        <div className="archive-leaf leaf-front">
          <div className="leaf-letterhead"><BookOpen /><span /></div>
          <div className="leaf-lines"><i /><i /><i /><i /></div>
          <span className="leaf-reference">1</span>
        </div>
      </div>
    </div>
  </section>
}

function StarterActions({ demo, ready, onQuestion, onUpload }: {
  demo: boolean; ready: boolean; onQuestion: (value: string) => void; onUpload: () => void
}) {
  const menu = useId()
  const note = useId()
  const label = demo ? 'Попробовать на примере' : 'Идеи для вопроса'
  return <div className="starter-actions">
    {(demo || ready) && <>
      <button type="button" className="button secondary" popoverTarget={menu}>
        <BookOpen size={16} aria-hidden />{label}<ChevronDown size={14} aria-hidden />
      </button>
      <div className="export-options starter-menu" popover="auto" id={menu} aria-label={label}>
        {(demo ? examples : questionIdeas).map(({ label: prompt, question }) => <button key={prompt} type="button"
          className="button subtle" popoverTarget={menu} popoverTargetAction="hide" onClick={() => onQuestion(question)}>{prompt}</button>)}
      </div>
    </>}
    <button className="button primary" type="button" onClick={onUpload} aria-describedby={demo ? note : undefined}>
      <Upload size={16} aria-hidden />Задать вопрос по своему файлу
    </button>
    {demo && <span className="starter-note" id={note}>Для своего файла нужен аккаунт</span>}
  </div>
}

function conversationHeading(title: string, firstQuestion?: string) {
  const question = firstQuestion?.replace(/\s+/g, ' ').trim()
  const automatic = question && title === Array.from(question).slice(0, 60).join('')
  if (!automatic) return title
  const status = question.match(/\bHTTP\s+[1-5]\d{2}\b/i)?.[0]
  if (status) return status.toUpperCase()
  const sample = examples.find((item) => item.question === question)
  if (sample) return sample.label
  const subject = question.replace(/^(?:подскажите[,\s]+)?(?:(?:что делать,? если|что нужно|как|почему)\s+)?/i, '').replace(/[?!.]+$/, '')
  const short = subject.match(/^.{1,36}(?=\s|$)/u)?.[0] ?? subject.slice(0, 36)
  return short ? short[0].toLocaleUpperCase() + short.slice(1) : 'Диалог'
}

type DeleteRequest = { type: 'conversation'; item: Conversation } | { type: 'document'; item: Document } | { type: 'profile'; item: OwnProfile }

function Workspace({ session, authOpen, dark, onTheme, onSignIn, onSignOut, onExpired, onPasswordChanged }: {
  session: Session | null; authOpen: boolean; dark: boolean; onTheme: () => void; onSignIn: (reason?: string) => void
  onSignOut: () => void; onExpired: () => void
  onPasswordChanged: (token: string) => void
}) {
  const state = useWorkspace(session, onExpired)
  const {
    active, documents, error, resourceError, loadingResources, history, profiles, ownProfiles, loadingConversation, unavailable,
    messages, scope, stage, steps, streaming, newConversation, openConversation, refresh, report, send, stop, updateConversation, demoDetails,
    setError, setScope, setDocuments, setHistory, setOwnProfiles, setFeedback,
  } = state
  const desktopNav = useMedia('(min-width: 760px)')
  const desktopPanel = useMedia('(min-width: 1120px)')
  const signedIn = Boolean(session)
  const token = session?.token
  const [page, setPage] = useState<Page>(() => currentPage(signedIn))
  const [linkedAnswer, setLinkedAnswer] = useState(() => readChatLink(locationPath())?.answerId)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem(sidebarKey) === 'true')
  const [account, setAccount] = useState<Account | null>(null)
  const [accountError, setAccountError] = useState('')
  const [accountRetry, setAccountRetry] = useState(0)
  const [drawer, setDrawer] = useState<'nav' | 'materials' | null>(null)
  const [panelVisible, setPanelVisible] = useState(true)
  const [panelTab, setPanelTab] = useState<Panel>('documents')
  const [tool, setTool] = useState<{ kind: 'pdf'; documentId: string; source: Source }
    | { kind: 'draft'; key: string; value: string; saved: boolean }
    | { kind: 'source'; documentId: string; title: string; chunkId?: string; excerpt?: string } | null>(null)
  const [previewedDocument, setPreviewedDocument] = useState<Document | null>(null)
  const [selectedSource, setSelectedSource] = useState<{ id: string; number?: number; revision: number; origin?: CitationOrigin } | null>(null)
  const questionKey = `documind-question:${session?.email ?? 'demo'}`
  const [draft, setDraft] = useState(() => readTab(questionKey) ?? '')
  const [editing, setEditing] = useState<Message | null>(null)
  const [historySearch, setHistorySearch] = useState(false)
  const [renaming, setRenaming] = useState<Conversation | null>(null)
  const [uploading, setUploading] = useState(false)
  const [notice, setNotice] = useState('')
  const [deleting, setDeleting] = useState<DeleteRequest | null>(null)
  const [profileEdit, setProfileEdit] = useState<{ item: OwnProfile | null } | null>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const scrollArea = useRef<HTMLDivElement>(null)
  const chatScrollTop = useRef(0)
  const previousPage = useRef(page)
  const mainContent = useRef<HTMLElement>(null)
  const pageView = useRef<HTMLDivElement>(null)
  const panelOpenButton = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const panelReturnFocus = useRef(false)
  const panelOpenFromButton = useRef(false)
  const toolFocus = useRef(false)
  const toolReturnFocus = useRef(false)
  const drawerReturnFocus = useRef(false)
  const incomingAnswerIndex = useRef<number | null>(null)
  const incomingQuestionIndex = useRef<number | null>(null)
  const materialsTrigger = useRef<(() => HTMLElement | null) | null>(null)
  const inlineTrigger = useRef<(() => HTMLElement | null) | null>(null)
  const stickToEnd = useRef(true)
  const focusedAnswer = messages.find((item) => item.id === selectedSource?.id) ??
    messages.findLast((item) => item.role === 'assistant' && !item.pending && item.citations.length > 0)
  const accountOpen = page === 'account'
  const latestQuestion = messages.findLast((item) => item.role === 'user')
  const preview = documents.find((item) => item.id === previewedDocument?.id) ?? previewedDocument

  useLayoutEffect(() => { saveTab(questionKey, draft) }, [draft, questionKey])

  const syncLocation = useEffectEvent((initial: boolean) => {
    if (currentAuthPage()) return
    const next = currentPage(signedIn)
    setPage(next)
    setDrawer(null)
    setPreviewedDocument(null)
    if (next !== 'chat') return
    const link = readChatLink(locationPath())
    setLinkedAnswer(link?.answerId)
    if (link?.private && !signedIn) return
    if (link && (initial || link.id !== active?.id)) {
      resetChatTools()
      void openConversation(link.id)
    } else if (!link && active) {
      resetChatTools()
      newConversation()
    }
  })

  useEffect(() => {
    if (authOpen) return
    const legacyKey = `documind-active:${session?.email ?? 'demo'}`
    if (location.pathname === '/') {
      const legacy = readTabJson<Conversation>(legacyKey)
      const link = legacy && readChatLink(chatPath(legacy.id))
      if (link && link.private === signedIn) window.history.replaceState(null, '', chatPath(link.id))
    }
    saveTab(legacyKey, 'null')
    syncLocation(true)
    const handleBack = () => syncLocation(false)
    window.addEventListener('popstate', handleBack)
    return () => window.removeEventListener('popstate', handleBack)
  }, [authOpen, session?.email, signedIn])

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (currentAuthPage() || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      setDrawer(null)
      setHistorySearch(true)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    setAccountError('')
    api.account(token, controller.signal).then((value) => {
      if (!controller.signal.aborted) setAccount(value)
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return
      if (reason instanceof ApiError && reason.status === 401) onExpired()
      else setAccountError(errorText(reason))
    })
    return () => controller.abort()
  }, [token, accountOpen, accountRetry, onExpired])

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(''), 4200)
    return () => window.clearTimeout(timeout)
  }, [notice])

  useLayoutEffect(() => {
    const view = scrollArea.current
    if (view && messages.length) {
      view.scrollTop = stickToEnd.current ? view.scrollHeight : chatScrollTop.current
    }
  }, [messages, stage, page])

  useLayoutEffect(() => {
    if (previousPage.current === page) return
    previousPage.current = page
    if (mainContent.current) mainContent.current.scrollTop = 0
    pageView.current?.classList.add('page-entering')
  }, [page])

  useEffect(() => {
    const view = scrollArea.current
    if (!view || linkedAnswer) return
    const observer = new ResizeObserver(() => {
      if (stickToEnd.current) view.scrollTop = view.scrollHeight
    })
    observer.observe(view)
    return () => observer.disconnect()
  }, [page, linkedAnswer])

  function navigate(next: Page, target?: string) {
    setDrawer(null)
    setPage(next)
    const destination = target ?? (next === 'chat' && active ? chatPath(active.id) : pagePaths[next])
    if (locationPath() !== destination) window.history.pushState(null, '', destination)
    setLinkedAnswer(readChatLink(destination)?.answerId)
  }

  function toggleSidebar() {
    const next = !sidebarCollapsed
    localStorage.setItem(sidebarKey, String(next))
    setSidebarCollapsed(next)
  }

  const copyError = () => setError('Браузер заблокировал копирование. Выделите текст и скопируйте вручную.')
  const exportError = () => setError('Не удалось подготовить файл. Попробуйте снова.')

  function resetChatTools() {
    incomingAnswerIndex.current = null
    incomingQuestionIndex.current = null
    setEditing(null)
    setTool(null)
    setSelectedSource(null)
    setPanelTab('documents')
    stickToEnd.current = true
    chatScrollTop.current = 0
  }

  function revealIncomingAnswer(element: HTMLElement, index: number) {
    if (incomingAnswerIndex.current !== index) return
    incomingAnswerIndex.current = null
    element.classList.add('incoming-answer')
  }

  function revealIncomingQuestion(element: HTMLDivElement | null) {
    if (!element || incomingQuestionIndex.current === null) return
    incomingQuestionIndex.current = null
    element.classList.add('incoming-question')
  }

  function startNew() {
    navigate('chat', pagePaths.chat)
    newConversation()
    setDraft('')
    resetChatTools()
  }

  function open(item: Conversation) {
    if (page === 'chat' && active?.id === item.id && !loadingConversation && !error) {
      setDrawer(null)
      return
    }
    navigate('chat', chatPath(item.id))
    setDraft('')
    resetChatTools()
    void openConversation(item.id)
  }

  function showSource(item: Message, number: number | undefined, trigger: HTMLElement, pointer = false) {
    if (desktopPanel && number === undefined && selectedSource?.id === item.id && panelVisible && panelTab === 'sources' && !tool) {
      setPanelTab('documents')
      setSelectedSource(null)
      return
    }
    if (!desktopPanel && selectedSource?.id === item.id && (number === undefined || selectedSource.number === number)) {
      closeInlineSources()
      return
    }
    const article = trigger.closest('.answer')
    const citationIndex = article ? Array.from(article.querySelectorAll('.citation')).indexOf(trigger) : -1
    if (!desktopPanel) inlineTrigger.current = () => trigger.isConnected ? trigger
      : article?.querySelectorAll<HTMLElement>('.citation').item(citationIndex) ?? null
    setTool(null)
    const bounds = pointer && desktopPanel && panelVisible && !tool ? trigger.getBoundingClientRect() : null
    const origin = bounds ? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 } : undefined
    setSelectedSource((previous) => ({ id: item.id, number: number ?? item.citations[0]?.number, revision: (previous?.revision ?? 0) + 1, origin }))
    if (desktopPanel) {
      setPanelTab('sources')
      setPanelVisible(true)
    }
  }

  function selectCitation(item: Message, number: number) {
    setSelectedSource((previous) => ({ id: item.id, number: previous?.id === item.id && previous.number === number ? undefined : number,
      revision: (previous?.revision ?? 0) + 1 }))
  }

  function closeInlineSources() {
    setSelectedSource(null)
    const findTrigger = inlineTrigger.current
    inlineTrigger.current = null
    requestAnimationFrame(() => {
      if (!inlineTrigger.current) findTrigger?.()?.focus({ preventScroll: true })
    })
  }

  function closePanel() {
    panelReturnFocus.current = true
    setPanelVisible(false)
  }

  function closeMaterials() {
    drawerReturnFocus.current = true
    setDrawer(null)
    setTool(null)
  }

  function showTool(next: NonNullable<typeof tool>, trigger?: HTMLElement | null) {
    toolFocus.current = true
    setTool(next)
    if (desktopPanel) setPanelVisible(true)
    else {
      if (trigger && drawer !== 'materials') materialsTrigger.current = () => trigger.isConnected ? trigger : null
      setDrawer('materials')
    }
  }

  function openDraft(item: Message, trigger: HTMLElement | null) {
    const key = `documind-draft:${session?.email ?? 'demo'}:${item.id}`
    const value = readTab(key) ?? answerMarkdown(item)
    showTool({ kind: 'draft', key, value, saved: saveTab(key, value) }, trigger)
  }

  function openSource(item: Source, excerpt: string | undefined, trigger: HTMLButtonElement) {
    const documentId = item.document_id
    if (!documentId) return
    const pdf = token && (item.page_number || documents.some((document) =>
      document.id === documentId && document.original_filename?.toLowerCase().endsWith('.pdf')))
    if (pdf) showTool({ kind: 'pdf', documentId, source: item }, trigger)
    else if (item.chunk_id || !token) showTool({ kind: 'source', documentId, chunkId: item.chunk_id ?? undefined, title: item.document_title, excerpt }, trigger)
    else setError('Исходный фрагмент недоступен. Цитата сохранена в диалоге.')
  }

  function openDemoDocument(item: Document) {
    showTool({ kind: 'source', documentId: item.id, title: item.title })
  }

  function chooseFiles() {
    if (!session) { setDrawer(null); onSignIn('Войдите, чтобы загрузить свой документ и задать по нему вопрос.'); return }
    fileInput.current?.click()
  }

  async function uploadFiles(files: File[]) {
    if (!session || uploading || !files.length) return
    setUploading(true)
    setError('')
    let added = 0
    const failures: string[] = []
    try {
      for (const file of files) {
        try {
          const document = await api.upload(session.token, file)
          added += 1
          setDocuments((previous) => [document, ...previous.filter((item) => item.id !== document.id)])
        } catch (reason) {
          if (reason instanceof ApiError && reason.status === 401) { onExpired(); return }
          failures.push(`${file.name} — ${errorText(reason)}`)
        }
      }
      if (added) setNotice(added === 1 ? 'Файл поставлен в очередь на индексацию.' : `Файлы поставлены в очередь: ${added}.`)
      if (failures.length) {
        await refresh()
        setError(failures.join('\n'))
      }
    } finally { setUploading(false) }
  }

  function submit(question: string, action?: TurnAction, newScope?: Scope) {
    if (!question.trim() || loadingConversation || streaming || unavailable) return
    incomingQuestionIndex.current = action?.mode === 'retry' ? null : messages.length
    incomingAnswerIndex.current = messages.length + (action?.mode === 'retry' ? 0 : 1)
    stickToEnd.current = true
    if (action?.mode !== 'retry') {
      if (draft.trim() === question.trim() || editing) setDraft('')
      setEditing(null)
    }
    setSelectedSource(null)
    void send(question.trim(), () => {
      if (action?.mode === 'retry') return
      setDraft((current) => current || question)
      if (action?.mode === 'edit') setEditing(action.message)
    }, (id) => navigate('chat', chatPath(id)), action, newScope)
  }

  function searchAll(item: Message) {
    const question = messages.find((message) => message.id === item.reply_to)
    if (!question) return
    const all: Scope = { mode: 'documents', ids: [] }
    setScope(all)
    submit(question.content, undefined, all)
  }

  function editQuestion(item: Message) {
    setEditing(item)
    setDraft(item.content)
    setScope(scopeForMessage(item.search_scope, scope))
    textarea.current?.focus()
  }

  async function confirmDelete() {
    if (!deleting || !session) return
    setError('')
    try {
      if (deleting.type === 'conversation') {
        if (active?.id === deleting.item.id) startNew()
        await api.deleteConversation(session.token, deleting.item.id)
        setHistory((previous) => previous.filter((item) => item.id !== deleting.item.id))
        setNotice('Диалог удалён.')
      } else if (deleting.type === 'document') {
        await api.deleteDocument(session.token, deleting.item.id)
        setDocuments((previous) => previous.filter((item) => item.id !== deleting.item.id))
        if (scope.mode !== 'web') setScope({ ...scope, ids: scope.ids.filter((id) => id !== deleting.item.id) })
        setNotice('Документ удалён.')
      } else {
        await api.deleteProfile(session.token, deleting.item.id)
        setOwnProfiles((previous) => previous.filter((item) => item.id !== deleting.item.id))
        if (scope.mode !== 'documents' && scope.personal && scope.profile === deleting.item.id) {
          setScope({ ...scope, profile: profiles.find((item) => item.is_default)?.name ?? '', personal: false })
        }
        setNotice('Список удалён.')
      }
    } catch (reason) { report(reason) }
  }

  const compactSidebar = desktopNav && sidebarCollapsed
  const activeLabel = active ? conversationHeading(active.title, messages.find((item) => item.role === 'user')?.content) : undefined
  const sidebar = <Sidebar page={page} history={history} activeId={active?.id} session={session}
    displayName={account?.display_name} compact={compactSidebar} activeLabel={activeLabel}
    loading={loadingResources} onPage={navigate} onNew={startNew} onOpen={open}
    onDelete={(item) => { setDrawer(null); setDeleting({ type: 'conversation', item }) }}
    onSearch={() => { setDrawer(null); setHistorySearch(true) }}
    onPin={(item) => { void updateConversation(item, { pinned: !item.pinned }).catch(report) }}
    onRename={(item) => { setDrawer(null); setRenaming(item) }}
    onAccount={() => { setDrawer(null); if (session) navigate('account'); else onSignIn() }} />
  const panelStageKey = tool
    ? tool.kind === 'pdf' ? `pdf:${tool.documentId}:${tool.source.page_number ?? ''}`
      : tool.kind === 'source' ? `source:${tool.documentId}:${tool.chunkId ?? ''}`
        : `draft:${tool.key}`
    : 'materials'
  const materials = (inDrawer: boolean) => <div className={`panel-stage${tool ? ' panel-stage-tool' : ''}`}
    key={panelStageKey}>
    {tool ? <WorkspaceTool
      title={tool.kind === 'pdf' ? tool.source.document_title : tool.kind === 'source' ? tool.title : 'Черновик'} drawer={inDrawer}
      onBack={() => {
        if (inDrawer && selectedSource) closeMaterials()
        else {
          toolReturnFocus.current = true
          setTool(null)
        }
      }} onClose={closePanel}>
      <AsyncContent key={tool.kind} label="Не удалось открыть рабочие материалы.">
        {tool.kind === 'draft' ? <Suspense fallback={<p className="workspace-tool-foot" role="status">Открываю черновик…</p>}>
          <DraftEditor key={tool.key} value={tool.value} saved={tool.saved} onError={exportError} onChange={(value) => {
            setTool({ ...tool, value, saved: saveTab(tool.key, value) })
          }} />
        </Suspense> : tool.kind === 'source' ? <SourceReader key={`${tool.documentId}:${tool.chunkId ?? ''}`}
          documentId={tool.documentId} chunkId={tool.chunkId} excerpt={tool.excerpt} token={token} onExpired={onExpired} />
          : token && <Suspense fallback={<p className="workspace-tool-foot" role="status">Открываю PDF…</p>}>
            <PdfViewer key={`${tool.documentId}-${tool.source.page_number ?? tool.source.number}`}
              token={token} documentId={tool.documentId} citation={tool.source} onExpired={onExpired} />
          </Suspense>}
      </AsyncContent>
    </WorkspaceTool> : <Materials tab={panelTab} onTab={setPanelTab} documents={documents} loading={loadingResources}
      sources={focusedAnswer?.citations ?? []} current={focusedAnswer?.id === selectedSource?.id ? selectedSource?.number : undefined}
      answer={focusedAnswer?.content ?? ''} focusVersion={selectedSource?.revision}
      onFocus={(number) => { if (focusedAnswer) selectCitation(focusedAnswer, number) }}
      onLibrary={() => navigate('library')} onUpload={chooseFiles}
      onSource={openSource} onDemoDocument={openDemoDocument}
      onClose={() => { if (inDrawer) closeMaterials(); else closePanel() }} demo={!session} drawer={inDrawer} />}
  </div>

  const heading = page === 'chat' ? active?.title ?? 'Диалоги'
    : { library: 'Библиотека', profiles: 'Сайты для поиска', account: 'Профиль' }[page]
  const headerTitle = page === 'chat' ? activeLabel ?? heading : heading
  const showAside = page === 'chat' && desktopPanel && panelVisible
  const showingError = error || resourceError
  const atStart = page === 'chat' && !loadingConversation && !messages.length && !active

  useEffect(() => {
    if (showAside && panelOpenFromButton.current) {
      panelOpenFromButton.current = false
      const content = panel.current?.querySelector<HTMLElement>('.right-panel-surface button:not([disabled])')
      if (content) content.focus({ preventScroll: true })
      else panel.current?.focus({ preventScroll: true })
      return
    }
    if (showAside || !panelReturnFocus.current) return
    panelReturnFocus.current = false
    panelOpenButton.current?.focus({ preventScroll: true })
  }, [showAside])

  useEffect(() => {
    if (!tool || !toolFocus.current) return
    const target = panel.current?.querySelector<HTMLElement>('.workspace-tool-head button')
      ?? document.querySelector<HTMLElement>('.drawer-right[open] .workspace-tool-head button')
    if (!target) return
    toolFocus.current = false
    target.focus({ preventScroll: true })
  }, [tool, showAside])

  useEffect(() => {
    if (tool || !toolReturnFocus.current) return
    toolReturnFocus.current = false
    if (showAside) {
      if (selectedSource) return
      const target = panel.current?.querySelector<HTMLElement>('.panel-title .icon-button, .panel-tabs button')
      target?.focus({ preventScroll: true })
      return
    }
    if (drawer === 'materials') {
      const target = document.querySelector<HTMLElement>('.drawer-right .dialog-heading .icon-button')
      target?.focus({ preventScroll: true })
    }
  }, [tool, showAside, selectedSource, drawer])

  return <div className={`workspace${showAside ? ' with-materials' : ''}${compactSidebar ? ' with-compact-sidebar' : ''}${tool ? ' with-tool' : ''}`}>
    <a className="skip-link" href="#workspace-main">К содержимому</a>
    {desktopNav && <aside id="workspace-sidebar" className="sidebar">{sidebar}</aside>}
    <header className="topbar">
      <div className="topbar-leading">
        {desktopNav ? <button className="icon-button sidebar-toggle" type="button" aria-expanded={!sidebarCollapsed}
          aria-controls="workspace-sidebar" aria-label={sidebarCollapsed ? 'Развернуть боковую панель' : 'Свернуть боковую панель'}
          title={sidebarCollapsed ? 'Развернуть боковую панель' : 'Свернуть боковую панель'} onClick={toggleSidebar}>
          <span className="toggle-glyph" data-flipped={sidebarCollapsed} aria-hidden="true">
            <PanelLeftClose size={19} /><PanelLeftOpen size={19} />
          </span>
        </button> : <button className="icon-button mobile-nav" type="button" aria-label="Открыть меню" onClick={() => setDrawer('nav')}><Menu size={22} /></button>}
        <div className="breadcrumb"><BookOpen size={17} strokeWidth={1.75} /><span className="breadcrumb-root">Рабочее пространство</span>
          <ChevronRight className="breadcrumb-separator" size={14} /><strong title={headerTitle}>{headerTitle}</strong></div>
      </div>
      <div className="topbar-actions">
        {!session && <span className="demo-label"><span />Демо</span>}
        {page === 'chat' && active?.created_at && !unavailable && <ExportMenu title={heading}
          markdown={messages.some((item) => !item.pending) ? transcriptMarkdown(heading, messages) : ''}
          label="Действия с диалогом" iconOnly onError={exportError}
          permalink={{ url: location.origin + chatPath(active.id), label: 'Копировать ссылку на диалог', onError: copyError }} />}
        <button className="icon-button" type="button" onClick={onTheme}
          title={dark ? 'Светлая тема' : 'Тёмная тема'} aria-label={dark ? 'Включить светлую тему' : 'Включить тёмную тему'}>
          <span className="toggle-glyph theme-glyph" data-flipped={dark} aria-hidden="true">
            <Moon size={18} /><Sun size={19} />
          </span>
        </button>
        {page === 'chat' && <button ref={panelOpenButton} className="icon-button" type="button"
          aria-expanded={showAside || drawer === 'materials'}
          aria-controls={desktopPanel ? 'workspace-materials' : undefined}
          aria-label={showAside ? 'Скрыть панель материалов' : 'Открыть рабочие материалы'}
          onClick={(event) => {
            if (showAside) setPanelVisible(false)
            else if (desktopPanel) { panelOpenFromButton.current = true; setPanelVisible(true) }
            else {
              const opener = event.currentTarget
              materialsTrigger.current = () => opener
              setDrawer('materials')
            }
          }}><span className="toggle-glyph" data-flipped={showAside} aria-hidden="true">
            <PanelRightOpen size={20} /><PanelRightClose size={20} />
          </span></button>}
        {!session && <button className="button secondary guest-login" type="button" onClick={() => onSignIn()}>Войти</button>}
      </div>
    </header>
    <main id="workspace-main" ref={mainContent} tabIndex={-1} className={`main ${page === 'chat' ? 'chat-main' : 'manage-main'}${atStart ? ' chat-start' : ''}`}>
      {showingError && <div className="app-alert" role="alert">
        <CircleAlert size={18} /><span>{showingError}</span>
        {!error && <button className="text-button" type="button" onClick={() => void refresh()}>Повторить</button>}
        {error && page === 'chat' && !streaming && latestQuestion && messages.at(-1)?.id === latestQuestion.id &&
          <button type="button" className="text-button" onClick={() => submit(latestQuestion.content, { mode: 'retry', message: latestQuestion })}>
            Повторить запрос
          </button>}
        {error && <button className="icon-button" type="button" onClick={() => setError('')} aria-label="Скрыть сообщение"><X size={16} /></button>}
      </div>}
      <div className="page-view" ref={pageView} key={page}>
      {page === 'chat' && <>
        <div ref={scrollArea} className="chat-scroll" onScroll={(event) => {
          const view = event.currentTarget
          chatScrollTop.current = view.scrollTop
          stickToEnd.current = view.scrollHeight - view.scrollTop - view.clientHeight < 110
        }}>
          {loadingConversation ? <p className="chat-status" role="status"><LoaderCircle className="spin" size={19} /> Загружаю диалог…</p>
            : atStart ? (!authOpen && <Welcome />)
            : <div className="transcript">
              <h1 className="sr-only">{heading}</h1>
              {!messages.length && <p className="chat-status">
                <History size={19} />{error ? 'Откройте диалог повторно из истории.' : 'Задайте первый вопрос в этом диалоге.'}
              </p>}
              {messages.map((item, index) => {
                if (item.role === 'user') return <div className="user-message" key={item.id}
                  ref={incomingQuestionIndex.current === index ? revealIncomingQuestion : undefined}>
                  <div className="prompt-heading"><span>{item.reply_to ? 'Вы · изменённый вопрос' : 'Вы'}</span>
                    <div className="prompt-actions">
                      {latestQuestion?.id === item.id && <>
                        <button className="icon-button" type="button" disabled={streaming} title="Изменить вопрос"
                          aria-label="Изменить вопрос" onClick={() => editQuestion(item)}><Pencil size={15} /></button>
                        <button className="icon-button" type="button" disabled={streaming} title="Повторить запрос"
                          aria-label="Повторить запрос" onClick={() => submit(item.content, { mode: 'retry', message: item })}><RotateCcw size={15} /></button>
                      </>}
                      <CopyButton value={item.content} label="Копировать вопрос" iconOnly onError={copyError} />
                    </div>
                  </div>
                  <p>{item.content}</p>
                </div>
                const selection = selectedSource?.id === item.id ? selectedSource : null
                const sourcesOpen = Boolean(selection && (!desktopPanel || (panelVisible && panelTab === 'sources' && !tool)))
                const inlineSources = selection && !desktopPanel ? <section className="inline-citations" aria-label="Источники ответа"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') { event.preventDefault(); closeInlineSources() }
                  }}>
                  <div className="inline-citations-head"><h2>Источники</h2>
                    <button className="icon-button" type="button" aria-label="Свернуть источники" onClick={closeInlineSources}><X size={18} aria-hidden /></button>
                  </div>
                  <CitationList sources={item.citations} answer={item.content} current={selection.number}
                    focusVersion={selection.revision} demo={!session} onFocus={(number) => selectCitation(item, number)} onSource={openSource} />
                </section> : undefined
                return <AsyncContent key={item.id} label="Не удалось загрузить оформление ответа." text={item.content}>
                  <Suspense fallback={<p className="thinking" role="status">Загружаю ответ…</p>}>
                    <Answer message={item} stage={stage} steps={steps} inlineSources={inlineSources}
                      onFirstText={(element) => revealIncomingAnswer(element, index)}
                      linked={linkedAnswer === item.id}
                      permalink={active ? location.origin + chatPath(active.id, item.id) : undefined}
                      selectedCitation={sourcesOpen ? selection?.number : undefined} sourcesOpen={sourcesOpen}
                      onCitation={(number, trigger, pointer) => showSource(item, number, trigger, pointer)} onSources={(trigger) => showSource(item, undefined, trigger)}
                      onCopyError={copyError} onExportError={exportError} onDraft={(trigger) => openDraft(item, trigger)}
                      onFeedback={token && active ? (value) => setFeedback(item.id, value) : undefined}
                      onSearchAll={!streaming && item.reply_to && item.content.trim() === filteredAnswer ? () => searchAll(item) : undefined} />
                  </Suspense>
                </AsyncContent>
              })}
            </div>}
        </div>
        <div className="composer-wrap">
          {atStart && <StarterActions demo={!session} ready={documents.some((item) => item.status === 'ready')}
            onQuestion={submit} onUpload={chooseFiles} />}
          {editing && <div className="edit-prompt"><span><Pencil size={15} />Редактирование последнего вопроса</span>
            <button type="button" className="text-button" onClick={() => { setEditing(null); setDraft('') }}>Отмена</button>
          </div>}
          <Composer draft={draft} onDraft={setDraft}
            onSend={() => submit(draft, editing ? { mode: 'edit', message: editing } : undefined)} onStop={stop} onUpload={chooseFiles}
            onSignIn={onSignIn} scope={scope} onScope={setScope} documents={documents} profiles={profiles}
            ownProfiles={ownProfiles} demo={!session} streaming={streaming} disabled={loadingConversation || unavailable} input={textarea} />
        </div>
      </>}
      {page === 'library' && <LibraryPage documents={documents} demo={!session} uploading={uploading}
        loading={loadingResources} onUpload={chooseFiles} onFiles={(files) => void uploadFiles(files)}
        onDelete={(item) => setDeleting({ type: 'document', item })} onOpen={setPreviewedDocument} />}
      {page === 'profiles' && <ProfilesPage presets={profiles} own={ownProfiles} demo={!session} loading={loadingResources}
        onNew={() => { if (session) setProfileEdit({ item: null }); else onSignIn('Войдите, чтобы создать свой список сайтов.') }}
        onEdit={(item) => setProfileEdit({ item })} onDelete={(item) => setDeleting({ type: 'profile', item })}
        onUse={(profile, personal) => {
          if (!session) {
            onSignIn('Войдите, чтобы искать по выбранному списку сайтов.')
            return
          }
          navigate('chat')
          setScope({ mode: 'web', profile, personal })
          requestAnimationFrame(() => textarea.current?.focus())
        }} />}
      {page === 'account' && token && <AccountPage account={account} loadError={accountError} token={token}
        retry={() => setAccountRetry((previous) => previous + 1)} onAccount={setAccount} onPasswordChanged={onPasswordChanged}
        onExpired={onExpired} onSignOut={() => { navigate('chat'); onSignOut() }} />}
      </div>
    </main>
    {desktopPanel && <aside id="workspace-materials" ref={panel} tabIndex={-1} className={`right-panel${showAside ? ' is-open' : ''}`} aria-label="Рабочие материалы"
      aria-hidden={!showAside} inert={!showAside}>
      <div className="right-panel-surface">{materials(false)}</div>
    </aside>}
    <CitationFlight origin={showAside && panelTab === 'sources' && !tool ? selectedSource?.origin : undefined} number={selectedSource?.number} />
    {!desktopNav && <Dialog open={drawer === 'nav'} title="Меню" className="drawer drawer-left" onClose={() => setDrawer(null)}>{sidebar}</Dialog>}
    {!desktopPanel && <Dialog open={drawer === 'materials'} title="Рабочие материалы"
      className={`drawer drawer-right${tool ? ' drawer-tool' : ''}`}
      onClose={closeMaterials} onClosed={() => {
        const restore = drawerReturnFocus.current
        drawerReturnFocus.current = false
        const findTrigger = materialsTrigger.current
        materialsTrigger.current = null
        if (restore) findTrigger?.()?.focus({ preventScroll: true })
      }}>{materials(true)}</Dialog>}
    <Dialog open={Boolean(preview)} title={preview?.title ?? ''} className="document-preview" onClose={() => setPreviewedDocument(null)}>
      {preview && (token ? <LibraryReader key={preview.id} document={preview} token={token} onExpired={onExpired} />
        : <SourceReader key={preview.id} documentId={preview.id} onExpired={onExpired} />)}
    </Dialog>
    <input className="sr-only" type="file" ref={fileInput} tabIndex={-1} aria-label="Выбрать файлы"
      accept=".pdf,.md,.markdown,.txt" multiple onChange={(event) => {
        void uploadFiles(Array.from(event.target.files ?? []))
        event.target.value = ''
      }} />
    <div className="toast-region" role="status">{notice && <span>{notice}</span>}</div>
    {historySearch && <HistorySearch token={token} history={history} demoDetails={demoDetails} onClose={() => setHistorySearch(false)}
      onOpen={open} onError={report} />}
    {renaming && <RenameDialog item={renaming} onClose={() => setRenaming(null)} onSave={async (title) => {
      try { await updateConversation(renaming, { title }) }
      catch (reason) { if (reason instanceof ApiError && reason.status === 401) onExpired(); throw reason }
    }} />}
    {deleting && <ConfirmDialog
      title={deleting.type === 'conversation' ? 'Удалить диалог?' : deleting.type === 'document' ? 'Удалить документ?' : 'Удалить список?'}
      description={`«${deleting.item.title}» будет удалён из вашего рабочего пространства.`}
      onClose={() => setDeleting(null)} onConfirm={confirmDelete} />}
    {profileEdit && session && <ProfileDialog profile={profileEdit.item} onClose={() => setProfileEdit(null)}
      onSave={async (fields) => {
        try {
          const item = await api.saveProfile(session.token, fields, profileEdit.item?.id)
          setOwnProfiles((previous) => previous.some((entry) => entry.id === item.id)
            ? previous.map((entry) => entry.id === item.id ? item : entry)
            : [...previous, item])
          setNotice('Список сохранён.')
        } catch (reason) {
          if (reason instanceof ApiError && reason.status === 401) onExpired()
          throw new ApiError(reason instanceof ApiError ? reason.status : 0, errorText(reason))
        }
      }} />}
  </div>
}
