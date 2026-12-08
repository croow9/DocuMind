import {
  BookOpen, BrainCircuit, ChartNoAxesCombined, Check, ChevronRight, CircleAlert, Clock3, CloudSun, Container,
  Database, ExternalLink, FileCode, FileText, Files, Globe2, GraduationCap, Landmark, Library, LoaderCircle,
  LogIn, Map as MapIcon, MessageSquare, Palette, PanelRightClose, PanelsTopLeft, Pencil, Pin, Plus, Quote,
  Rocket, Search, Terminal, Trash2, Upload, Workflow,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Conversation, Document, OwnProfile, Profile, Session, Source } from './api'
import { citationHighlight, HighlightedText } from './citationText'
import { afterTransitions } from './transitions'
import { HistoryMenu } from './HistoryMenu'

export type Page = 'chat' | 'library' | 'profiles' | 'account'
export type Panel = 'documents' | 'sources'

const navigation = [
  { id: 'chat', label: 'Диалоги', icon: MessageSquare },
  { id: 'library', label: 'Библиотека', icon: Library },
  { id: 'profiles', label: 'Сайты для поиска', icon: Globe2 },
] as const

export function Sidebar({ page, history, activeId, activeLabel, session, displayName, compact, loading, onPage, onNew, onOpen,
  onDelete, onAccount, onSearch, onPin, onRename }: {
  page: Page; history: Conversation[]; activeId?: string; activeLabel?: string; session: Session | null; loading: boolean
  displayName?: string | null; compact: boolean
  onPage: (page: Page) => void; onNew: () => void; onOpen: (item: Conversation) => void
  onDelete: (item: Conversation) => void; onAccount: () => void
  onSearch: () => void; onPin: (item: Conversation) => void; onRename: (item: Conversation) => void
}) {
  const accountName = session ? displayName || session.email : 'Демо-библиотека'
  const historyArea = useRef<HTMLDivElement>(null)
  function closeHistoryMenu() {
    historyArea.current?.querySelector<HTMLElement>('.history-row-menu:popover-open')?.hidePopover()
  }
  useLayoutEffect(() => { if (compact) closeHistoryMenu() }, [compact])
  const personalHistory = session ? history : history.filter((item) => !item.id.startsWith('example-'))
  const examples = session ? [] : history.filter((item) => item.id.startsWith('example-'))
  const rows = (items: Conversation[]) => <ul>
    {items.map((item) => <li key={item.id} className={page === 'chat' && activeId === item.id ? 'selected' : ''}>
      <div className="history-row">
        <button type="button" className="history-open" title={item.title} onClick={() => onOpen(item)}
          aria-current={page === 'chat' && activeId === item.id ? 'true' : undefined}>
          {item.pinned ? <Pin size={15} strokeWidth={1.7} aria-label="Закреплён" />
            : <MessageSquare size={15} strokeWidth={1.7} aria-hidden />}
          <span>{item.id === activeId ? activeLabel ?? item.title : item.title}</span>
        </button>
        {!item.id.startsWith('example-') && <HistoryMenu item={item} onPin={() => onPin(item)}
          onRename={() => onRename(item)} onDelete={session ? () => onDelete(item) : undefined} />}
      </div>
    </li>)}
  </ul>
  return <div className={`sidebar-content${compact ? ' sidebar-compact' : ''}`}>
    <button className="brand" type="button" onClick={onNew} aria-label="DocuMind, новый диалог">
      <img src="/mark.svg" alt="" width="38" height="38" />
      <span className="wordmark" aria-hidden="true">DocuMind</span>
    </button>
    <button type="button" className="button new-chat" title={compact ? 'Новый диалог' : undefined}
      aria-label={compact ? 'Новый диалог' : undefined} onClick={onNew}>
      <Plus size={19} /><span className="sidebar-label" aria-hidden={compact}>Новый диалог</span>
    </button>
    <nav className="main-nav" data-page={page} aria-label="Рабочее пространство">
      {navigation.map(({ id, label, icon: Icon }) =>
        <button type="button" className={page === id ? 'selected' : ''} key={id}
          aria-current={page === id ? 'page' : undefined} title={compact ? label : undefined}
          aria-label={compact ? label : undefined} onClick={() => onPage(id)}>
          <Icon size={18} strokeWidth={1.7} /><span className="sidebar-label" aria-hidden={compact}>{label}</span>
        </button>)}
    </nav>
    <div className="history" ref={historyArea} onScroll={() => {
      if (!CSS.supports('position-area', 'bottom span-left')) closeHistoryMenu()
    }}>
      <div className="history-heading">
        <button className="icon-button" type="button" title="Поиск по диалогам" aria-label="Поиск по диалогам"
          onClick={onSearch}><Search size={16} /></button>
        <h2 aria-hidden={compact}>{session ? 'История' : 'История демо'}</h2>
      </div>
      <div className="history-entries" inert={compact}>
        {personalHistory.length ? rows(personalHistory)
          : <p>{loading ? 'Загружаю историю…' : session ? 'Здесь появятся ваши диалоги.' : 'Ваши диалоги в этой вкладке.'}</p>}
        {!session && <div className="history-examples"><h2>Примеры диалогов</h2>{rows(examples)}</div>}
      </div>
    </div>
    <div className="sidebar-footer">
      <button type="button" className={`account${page === 'account' ? ' selected' : ''}`} onClick={onAccount}
        aria-current={page === 'account' ? 'page' : undefined}
        aria-label={compact ? (session ? 'Профиль' : 'Войти в аккаунт') : undefined}
        title={compact ? (session ? 'Профиль' : 'Войти в аккаунт') : accountName}>
        <span className="avatar" aria-hidden>{session ? accountName.charAt(0).toUpperCase() : <BookOpen size={17} />}</span>
        <span className="account-copy" aria-hidden={compact}>
          <strong>{accountName}</strong>
          <small>{session ? 'Профиль' : 'Войти со своими файлами'}</small>
        </span>
        <span className="account-chevron" aria-hidden>{session ? <ChevronRight size={17} /> : <LogIn size={17} />}</span>
      </button>
    </div>
  </div>
}

