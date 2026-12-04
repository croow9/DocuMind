import {
  BookOpen, ChevronRight, CircleAlert, ClipboardList, Code2, FileText, History, LoaderCircle, Menu, Moon,
  PanelLeftClose, PanelLeftOpen, PanelRightOpen, Pencil, Radio, RotateCcw, Sun, Upload, X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AccountPage } from './AccountPage'
import { Composer } from './Composer'
import { CopyButton } from './CopyButton'
import { AuthDialog, ConfirmDialog, Dialog, ProfileDialog } from './Dialog'
import { ExportMenu } from './ExportMenu'
import { HistorySearch, RenameDialog } from './HistoryTools'
import { LibraryPage, Materials, ProfilesPage, Sidebar } from './Panels'
import type { Page, Panel } from './Panels'
import { api, ApiError, errorText, scopeForMessage } from './api'
import type { Account, Conversation, Document, Message, OwnProfile, Session, Source, TurnAction } from './api'
import { demoHistory, examples } from './demo'
import { useWorkspace } from './useWorkspace'
import { WorkspaceTool } from './WorkspaceTools'
import { answerMarkdown, transcriptMarkdown } from './transcriptExport'

const sessionKey = 'documind-session'
const themeKey = 'documind-theme'
const sidebarKey = 'documind-sidebar-collapsed'
const Answer = lazy(() => import('./Answer'))
const PdfViewer = lazy(() => import('./PdfViewer'))
const DraftEditor = lazy(() => import('./DraftEditor'))
const pagePaths = { chat: '/', library: '/library', profiles: '/web-profiles', account: '/profile' } satisfies Record<Page, string>

function currentPage(signedIn: boolean): Page {
  if (location.pathname === pagePaths.account) return signedIn ? 'account' : 'chat'
  if (location.pathname === pagePaths.library) return 'library'
  if (location.pathname === pagePaths.profiles) return 'profiles'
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
  const [auth, setAuth] = useState<'normal' | 'expired' | null>(null)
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

  const expired = useCallback(() => { saveSession(null); setAuth('expired') }, [saveSession])
  const toggleTheme = () => {
    const next = dark ? 'light' : 'dark'
    localStorage.setItem(themeKey, next)
    setTheme(next)
  }

  return <>
    <Workspace key={session?.email ?? 'demo'} session={session} dark={dark} onTheme={toggleTheme}
      onSignIn={() => setAuth('normal')} onSignOut={() => saveSession(null)} onExpired={expired}
      onPasswordChanged={(token) => { if (session) saveSession({ ...session, token }) }} />
    {auth && <AuthDialog expired={auth === 'expired'} onClose={() => setAuth(null)} onSession={(next) => {
      saveSession(next)
      setAuth(null)
    }} />}
  </>
}

const suggestionIcons = [ClipboardList, Code2, Radio]

function Welcome({ demo, ready, loading, onQuestion, onUpload }: {
  demo: boolean; ready: boolean; loading: boolean; onQuestion: (value: string) => void; onUpload: () => void
}) {
  const signedPrompts = [
    { label: 'Кратко пересказать', description: 'Выделите главное', question: 'Кратко перескажи основные идеи в моих документах.' },
    { label: 'Выделить шаги', description: 'Соберите план действий', question: 'Какие практические шаги описаны в документах?' },
    { label: 'Найти связанные темы', description: 'Сопоставьте источники', question: 'Какие темы повторяются в нескольких документах?' },
  ]
  return <section className="welcome" aria-labelledby="welcome-title">
    <div className="welcome-hero">
      <img className="hero-art" src="/archive.webp" alt="" fetchPriority="high" />
      <div className="hero-text">
        <h1 id="welcome-title">Спросите свои<br />документы.</h1>
        <p>Задайте вопрос и получите ответ<br className="hero-break" /> со ссылками на точные фрагменты.</p>
      </div>
    </div>
    {(demo || ready) ? <section className="suggestions" aria-labelledby="suggestions-title">
      <h2 id="suggestions-title">{demo ? 'Попробуйте на примерах' : 'С чего начать'}</h2>
      <div className="suggestion-list">
        {(demo ? examples : signedPrompts).map(({ label, description, question }, index) => {
          const Icon = suggestionIcons[index]
          return <button key={label} type="button" onClick={() => onQuestion(question)} className="suggestion">
            <Icon size={20} strokeWidth={1.7} className="suggestion-icon" />
            <strong>{label}</strong>
            <span>{description}</span>
            <ChevronRight className="suggestion-chevron" size={16} aria-hidden />
          </button>
        })}
      </div>
    </section> : loading ? <p className="chat-status" role="status">
      <LoaderCircle className="spin" size={19} />Загружаю библиотеку…
    </p> : <div className="welcome-empty">
      <FileText size={23} /><div><h2>Добавьте первый документ</h2><p>Загрузите PDF, Markdown или TXT. После индексации задайте вопрос по его содержимому.</p></div>
      <button type="button" className="button secondary" onClick={onUpload}><Upload size={17} />Загрузить файл</button>
    </div>}
  </section>
}

