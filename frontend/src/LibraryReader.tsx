import { ChevronLeft, ChevronRight, ExternalLink, LoaderCircle } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { api, ApiError, errorText } from './api'
import type { Document, SourceFragment } from './api'
import { AsyncContent } from './AsyncContent'

const PdfViewer = lazy(() => import('./PdfViewer'))
const batch = 20

export function LibraryReader({ document, token, onExpired }: { document: Document; token: string; onExpired: () => void }) {
  const uploaded = document.source_type === 'upload'
  const pdf = Boolean(document.original_filename?.toLowerCase().endsWith('.pdf'))
  const [view, setView] = useState<'file' | 'index'>(uploaded ? 'file' : 'index')
  const [offset, setOffset] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [text, setText] = useState<string | null>(null)
  const [fragments, setFragments] = useState<SourceFragment[] | null>(null)
  const [error, setError] = useState('')
  const body = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const request = new AbortController()
    const failed = (reason: unknown) => {
      if (request.signal.aborted) return
      if (reason instanceof ApiError && reason.status === 401) onExpired()
      else setError(errorText(reason))
    }
    if (view === 'file' && !pdf) {
      api.documentText(token, document.id, request.signal).then((value) => {
        if (!request.signal.aborted) setText(value)
      }).catch(failed)
    }
    if (view === 'index' && document.status === 'ready') {
      api.documentFragments(token, document.id, offset, batch, request.signal).then((value) => {
        if (!request.signal.aborted) setFragments(value)
      }).catch(failed)
    }
    return () => request.abort()
  }, [view, offset, attempt, pdf, document.id, document.status, token, onExpired])

  function page(next: number) {
    setFragments(null)
    setError('')
    setOffset(next)
    if (body.current) body.current.scrollTop = 0
  }

  const indexed = view === 'index'
  const loading = <p className="document-reader-status" role="status"><LoaderCircle className="spin" size={17} aria-hidden />Загружаю документ…</p>
  const url = document.source_url?.match(/^https?:\/\//i) ? document.source_url : undefined
  let content = loading
  if (error) {
    content = <div className="document-reader-status">
      <p className="error-text" role="alert">{error}</p>
      <button className="button secondary" type="button" onClick={() => { setError(''); setAttempt(attempt + 1) }}>Повторить</button>
    </div>
  } else if (indexed && document.status !== 'ready') {
    content = <p className="document-reader-status" role="status">
      {document.status === 'failed' ? document.error ?? 'Не удалось проиндексировать документ.' : 'Фрагменты появятся после индексации.'}
    </p>
  } else if (indexed && fragments) {
    content = fragments.length ? <ol className="indexed-fragments" start={offset + 1}>
      {fragments.map((fragment) => <li key={fragment.id}>
        {fragment.heading_path && <h3>{fragment.heading_path}</h3>}<p>{fragment.content}</p>
      </li>)}
    </ol> : <p className="document-reader-status">В индексе пока нет фрагментов.</p>
  } else if (!indexed && text !== null) {
    content = text ? <pre className="document-original">{text}</pre> : <p className="document-reader-status">Файл пуст.</p>
  }

  return <section className="document-reader" aria-label="Просмотр документа">
    <div className="document-reader-toolbar">
      {uploaded && <div className="segmented" aria-label="Режим просмотра">
        <button type="button" aria-pressed={!indexed} onClick={() => { setError(''); setView('file') }}>{pdf ? 'PDF' : 'Текст файла'}</button>
        <button type="button" aria-pressed={indexed} onClick={() => { setError(''); setView('index') }}>В индексе</button>
      </div>}
      {document.status === 'ready' && <span className="muted small">В индексе {document.chunk_count} фрагм.</span>}
      {url && <a className="button secondary" href={url} target="_blank" rel="noreferrer">Открыть страницу <ExternalLink size={16} aria-hidden /></a>}
    </div>
    {!indexed && pdf ? <AsyncContent label="Не удалось открыть PDF.">
      <Suspense fallback={loading}><PdfViewer token={token} documentId={document.id} onExpired={onExpired} /></Suspense>
    </AsyncContent> : <div className="document-reader-body" ref={body}>{content}</div>}
    {indexed && document.status === 'ready' && document.chunk_count > batch && <div className="document-pagination">
      <button type="button" className="icon-button" aria-label="Предыдущие фрагменты" disabled={offset === 0} onClick={() => page(offset - batch)}><ChevronLeft size={18} aria-hidden /></button>
      <span>{offset + 1}–{Math.min(offset + batch, document.chunk_count)} из {document.chunk_count}</span>
      <button type="button" className="icon-button" aria-label="Следующие фрагменты" disabled={offset + batch >= document.chunk_count} onClick={() => page(offset + batch)}><ChevronRight size={18} aria-hidden /></button>
    </div>}
  </section>
}
