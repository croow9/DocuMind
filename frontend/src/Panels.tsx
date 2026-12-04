import {
  BookOpen, Check, ChevronRight, CircleAlert, Clock3, Ellipsis, ExternalLink, FileText, Files, Globe2, Library,
  LogIn, MessageSquare, PanelRightClose, Pencil, Pin, PinOff, Plus, Quote, Search, Trash2, Upload,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Conversation, Document, OwnProfile, Profile, Session, Source } from './api'

export type Page = 'chat' | 'library' | 'profiles' | 'account'
export type Panel = 'documents' | 'sources'

const navigation = [
  { id: 'chat', label: 'Диалоги', icon: MessageSquare },
  { id: 'library', label: 'Библиотека', icon: Library },
  { id: 'profiles', label: 'Веб-профили', icon: Globe2 },
] as const

export function Sidebar({ page, history, activeId, session, displayName, compact, loading, onPage, onNew, onOpen,
  onDelete, onAccount, onSearch, onPin, onRename }: {
  page: Page; history: Conversation[]; activeId?: string; session: Session | null; loading: boolean
  displayName?: string | null; compact: boolean
  onPage: (page: Page) => void; onNew: () => void; onOpen: (item: Conversation) => void
  onDelete: (item: Conversation) => void; onAccount: () => void
  onSearch: () => void; onPin: (item: Conversation) => void; onRename: (item: Conversation) => void
}) {
  const accountName = session ? displayName || session.email : 'Демо-библиотека'
  const [menu, setMenu] = useState<string | null>(null)
  return <div className={`sidebar-content${compact ? ' sidebar-compact' : ''}`}>
    <button className="brand" type="button" onClick={onNew} aria-label="DocuMind, новый диалог">
      <img src="/mark.svg" alt="" width="38" height="38" />
      <span className="wordmark">DocuMind</span>
    </button>
    <button type="button" className="button new-chat" title={compact ? 'Новый диалог' : undefined} onClick={onNew}>
      <Plus size={19} /><span className={compact ? 'sr-only' : undefined}>Новый диалог</span>
    </button>
    <nav className="main-nav" aria-label="Рабочее пространство">
      {navigation.map(({ id, label, icon: Icon }) =>
        <button type="button" className={page === id ? 'selected' : ''} key={id}
          aria-current={page === id ? 'page' : undefined} title={compact ? label : undefined} onClick={() => onPage(id)}>
          <Icon size={18} strokeWidth={1.7} /><span className={compact ? 'sr-only' : undefined}>{label}</span>
        </button>)}
    </nav>
    {compact && <button className="icon-button compact-search" type="button" title="Поиск по диалогам"
      aria-label="Поиск по диалогам" onClick={onSearch}><Search size={18} /></button>}
    {!compact && <div className="history">
      <div className="history-heading"><h2>{session ? 'История' : 'Примеры диалогов'}</h2>
        <button className="icon-button" type="button" title="Поиск по диалогам" aria-label="Поиск по диалогам"
          onClick={onSearch}><Search size={16} /></button>
      </div>
      {!history.length && <p>{loading ? 'Загружаю историю…' : 'Здесь появятся ваши диалоги.'}</p>}
      <ul onKeyDown={(event) => { if (event.key === 'Escape') setMenu(null) }}>
        {history.map((item) => <li key={item.id} className={page === 'chat' && activeId === item.id ? 'selected' : ''}>
          <div className="history-row">
          <button type="button" className="history-open" title={item.title} onClick={() => onOpen(item)}
            aria-current={page === 'chat' && activeId === item.id ? 'true' : undefined}>
            {item.pinned ? <Pin size={15} strokeWidth={1.7} aria-label="Закреплён" />
              : <MessageSquare size={15} strokeWidth={1.7} aria-hidden />}
            <span>{item.title}</span>
          </button>
          <button type="button" className="history-delete" aria-label={`Действия с диалогом «${item.title}»`}
            aria-expanded={menu === item.id} onClick={() => setMenu(menu === item.id ? null : item.id)}><Ellipsis size={17} /></button>
          </div>
          {menu === item.id && <div className="history-row-menu">
            <button type="button" onClick={() => { setMenu(null); onPin(item) }}>
              {item.pinned ? <PinOff size={15} /> : <Pin size={15} />}{item.pinned ? 'Открепить' : 'Закрепить'}
            </button>
            <button type="button" onClick={() => { setMenu(null); onRename(item) }}><Pencil size={15} />Переименовать</button>
            {session && <button type="button" onClick={() => { setMenu(null); onDelete(item) }}><Trash2 size={15} />Удалить</button>}
          </div>}
        </li>)}
      </ul>
    </div>}
    <div className="sidebar-footer">
      <button type="button" className={`account${page === 'account' ? ' selected' : ''}`} onClick={onAccount}
        aria-current={page === 'account' ? 'page' : undefined}
        title={compact ? (session ? 'Профиль' : 'Войти в аккаунт') : accountName}>
        <span className="avatar" aria-hidden>{session ? accountName.charAt(0).toUpperCase() : <BookOpen size={17} />}</span>
        <span className={compact ? 'sr-only' : 'account-copy'}>
          <strong>{accountName}</strong>
          <small>{session ? 'Профиль' : 'Войти со своими файлами'}</small>
        </span>
        {!compact && (session ? <ChevronRight size={17} /> : <LogIn size={17} />)}
      </button>
    </div>
  </div>
}