type DeleteRequest = { type: 'conversation'; item: Conversation } | { type: 'document'; item: Document } | { type: 'profile'; item: OwnProfile }

function Workspace({ session, dark, onTheme, onSignIn, onSignOut, onExpired, onPasswordChanged }: {
  session: Session | null; dark: boolean; onTheme: () => void; onSignIn: () => void
  onSignOut: () => void; onExpired: () => void
  onPasswordChanged: (token: string) => void
}) {
  const state = useWorkspace(session, onExpired)
  const {
    active, documents, error, resourceError, loadingResources, history, profiles, ownProfiles, loadingConversation,
    messages, scope, stage, steps, streaming, newConversation, openConversation, refresh, report, send, stop, updateConversation,
    setError, setScope, setDocuments, setHistory, setOwnProfiles,
  } = state
  const desktopNav = useMedia('(min-width: 760px)')
  const desktopPanel = useMedia('(min-width: 1120px)')
  const signedIn = Boolean(session)
  const token = session?.token
  const [page, setPage] = useState<Page>(() => currentPage(signedIn))
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem(sidebarKey) === 'true')
  const [account, setAccount] = useState<Account | null>(null)
  const [accountError, setAccountError] = useState('')
  const [accountRetry, setAccountRetry] = useState(0)
  const [drawer, setDrawer] = useState<'nav' | 'materials' | null>(null)
  const [panelVisible, setPanelVisible] = useState(true)
  const [panelTab, setPanelTab] = useState<Panel>('documents')
  const [tool, setTool] = useState<{ kind: 'pdf'; source: Source } | { kind: 'draft'; key: string; value: string } | null>(null)
  const [selectedSource, setSelectedSource] = useState<{ id: string; number?: number; revision: number } | null>(null)
  const [draft, setDraft] = useState('')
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
  const stickToEnd = useRef(true)
  const focusedAnswer = messages.find((item) => item.id === selectedSource?.id) ??
    messages.findLast((item) => item.role === 'assistant' && item.citations.length > 0)
  const accountOpen = page === 'account'
  const latestQuestion = messages.findLast((item) => item.role === 'user')

  useEffect(() => {
    const handleBack = () => { setPage(currentPage(signedIn)); setDrawer(null) }
    window.addEventListener('popstate', handleBack)
    return () => window.removeEventListener('popstate', handleBack)
  }, [signedIn])

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return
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
    if (view && stickToEnd.current) view.scrollTop = view.scrollHeight
  }, [messages, stage, page])

  function navigate(next: Page) {
    setDrawer(null)
    setPage(next)
    if (location.pathname !== pagePaths[next]) window.history.pushState(null, '', pagePaths[next])
  }

  function toggleSidebar() {
    const next = !sidebarCollapsed
    localStorage.setItem(sidebarKey, String(next))
    setSidebarCollapsed(next)
  }

  const copyError = () => setError('Браузер заблокировал копирование. Выделите текст и скопируйте вручную.')
  const exportError = () => setError('Не удалось подготовить файл. Попробуйте снова.')

  function startNew() {
    navigate('chat')
    newConversation()
    setDraft('')
    setEditing(null)
    setTool(null)
    setSelectedSource(null)
    setPanelTab('documents')
    stickToEnd.current = true
  }

  function open(item: Conversation) {
    if (page === 'chat' && active?.id === item.id && !loadingConversation && !error) {
      setDrawer(null)
      return
    }
    navigate('chat')
    setDraft('')
    setEditing(null)
    setTool(null)
    setSelectedSource(null)
    setPanelTab('documents')
    stickToEnd.current = true
    void openConversation(item)
  }

  function showSource(item: Message, number?: number) {
    setTool(null)
    setSelectedSource((previous) => ({ id: item.id, number, revision: (previous?.revision ?? 0) + 1 }))
    setPanelTab('sources')
    if (desktopPanel) setPanelVisible(true)
    else setDrawer('materials')
  }

  function showTool(next: NonNullable<typeof tool>) {
    setTool(next)
    if (desktopPanel) setPanelVisible(true)
    else setDrawer('materials')
  }

  function openDraft(item: Message) {
    const key = `documind-draft:${session?.email ?? 'demo'}:${item.id}`
    let value = answerMarkdown(item)
    try { value = sessionStorage.getItem(key) ?? value } catch { /* The editor works with storage disabled. */ }
    showTool({ kind: 'draft', key, value })
  }

  function chooseFiles() {
    if (!session) { setDrawer(null); onSignIn(); return }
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

  function submit(question: string, action?: TurnAction) {
    if (!question.trim() || loadingConversation || streaming) return
    stickToEnd.current = true
    if (action?.mode !== 'retry') {
      setDraft('')
      setEditing(null)
    }
    setSelectedSource(null)
    void send(question.trim(), () => {
      if (action?.mode === 'retry') return
      setDraft((current) => current || question)
      if (action?.mode === 'edit') setEditing(action.message)
    }, action)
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
  const sidebar = <Sidebar page={page} history={history} activeId={active?.id} session={session}
    displayName={account?.display_name} compact={compactSidebar}
    loading={loadingResources} onPage={navigate} onNew={startNew} onOpen={open}
    onDelete={(item) => { setDrawer(null); setDeleting({ type: 'conversation', item }) }}
    onSearch={() => { setDrawer(null); setHistorySearch(true) }}
    onPin={(item) => { void updateConversation(item, { pinned: !item.pinned }).catch(report) }}
    onRename={(item) => { setDrawer(null); setRenaming(item) }}
    onAccount={() => { setDrawer(null); if (session) navigate('account'); else onSignIn() }} />
  const materials = (inDrawer: boolean) => tool ? <WorkspaceTool
    title={tool.kind === 'pdf' ? tool.source.document_title : 'Черновик'} drawer={inDrawer}
    onBack={() => setTool(null)} onClose={() => setPanelVisible(false)}>
    {tool.kind === 'draft' ? <Suspense fallback={<p className="workspace-tool-foot" role="status">Открываю черновик…</p>}>
      <DraftEditor key={tool.key} value={tool.value} onError={exportError} onChange={(value) => {
      setTool({ ...tool, value })
      try { sessionStorage.setItem(tool.key, value) } catch { /* Keep the unsaved draft in memory. */ }
      }} />
    </Suspense> : token && <Suspense fallback={<p className="workspace-tool-foot" role="status">Открываю PDF…</p>}>
      <PdfViewer key={`${tool.source.document_id}-${tool.source.page_number ?? tool.source.number}`}
        token={token} source={tool.source} onExpired={onExpired} />
    </Suspense>}
  </WorkspaceTool> : <Materials tab={panelTab} onTab={setPanelTab} documents={documents}
    sources={focusedAnswer?.citations ?? []} current={focusedAnswer?.id === selectedSource?.id ? selectedSource?.number : undefined}
    focusVersion={selectedSource?.revision}
    onFocus={(number) => {
      if (focusedAnswer) setSelectedSource((previous) => ({
        id: focusedAnswer.id,
        number: previous?.id === focusedAnswer.id && previous.number === number ? undefined : number,
        revision: (previous?.revision ?? 0) + 1,
      }))
    }} onLibrary={() => navigate('library')} onUpload={chooseFiles}
    onPdf={(source) => showTool({ kind: 'pdf', source })}
    onExample={() => { open(demoHistory[0]); setPanelTab('sources') }}
    onClose={() => { if (inDrawer) setDrawer(null); else setPanelVisible(false) }} demo={!session} drawer={inDrawer} />

  const heading = page === 'chat' ? active?.title ?? 'Диалоги'
    : { library: 'Библиотека', profiles: 'Веб-профили', account: 'Профиль' }[page]
  const showAside = page === 'chat' && desktopPanel && panelVisible
  const showingError = error || resourceError

  return <div className={`workspace${showAside ? ' with-materials' : ''}${compactSidebar ? ' with-compact-sidebar' : ''}${tool ? ' with-tool' : ''}`}>
    <a className="skip-link" href="#workspace-main">К содержимому</a>
    {desktopNav && <aside id="workspace-sidebar" className="sidebar">{sidebar}</aside>}
    <header className="topbar">
      <div className="topbar-leading">
        {desktopNav ? <button className="icon-button sidebar-toggle" type="button" aria-expanded={!sidebarCollapsed}
          aria-controls="workspace-sidebar" aria-label={sidebarCollapsed ? 'Развернуть боковую панель' : 'Свернуть боковую панель'}
          title={sidebarCollapsed ? 'Развернуть боковую панель' : 'Свернуть боковую панель'} onClick={toggleSidebar}>
          {sidebarCollapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
        </button> : <button className="icon-button mobile-nav" type="button" aria-label="Открыть меню" onClick={() => setDrawer('nav')}><Menu size={22} /></button>}
        <div className="breadcrumb"><BookOpen size={17} strokeWidth={1.75} /><span className="breadcrumb-root">Рабочее пространство</span>
          <ChevronRight className="breadcrumb-separator" size={14} /><strong title={heading}>{heading}</strong></div>
      </div>
      <div className="topbar-actions">
        {!session && <span className="demo-label"><span />Демо</span>}
        {page === 'chat' && messages.some((item) => !item.pending) && <ExportMenu title={heading}
          markdown={transcriptMarkdown(heading, messages)} label="Скачать диалог" iconOnly onError={exportError} />}
        <button className="icon-button" type="button" onClick={onTheme}
          title={dark ? 'Светлая тема' : 'Тёмная тема'} aria-label={dark ? 'Включить светлую тему' : 'Включить тёмную тему'}>
          {dark ? <Sun size={19} /> : <Moon size={18} />}
        </button>
        {page === 'chat' && !showAside && <button className="icon-button" type="button" aria-label="Открыть рабочие материалы"
          onClick={() => { if (desktopPanel) setPanelVisible(true); else setDrawer('materials') }}><PanelRightOpen size={20} /></button>}
      </div>
    </header>
    <main id="workspace-main" tabIndex={-1} className={`main ${page === 'chat' ? 'chat-main' : 'manage-main'}`}>
      {showingError && <div className="app-alert" role="alert">
        <CircleAlert size={18} /><span>{showingError}</span>
        {!error && <button className="text-button" type="button" onClick={() => void refresh()}>Повторить</button>}
        {error && page === 'chat' && !streaming && latestQuestion && messages.at(-1)?.id === latestQuestion.id &&
          <button type="button" className="text-button" onClick={() => submit(latestQuestion.content, { mode: 'retry', message: latestQuestion })}>
            Повторить запрос
          </button>}
        {error && <button className="icon-button" type="button" onClick={() => setError('')} aria-label="Скрыть сообщение"><X size={16} /></button>}
      </div>}
      {page === 'chat' && <>
        <div ref={scrollArea} className="chat-scroll" onScroll={(event) => {
          const view = event.currentTarget
          stickToEnd.current = view.scrollHeight - view.scrollTop - view.clientHeight < 110
        }}>
          {loadingConversation ? <p className="chat-status" role="status"><LoaderCircle className="spin" size={19} /> Загружаю диалог…</p>
            : !messages.length && !active ? <Welcome demo={!session} loading={loadingResources} ready={documents.some((item) => item.status === 'ready')}
              onQuestion={submit} onUpload={chooseFiles} />
            : <div className="transcript">
              <h1 className="sr-only">{heading}</h1>
              {!messages.length && <p className="chat-status">
                <History size={19} />{error ? 'Откройте диалог повторно из истории.' : 'Задайте первый вопрос в этом диалоге.'}
              </p>}
              {messages.map((item) => item.role === 'user' ? <div className="user-message" key={item.id}>
                <div className="prompt-heading"><span>{item.reply_to ? 'Вы · изменённый вопрос' : 'Вы'}</span>
                  <div className="prompt-actions">
                  {latestQuestion?.id === item.id && <>
                    <button className="icon-button" type="button" disabled={streaming} title="Изменить вопрос"
                      aria-label="Изменить вопрос" onClick={() => editQuestion(item)}><Pencil size={15} /></button>
                    <button className="icon-button" type="button" disabled={streaming} title="Повторить запрос"
                      aria-label="Повторить запрос" onClick={() => submit(item.content, { mode: 'retry', message: item })}><RotateCcw size={15} /></button>
                  </>}
                  <CopyButton value={item.content} label="Копировать промпт" iconOnly onError={copyError} />
                  </div>
                </div><p>{item.content}</p>
              </div> : <Suspense key={item.id} fallback={<p className="thinking" role="status">Загружаю ответ…</p>}>
                <Answer message={item} stage={stage} steps={steps}
                  selectedCitation={panelTab === 'sources' && selectedSource?.id === item.id ? selectedSource.number : undefined}
                  onCitation={(number) => showSource(item, number)} onSources={() => showSource(item)}
                  onCopyError={copyError} onExportError={exportError} onDraft={() => openDraft(item)} />
              </Suspense>)}
            </div>}
        </div>
        <div className="composer-wrap">
          {editing && <div className="edit-prompt"><span><Pencil size={15} />Редактирование последнего вопроса</span>
            <button type="button" className="text-button" onClick={() => { setEditing(null); setDraft('') }}>Отмена</button>
          </div>}
          <Composer draft={draft} onDraft={setDraft}
            onSend={() => submit(draft, editing ? { mode: 'edit', message: editing } : undefined)} onStop={stop} onUpload={chooseFiles}
            onSignIn={onSignIn} scope={scope} onScope={setScope} documents={documents} profiles={profiles}
            ownProfiles={ownProfiles} demo={!session} streaming={streaming} disabled={loadingConversation} input={textarea} />
          <p className="composer-note">{session ? 'Проверяйте важные детали по цитатам.' : 'В демо поиск идёт по трём примерам документов.'}</p>
        </div>
      </>}
      {page === 'library' && <LibraryPage documents={documents} demo={!session} uploading={uploading}
        loading={loadingResources} onUpload={chooseFiles} onFiles={(files) => void uploadFiles(files)}
        onDelete={(item) => setDeleting({ type: 'document', item })} />}
      {page === 'profiles' && <ProfilesPage presets={profiles} own={ownProfiles} demo={!session}
        onNew={() => { if (session) setProfileEdit({ item: null }); else onSignIn() }}
        onEdit={(item) => setProfileEdit({ item })} onDelete={(item) => setDeleting({ type: 'profile', item })}
        onUse={(profile, personal) => {
          navigate('chat')
          setScope({ mode: 'web', profile, personal })
          requestAnimationFrame(() => textarea.current?.focus())
        }} />}
      {page === 'account' && token && <AccountPage account={account} loadError={accountError} token={token}
        retry={() => setAccountRetry((previous) => previous + 1)} onAccount={setAccount} onPasswordChanged={onPasswordChanged}
        onExpired={onExpired} onSignOut={() => { navigate('chat'); onSignOut() }} />}
    </main>
    {showAside && <aside className="right-panel" aria-label="Рабочие материалы">{materials(false)}</aside>}
    {drawer === 'nav' && !desktopNav && <Dialog title="Меню" className="drawer drawer-left" onClose={() => setDrawer(null)}>{sidebar}</Dialog>}
    {drawer === 'materials' && !desktopPanel && <Dialog title="Рабочие материалы" className={`drawer drawer-right${tool ? ' drawer-tool' : ''}`}
      onClose={() => setDrawer(null)}>{materials(true)}</Dialog>}
    <input className="sr-only" type="file" ref={fileInput} tabIndex={-1} aria-label="Выбрать файлы"
      accept=".pdf,.md,.markdown,.txt" multiple onChange={(event) => {
        void uploadFiles(Array.from(event.target.files ?? []))
        event.target.value = ''
      }} />
    <div className="toast-region" role="status">{notice && <span>{notice}</span>}</div>
    {historySearch && <HistorySearch token={token} history={history} onClose={() => setHistorySearch(false)}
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
