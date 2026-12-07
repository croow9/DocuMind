import { useEffect, useRef, useState } from 'react'
import { api, ApiError, errorText } from './api'
import type { SourceFragment } from './api'
import { demoSourceContext } from './demo'
import { HighlightedText } from './citationText'

export function SourceReader({ documentId, chunkId, excerpt, token, onExpired }: {
  documentId: string; chunkId?: string; excerpt?: string; token?: string; onExpired: () => void
}) {
  const [fragments, setFragments] = useState<SourceFragment[] | null>(() => token ? null : demoSourceContext(documentId))
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const current = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!token || !chunkId) return
    const request = new AbortController()
    api.sourceContext(token, documentId, chunkId, request.signal).then(setFragments).catch((reason: unknown) => {
      if (request.signal.aborted) return
      if (reason instanceof ApiError && reason.status === 401) onExpired()
      else setError(errorText(reason))
    })
    return () => request.abort()
  }, [attempt, chunkId, documentId, onExpired, token])

  useEffect(() => { current.current?.scrollIntoView({ block: 'center' }) }, [fragments])

  if (error) return <div className="source-reader">
    <p className="error-text" role="alert">{error}</p>
    <button className="button secondary" type="button" onClick={() => { setError(''); setAttempt(attempt + 1) }}>Повторить</button>
  </div>
  if (!fragments) return <p className="workspace-tool-foot" role="status">Открываю источник…</p>
  return <div className="source-reader" aria-label="Текст источника">
    {fragments.map((fragment) => <section key={fragment.id} ref={fragment.id === chunkId ? current : undefined}>
      {fragment.heading_path && <h3>{fragment.heading_path}</h3>}
      <p><HighlightedText text={fragment.content} excerpt={fragment.id === chunkId ? excerpt : undefined} /></p>
    </section>)}
  </div>
}