const statusText = { ready: 'Готов', pending: 'В очереди', processing: 'Индексируется', failed: 'Ошибка' }
const format = (item: Document) => item.original_filename?.split('.').pop()?.toUpperCase() ?? 'URL'

function DocumentRow({ item, compact = false, onDelete }: {
  item: Document; compact?: boolean; onDelete?: () => void
}) {
  const extension = format(item)
  return <li className={`document-row ${compact ? 'compact' : ''}`}>
    <span className={`file-icon format-${extension.toLowerCase()}`}><FileText size={19} strokeWidth={1.75} /></span>
    <div className="file-name">
      <strong title={item.title}>{item.title}</strong>
      <span>{extension}{item.status === 'ready' && <> <span aria-hidden>·</span> {item.chunk_count} фрагм.</>}</span>
      {item.error && <p className="file-error">{item.error}</p>}
    </div>
    <span className={`doc-status ${item.status}`} title={statusText[item.status]}>
      {item.status === 'ready' ? <Check size={14} /> : item.status === 'failed' ? <CircleAlert size={14} /> : <Clock3 size={14} />}
      {compact ? <span className="sr-only">{statusText[item.status]}</span> : statusText[item.status]}
    </span>
    {onDelete && <button className="icon-button delete-button" type="button"
      aria-label={`Удалить документ «${item.title}»`} onClick={onDelete}><Trash2 size={17} /></button>}
  </li>
}

function ordinaryUrl(url: string | null) {
  if (url && /^https?:\/\//i.test(url)) return url
}

function SourceCard({ source, current, focusVersion, onFocus, onPdf }: {
  source: Source; current: boolean; focusVersion?: number; onFocus: () => void; onPdf?: () => void
}) {
  const article = useRef<HTMLElement>(null)
  const url = ordinaryUrl(source.url)
  useEffect(() => {
    if (!current) return
    const node = article.current
    node?.focus({ preventScroll: true })
    node?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      block: 'nearest',
    })
  }, [current, focusVersion])

  return <article ref={article} className={`source-card ${current ? 'source-current' : ''}`} tabIndex={-1}
    aria-label={`Источник ${source.number}. ${source.document_title}`}>
    <button className="source-heading" type="button" aria-expanded={current} onClick={onFocus}>
      <span className="source-index">{source.number}</span>
      <span><strong>{source.document_title}</strong>
        <small>{url ? 'Веб' : 'Мои документы'}{source.page_number ? ` · стр. ${source.page_number}` : ''}</small>
        {source.heading_path && <small>{source.heading_path}</small>}
      </span>
      <ChevronRight className="source-chevron" size={16} aria-hidden />
    </button>
    <blockquote className={current ? 'quote-full' : 'quote-excerpt'}>
      {current ? <mark>{source.content}</mark> : source.content}
    </blockquote>
    {current && url && <a className="source-link" href={url} target="_blank" rel="noreferrer">
      Открыть страницу <ExternalLink size={15} />
    </a>}
    {current && onPdf && <button type="button" className="button secondary source-pdf" onClick={onPdf}>
      <FileText size={16} />Открыть PDF
    </button>}
  </article>
}