const statusText = { ready: 'Готов', pending: 'В очереди', processing: 'Индексируется', failed: 'Ошибка' }
const format = (item: Document) => item.original_filename?.split('.').pop()?.toUpperCase() ?? 'URL'

function DocumentRow({ item, compact = false, onDelete, onOpen }: {
  item: Document; compact?: boolean; onDelete?: () => void; onOpen?: () => void
}) {
  const extension = format(item)
  const FileIcon = ['MD', 'MARKDOWN'].includes(extension) ? FileCode : extension === 'URL' ? Globe2 : FileText
  return <li className={`document-row ${compact ? 'compact' : ''}`}>
    <span className={`file-icon format-${extension.toLowerCase()}`}><FileIcon size={19} strokeWidth={1.75} aria-hidden /></span>
    <div className="file-name">
      {onOpen ? <button className="document-open" type="button" onClick={onOpen} aria-label={`Открыть документ «${item.title}»`}>
        <strong title={item.title}>{item.title}</strong>
      </button> : <strong title={item.title}>{item.title}</strong>}
      <span>{extension}{item.status === 'ready' && <> <span aria-hidden>·</span> {item.chunk_count} фрагм.</>}</span>
      {item.error && <p className="file-error">{item.error}</p>}
    </div>
    <span className={`doc-status ${item.status}`} title={statusText[item.status]}>
      {item.status === 'ready' ? <Check className="document-check" size={14} aria-hidden />
        : item.status === 'failed' ? <CircleAlert size={14} aria-hidden />
          : item.status === 'processing' ? <LoaderCircle className="spin" size={14} aria-hidden /> : <Clock3 size={14} aria-hidden />}
      {compact ? <span className="sr-only">{statusText[item.status]}</span> : statusText[item.status]}
    </span>
    {onDelete && <button className="icon-button delete-button" type="button"
      aria-label={`Удалить документ «${item.title}»`} onClick={onDelete}><Trash2 size={17} /></button>}
  </li>
}

