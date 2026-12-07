import { ChevronLeft, ChevronRight, LoaderCircle, Minus, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { api, ApiError, errorText } from './api'
import type { PdfCitation } from './api'

GlobalWorkerOptions.workerSrc = workerUrl

export default function PdfViewer({ token, documentId, citation, onExpired }: {
  token: string; documentId: string; citation?: PdfCitation; onExpired: () => void
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(1)
  const [renderedPage, setRenderedPage] = useState<number | null>(null)
  const [width, setWidth] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [unlocated, setUnlocated] = useState(false)
  const [error, setError] = useState('')
  const sheet = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    let job: ReturnType<typeof getDocument> | undefined
    api.previewPdf(token, documentId, controller.signal, citation).then(async (file) => {
      if (controller.signal.aborted) return
      job = getDocument({ data: file.data, useSystemFonts: true })
      const document = await job.promise
      if (controller.signal.aborted) return
      const locatedPage = file.page && file.page <= document.numPages ? file.page : null
      setPage(locatedPage ?? 1)
      setUnlocated(Boolean(citation && locatedPage === null))
      setPdf(document)
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return
      if (reason instanceof ApiError && reason.status === 401) onExpired()
      else setError(reason instanceof ApiError ? errorText(reason) : 'Не удалось прочитать PDF.')
    })
    return () => { controller.abort(); void job?.destroy().catch(() => undefined) }
  }, [token, documentId, citation, onExpired])

  useEffect(() => {
    const element = sheet.current
    if (!element) return
    const resize = new ResizeObserver(() => setWidth(Math.max(0, element.clientWidth - 24)))
    resize.observe(element)
    return () => resize.disconnect()
  }, [])

  useEffect(() => {
    if (!pdf || !width) return
    let cancelled = false
    let render: RenderTask | undefined
    let current: PDFPageProxy | undefined
    pdf.getPage(page).then((value) => {
      const area = canvas.current
      if (!area || cancelled) return
      current = value
      const fit = width / value.getViewport({ scale: 1 }).width
      const viewport = value.getViewport({ scale: fit * zoom })
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      area.width = Math.ceil(viewport.width * dpr)
      area.height = Math.ceil(viewport.height * dpr)
      area.style.width = `${viewport.width}px`
      area.style.height = `${viewport.height}px`
      render = value.render({ canvas: area, viewport, transform: [dpr, 0, 0, dpr, 0, 0] })
      return render.promise
    }).then(() => { if (!cancelled && render) setRenderedPage(page) })
      .catch(() => { if (!cancelled) setError('Не удалось показать страницу PDF.') })
    return () => { cancelled = true; render?.cancel(); current?.cleanup() }
  }, [pdf, page, width, zoom])

  function moveTo(next: number) {
    setRenderedPage(null)
    setPage(next)
    sheet.current?.scrollTo(0, 0)
  }

  return <>
    {pdf && <div className="workspace-tool-toolbar pdf-tools" aria-label="Страницы PDF">
      <button type="button" className="icon-button" aria-label="Предыдущая страница" disabled={page === 1} onClick={() => moveTo(page - 1)}><ChevronLeft size={17} /></button>
      <span aria-live="polite">Стр. {page} из {pdf.numPages}</span>
      <button type="button" className="icon-button" aria-label="Следующая страница" disabled={page === pdf.numPages} onClick={() => moveTo(page + 1)}><ChevronRight size={17} /></button>
      <button type="button" className="icon-button" aria-label="Уменьшить страницу" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - .25))}><Minus size={16} /></button>
      <button type="button" className="icon-button" aria-label="Увеличить страницу" disabled={zoom >= 2.5} onClick={() => setZoom(Math.min(2.5, zoom + .25))}><Plus size={16} /></button>
    </div>}
    {pdf && unlocated && <p className="workspace-tool-foot">Страница цитаты не определена. Открыта первая страница.</p>}
    <div className="pdf-sheet" ref={sheet}>
      {error ? <p className="error-text" role="alert">{error}</p>
        : !pdf ? <p className="thinking" role="status"><LoaderCircle size={16} aria-hidden />Открываю PDF…</p>
          : <>
            {renderedPage !== page && <p className="thinking" role="status"><LoaderCircle size={16} aria-hidden />Показываю страницу…</p>}
            <canvas ref={canvas} aria-label={`Страница ${page} PDF`} style={{ visibility: renderedPage === page ? 'visible' : 'hidden' }} />
          </>}
    </div>
  </>
}