export function Materials({ tab, onTab, documents, sources, current, focusVersion, onFocus, onLibrary, onUpload, onExample, onClose, onPdf, demo, drawer }: {
  tab: Panel; onTab: (value: Panel) => void; documents: Document[]; sources: Source[]; current?: number
  focusVersion?: number
  onFocus: (number: number) => void; onLibrary: () => void; onUpload: () => void
  onExample: () => void; onClose: () => void; demo: boolean; drawer?: boolean
  onPdf: (source: Source) => void
}) {
  return <div className="materials">
    {!drawer && <div className="panel-title"><h2>Рабочие материалы</h2>
      <button className="icon-button" type="button" aria-label="Скрыть рабочие материалы" onClick={onClose}><PanelRightClose size={18} /></button>
    </div>}
    <div className="panel-tabs" aria-label="Рабочие материалы">
      <button type="button" aria-pressed={tab === 'documents'} onClick={() => onTab('documents')}>
        <Files size={16} />Документы <span>{documents.length}</span>
      </button>
      <button type="button" aria-pressed={tab === 'sources'} onClick={() => onTab('sources')}>
        <Quote size={16} />Цитаты <span>{sources.length}</span>
      </button>
    </div>
    {tab === 'documents' ? <>
      {documents.length > 0 ? <>
        <ul className="doc-list">{documents.slice(0, 5).map((item) => <DocumentRow key={item.id} item={item} compact />)}</ul>
        <button type="button" className="panel-action" onClick={onLibrary}>Открыть библиотеку<ChevronRight size={17} /></button>
      </> : <div className="panel-empty"><FileText size={25} /><p>Загрузите файл, чтобы искать по его содержимому.</p>
        <button className="button secondary" type="button" onClick={onUpload}><Upload size={16} />Загрузить файл</button></div>}
      {demo && <div className="reading-note">
        <Quote size={19} strokeWidth={1.7} />
        <div><strong>Как проверить ответ</strong>
          <p>Нажмите на номер сноски в ответе, чтобы сверить его с документом.</p>
          <button type="button" className="text-button" onClick={onExample}>Открыть пример</button>
        </div>
      </div>}
    </> : sources.length ? <div className="source-list">
      {sources.map((item) => <SourceCard key={item.number} source={item}
        current={current === item.number} focusVersion={current === item.number ? focusVersion : undefined}
        onFocus={() => onFocus(item.number)}
        onPdf={!demo && item.document_id && (item.page_number || documents.some((document) =>
          document.id === item.document_id && document.original_filename?.toLowerCase().endsWith('.pdf')))
          ? () => onPdf(item) : undefined} />)}
    </div> : <div className="panel-empty"><Quote size={25} /><p>Здесь появятся фрагменты, использованные в ответе.</p>
      {demo && <button className="button secondary" type="button" onClick={onExample}>Открыть пример</button>}
    </div>}
  </div>
}

export function LibraryPage({ documents, demo, uploading, loading, onUpload, onFiles, onDelete }: {
  documents: Document[]; demo: boolean; uploading: boolean; loading: boolean
  onUpload: () => void; onFiles: (files: File[]) => void; onDelete: (item: Document) => void
}) {
  const [query, setQuery] = useState('')
  const [dragging, setDragging] = useState(false)
  const visible = documents.filter((item) =>
    `${item.title} ${item.original_filename ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="management">
    <header className="management-head"><div><h1>Библиотека</h1>
      <p>{demo ? 'Файлы для знакомства с DocuMind.' : 'Документы, по которым ищет DocuMind.'}</p></div>
      <button className="button primary" type="button" onClick={onUpload} disabled={uploading}><Upload size={17} />
        {uploading ? 'Загружаю…' : 'Загрузить файл'}</button>
    </header>
    {!demo && <button type="button" className={`dropzone ${dragging ? 'dragging' : ''}`} onClick={onUpload} disabled={uploading}
      onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        if (!uploading) onFiles(Array.from(event.dataTransfer.files))
      }}>
      <Upload size={22} />
      <strong>Перетащите файлы сюда или выберите их</strong>
      <span>PDF, Markdown или TXT</span>
    </button>}
    {documents.length > 0 && <label className="field library-search">
      <span className="sr-only">Найти документ</span><input type="search" value={query} placeholder="Найти документ"
        onChange={(event) => setQuery(event.target.value)} />
    </label>}
    {visible.length > 0 ? <ul className="doc-list management-list">{visible.map((item) =>
      <DocumentRow key={item.id} item={item} onDelete={demo ? undefined : () => onDelete(item)} />)}</ul>
      : <p className="management-empty">{loading ? 'Загружаю библиотеку…' : documents.length ? 'Документы не найдены.' : 'В библиотеке пока нет документов.'}</p>}
  </section>
}

export function ProfilesPage({ presets, own, demo, onNew, onEdit, onDelete, onUse }: {
  presets: Profile[]; own: OwnProfile[]; demo: boolean
  onNew: () => void; onEdit: (item: OwnProfile) => void; onDelete: (item: OwnProfile) => void
  onUse: (id: string, personal: boolean) => void
}) {
  return <section className="management">
    <header className="management-head"><div><h1>Веб-профили</h1>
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
    {!!presets.length && <><h2>Готовые профили</h2><ul className="profile-list">
      {presets.map((item) => <li key={item.name}><button className="profile-open" type="button" onClick={() => onUse(item.name, false)}>
        <span className="file-icon"><Globe2 size={18} /></span>
        <span><strong>{item.title}</strong><small>{item.description}</small></span><ChevronRight size={17} />
      </button></li>)}
    </ul></>}
  </section>
}