function ordinaryUrl(url: string | null) {
  if (url && /^https?:\/\//i.test(url)) return url
}

function SourceCard({ source, current, focusVersion, excerpt, onFocus, onOpen, demo }: {
  source: Source; current: boolean; focusVersion?: number; excerpt?: string; onFocus: () => void
  onOpen?: (trigger: HTMLButtonElement) => void; demo: boolean
}) {
  const article = useRef<HTMLElement>(null)
  const url = ordinaryUrl(source.url)
  useEffect(() => {
    if (!current) return
    const node = article.current
    if (!node) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    node.focus({ preventScroll: true })
    const reveal = () => node.querySelector('.source-heading')?.scrollIntoView({
      behavior: reduced ? 'instant' : 'smooth', block: 'nearest',
    })
    const inline = node.closest('.inline-sources-slot')
    if (inline) return afterTransitions(inline, reveal)
    reveal()
  }, [current, focusVersion])

  return <article ref={article} className={`source-card ${current ? 'source-current' : ''}`} tabIndex={-1}
    aria-label={`Источник ${source.number}. ${source.document_title}`}>
    <button className="source-heading" type="button" aria-expanded={current} onClick={onFocus}>
      <span className="source-index">{source.number}</span>
      <span><strong>{source.document_title}</strong>
        <small>{url ? 'Веб' : demo ? 'Демо-библиотека' : 'Мои документы'}{source.page_number ? ` · стр. ${source.page_number}` : ''}</small>
        {source.heading_path && <small>{source.heading_path}</small>}
      </span>
      <ChevronRight className="source-chevron" size={16} aria-hidden />
    </button>
    <blockquote className={current ? 'quote-full' : 'quote-excerpt'}>
      <HighlightedText text={source.content} excerpt={excerpt} />
    </blockquote>
    {current && url && <a className="source-link" href={url} target="_blank" rel="noreferrer">
      Открыть источник <ExternalLink size={15} />
    </a>}
    {current && onOpen && <button type="button" className="button secondary source-pdf" onClick={(event) => onOpen(event.currentTarget)}>
      <FileText size={16} />Открыть источник
    </button>}
  </article>
}

type CitationListProps = {
  sources: Source[]; answer: string; current?: number; focusVersion?: number; demo: boolean
  onFocus: (number: number) => void
  onSource: (source: Source, excerpt: string | undefined, trigger: HTMLButtonElement) => void
}

export function CitationList({ sources, answer, current, focusVersion, onFocus, onSource, demo }: CitationListProps) {
  return <div className="source-list">
    {sources.map((source) => {
      const selected = current === source.number
      const excerpt = selected ? citationHighlight(source.content, answer, source.number) : undefined
      return <SourceCard key={source.number} source={source} current={selected} focusVersion={focusVersion}
        onFocus={() => onFocus(source.number)} demo={demo} excerpt={excerpt}
        onOpen={!source.url && source.document_id ? (trigger) => onSource(source, excerpt, trigger) : undefined} />
    })}
  </div>
}

export function Materials({ tab, onTab, documents, loading, onLibrary, onUpload, onClose, onDemoDocument, drawer, ...citations }: CitationListProps & {
  tab: Panel; onTab: (value: Panel) => void; documents: Document[]; loading: boolean
  onLibrary: () => void; onUpload: () => void; onClose: () => void; drawer?: boolean
  onDemoDocument: (document: Document) => void
}) {
  const { demo, sources } = citations
  const hasCitations = sources.length > 0
  const title = hasCitations ? 'Рабочие материалы' : demo ? `${documents.length} документа в демо` : 'Документы'
  return <div className={`materials${hasCitations ? '' : ' materials-overview'}${demo ? ' demo-materials' : ''}`}>
    {!drawer && <div className="panel-title"><h2>{title}</h2>
      <button className="icon-button" type="button" aria-label="Скрыть рабочие материалы" onClick={onClose}><PanelRightClose size={18} /></button>
    </div>}
    {drawer && !hasCitations && <h3 className="materials-caption">{title}</h3>}
    {hasCitations && <div className="panel-tabs" aria-label="Рабочие материалы">
      <button type="button" aria-pressed={tab === 'documents'} onClick={() => onTab('documents')}>
        <Files size={16} />Документы <span>{documents.length}</span>
      </button>
      <button type="button" aria-pressed={tab === 'sources'} onClick={() => onTab('sources')}>
        <Quote size={16} />Цитаты <span>{sources.length}</span>
      </button>
    </div>}
    <div className="panel-view" key={tab === 'sources' && hasCitations ? 'sources' : 'documents'}>
      {tab === 'documents' || !hasCitations ? <>
        {documents.length > 0 ? <>
          <ul className="doc-list">{documents.slice(0, 5).map((item) => <DocumentRow key={item.id} item={item} compact
            onOpen={demo ? () => onDemoDocument(item) : undefined} />)}</ul>
          <button type="button" className="panel-action" onClick={onLibrary}>Открыть библиотеку<ChevronRight size={17} /></button>
        </> : loading ? <p className="panel-empty" role="status">Загружаю документы…</p>
          : <div className="panel-empty"><FileText size={25} /><p>Загрузите файл, чтобы искать по его содержимому.</p>
          <button className="button secondary" type="button" onClick={onUpload}><Upload size={16} />Загрузить файл</button></div>}
      </> : <CitationList {...citations} />}
    </div>
  </div>
}

export function LibraryPage({ documents, demo, uploading, loading, onUpload, onFiles, onDelete, onOpen }: {
  documents: Document[]; demo: boolean; uploading: boolean; loading: boolean
  onUpload: () => void; onFiles: (files: File[]) => void; onDelete: (item: Document) => void
  onOpen: (item: Document) => void
}) {
  const [query, setQuery] = useState('')
  const [dragging, setDragging] = useState(false)
  const visible = documents.filter((item) =>
    `${item.title} ${item.original_filename ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="management">
    <header className="management-head"><div><h1>Библиотека</h1>
      <p>{demo ? 'Файлы для знакомства с DocuMind.' : 'Документы, по которым ищет DocuMind.'}</p></div>
      <button className="button primary" type="button" onClick={onUpload} disabled={uploading}><Upload size={17} />
        {uploading ? 'Загружаю…' : demo ? 'Войти, чтобы загрузить файл' : 'Загрузить файл'}</button>
    </header>
    {!demo && <button type="button" className={`dropzone ${dragging ? 'dragging' : ''}`} onClick={onUpload} disabled={uploading}
      onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        if (!uploading) onFiles(Array.from(event.dataTransfer.files))
      }}>
      <span className="upload-stack" aria-hidden="true"><i /><i /><span>
        {uploading ? <LoaderCircle size={21} className="spin" /> : <Upload size={21} />}
      </span></span>
      <strong>{uploading ? 'Загружаю документы…' : dragging ? 'Отпустите файлы здесь' : 'Перетащите файлы сюда или выберите их'}</strong>
      <span>PDF, Markdown или TXT</span>
    </button>}
    {documents.length > 0 && <label className="field library-search">
      <span className="sr-only">Найти документ</span><input type="search" value={query} placeholder="Найти документ"
        onChange={(event) => setQuery(event.target.value)} />
    </label>}
    {visible.length > 0 ? <ul className="doc-list management-list">{visible.map((item) =>
      <DocumentRow key={item.id} item={item} onOpen={() => onOpen(item)}
        onDelete={demo ? undefined : () => onDelete(item)} />)}</ul>
      : <p className="management-empty">{loading ? 'Загружаю библиотеку…' : documents.length ? 'Документы не найдены.' : 'В библиотеке пока нет документов.'}</p>}
  </section>
}

const profileIcons = new Map([
  ['backend', Terminal], ['analyst', Workflow], ['frontend', PanelsTopLeft], ['devops', Container],
  ['data_engineering', Database], ['machine_learning', BrainCircuit], ['data_visualization', ChartNoAxesCombined],
  ['design_accessibility', Palette], ['economics_statistics', ChartNoAxesCombined], ['climate_environment', CloudSun],
  ['space', Rocket], ['history_culture', Landmark], ['education', GraduationCap], ['maps', MapIcon],
])

export function ProfilesPage({ presets, own, demo, loading, onNew, onEdit, onDelete, onUse }: {
  presets: Profile[]; own: OwnProfile[]; demo: boolean; loading: boolean
  onNew: () => void; onEdit: (item: OwnProfile) => void; onDelete: (item: OwnProfile) => void
  onUse: (id: string, personal: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const term = query.trim().toLocaleLowerCase()
  const visible = presets.filter(({ title, description }) => `${title} ${description}`.toLocaleLowerCase().includes(term))
  return <section className="management">
    <header className="management-head"><div><h1>Сайты для поиска</h1>
      <p>Выберите, на каких сайтах искать ответы.</p></div>
      <button className="button primary" type="button" onClick={onNew}><Plus size={17} />Создать список</button>
    </header>
    <h2>Мои списки</h2>
    {!own.length && <p className="management-empty">{demo ? 'Войдите, чтобы создать свой список сайтов.' : 'Добавьте список сайтов, к которым обращаетесь чаще всего.'}</p>}
    <ul className="profile-list">
      {own.map((item) => <li key={item.id}>
        <button className="profile-open" type="button" onClick={() => onUse(item.id, true)}>
          <span className="file-icon"><Globe2 size={18} /></span><span><strong>{item.title}</strong><small>{item.description || item.domains.join(', ')}</small></span>
        </button>
        <button className="icon-button" type="button" onClick={() => onEdit(item)} aria-label={`Изменить «${item.title}»`}><Pencil size={16} /></button>
        <button className="icon-button delete-button" type="button" onClick={() => onDelete(item)} aria-label={`Удалить «${item.title}»`}><Trash2 size={17} /></button>
      </li>)}
    </ul>
    <h2>Готовые профили</h2>
    {presets.length > 0 && <label className="field profile-search">
      <span className="sr-only">Найти профиль</span>
      <input type="search" value={query} placeholder="Найти по теме или источнику"
        onChange={(event) => setQuery(event.target.value)} />
    </label>}
    {visible.length > 0 ? <ul className="profile-list">
      {visible.map((item) => {
        const Icon = profileIcons.get(item.name) ?? Globe2
        return <li key={item.name}><button className="profile-open" type="button" onClick={() => onUse(item.name, false)}>
          <span className="file-icon"><Icon size={18} aria-hidden /></span>
          <span><strong>{item.title}</strong><small>{item.description}</small></span><ChevronRight size={17} aria-hidden />
        </button></li>
      })}
    </ul> : loading ? <p className="management-empty" role="status">Загружаю профили…</p>
      : term && <p className="management-empty" role="status">Профили не найдены.</p>}
  </section>
}
