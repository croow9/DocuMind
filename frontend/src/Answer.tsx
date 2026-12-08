import { BookOpen, Quote, ThumbsDown, ThumbsUp } from 'lucide-react'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Root, PhrasingContent } from 'mdast'
import { CopyButton } from './CopyButton'
import { ExportMenu } from './ExportMenu'
import type { FeedbackValue, Message } from './api'
import { answerMarkdown } from './transcriptExport'
import { afterTransitions } from './transitions'

const codeLabels: Record<string, string> = {
  bash: 'Bash', javascript: 'JavaScript', js: 'JavaScript', json: 'JSON', html: 'HTML',
  python: 'Python', py: 'Python', shell: 'Shell', sh: 'Shell', sql: 'SQL',
  typescript: 'TypeScript', ts: 'TypeScript', yaml: 'YAML', yml: 'YAML',
  prompt: 'Промпт', text: 'Текст', plaintext: 'Текст', txt: 'Текст',
}

function citationLinks(numbers: Set<number>) {
  return () => (tree: Root) => {
    function walk(node: Root | Root['children'][number] | PhrasingContent) {
      if (node.type === 'link' || !('children' in node)) return
      const children = node.children as PhrasingContent[]
      const updated: PhrasingContent[] = []
      for (const child of children) {
        if (child.type !== 'text') {
          walk(child)
          updated.push(child)
          continue
        }
        let offset = 0
        for (const match of child.value.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) {
          const index = match.index
          const references = match[1].split(',').map(Number).filter((number) => numbers.has(number))
          if (!references.length) continue
          if (index > offset) updated.push({ type: 'text', value: child.value.slice(offset, index) })
          for (const number of references) {
            updated.push({ type: 'link', url: `#cite-${number}`, children: [{ type: 'text', value: `[${number}]` }] })
          }
          offset = index + match[0].length
        }
        if (offset < child.value.length) updated.push({ type: 'text', value: child.value.slice(offset) })
      }
      children.splice(0, children.length, ...updated)
    }
    walk(tree)
  }
}

function Progress({ stage, steps }: { stage: string; steps: string[] }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const current = stage || 'Готовлю ответ…'
  const previous = steps.slice(0, -1)
  return <div className="stream-progress">
    <div className="thinking" role="status">
      <span className="reading-lines" aria-hidden="true"><i /><i /><i /></span>
      <span key={current} className="reading-stage">{current}</span>
    </div>
    <time aria-label="Время ожидания" dateTime={`PT${seconds}S`}>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</time>
    {previous.length > 0 && <details className="stream-history">
      <summary>Пройденные этапы</summary>
      <ul>{previous.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
    </details>}
  </div>
}

function InlineSourcesSlot({ children }: { children?: ReactNode }) {
  const [retained, setRetained] = useState(false)
  const slot = useRef<HTMLDivElement>(null)
  const last = useRef<ReactNode>(null)
  useLayoutEffect(() => { if (children) last.current = children }, [children])
  const open = Boolean(children)
  useLayoutEffect(() => {
    if (open) setRetained(true)
    else if (slot.current) return afterTransitions(slot.current, () => {
      last.current = null
      setRetained(false)
    })
  }, [open])
  if (!open && !retained) return null
  return <div ref={slot} className="inline-sources-slot" data-open={open} inert={!open}>
    <div className="inline-sources-body">{children ?? last.current}</div>
  </div>
}

export default function Answer({ message, stage, steps, selectedCitation, sourcesOpen, inlineSources, onCitation, onSources, onCopyError, onExportError, onDraft, onFeedback, onSearchAll, onFirstText, permalink, linked }: {
  message: Message
  stage: string
  steps: string[]
  selectedCitation?: number
  sourcesOpen: boolean
  inlineSources?: ReactNode
  permalink?: string
  linked?: boolean
  onCitation: (number: number, trigger: HTMLButtonElement, pointer: boolean) => void
  onSources: (trigger: HTMLButtonElement) => void
  onCopyError: () => void
  onExportError: () => void
  onDraft: (trigger: HTMLElement | null) => void
  onFeedback?: (value: FeedbackValue | null) => Promise<void>
  onFirstText: (element: HTMLElement) => void
  onSearchAll?: () => void
}) {
  const [savingFeedback, setSavingFeedback] = useState(false)
  async function rate(value: FeedbackValue) {
    if (!onFeedback || savingFeedback) return
    setSavingFeedback(true)
    try { await onFeedback(message.feedback === value ? null : value) }
    finally { setSavingFeedback(false) }
  }
  const numbers = new Set(message.citations.map((source) => source.number))
  const article = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const hasText = Boolean(message.content)
  const reveal = useEffectEvent(() => { if (body.current) onFirstText(body.current) })
  useLayoutEffect(() => { if (hasText) reveal() }, [hasText])
  useEffect(() => {
    if (!linked) return
    const frame = requestAnimationFrame(() => {
      article.current?.focus({ preventScroll: true })
      article.current?.scrollIntoView({ block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [linked])
  return (
    <article id={`answer-${message.id}`} ref={article} tabIndex={-1} className="answer" aria-label="Ответ DocuMind">
      <div className="answer-author"><span className="answer-mark"><BookOpen size={16} aria-hidden /></span>DocuMind</div>
      {message.pending && <Progress stage={stage} steps={steps} />}
      {message.content ? (
        <div className="markdown" ref={body}>
          <Markdown
            remarkPlugins={[remarkGfm, citationLinks(numbers)]}
            components={{
              a: ({ href, children }) => {
                const citation = href?.match(/^#cite-(\d+)$/)
                if (citation && numbers.has(Number(citation[1]))) return (
                  <button type="button" className="citation" aria-label={`Источник ${citation[1]}`}
                    aria-pressed={selectedCitation === Number(citation[1])}
                    onClick={(event) => onCitation(Number(citation[1]), event.currentTarget, event.detail > 0)}>{citation[1]}</button>
                )
                return <a href={href} target="_blank" rel="noreferrer">{children}</a>
              },
              img: ({ alt }) => <span>{alt}</span>,
              table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
              pre: ({ node, children }) => {
                const code = node?.children.find((child) => child.type === 'element' && child.tagName === 'code')
                if (!code || code.type !== 'element') return <pre>{children}</pre>
                const value = code.children.map((child) => child.type === 'text' ? child.value : '').join('').replace(/\n$/, '')
                const classNames = code.properties.className
                const language = Array.isArray(classNames)
                  ? classNames.map(String).find((name) => name.startsWith('language-'))?.slice(9) : undefined
                const label = (language && codeLabels[language]) || language || 'Код'
                const action = label === 'Промпт' ? 'Копировать промпт' : label === 'Текст' ? 'Копировать текст' : 'Копировать код'
                return <div className="code-block">
                  <div className="code-toolbar"><span>{label}</span>
                    <CopyButton value={value} label={action} onError={onCopyError} />
                  </div>
                  <pre>{children}</pre>
                </div>
              },
            }}
          >{message.content}</Markdown>
        </div>
      ) : null}
      {message.pending && message.content && <span className="streaming-cursor" aria-hidden />}
      {onSearchAll && <button className="button secondary broaden-search" type="button" onClick={onSearchAll}>Искать по всем документам</button>}
      {!message.pending && (
        <div className="answer-actions">
          {message.citations.length > 0 && (
            <button type="button" className="button subtle" aria-expanded={sourcesOpen} onClick={(event) => onSources(event.currentTarget)}>
              <Quote size={16} aria-hidden />Источники
            </button>
          )}
          <CopyButton value={message.content} label="Копировать" onError={onCopyError} />
          {onFeedback && <div className="answer-feedback" role="group" aria-label="Оценка ответа" aria-busy={savingFeedback}>
            <button type="button" className="button subtle" title="Ответ помог" aria-label="Ответ помог"
              aria-pressed={message.feedback === 'up'} aria-disabled={savingFeedback} onClick={() => void rate('up')}>
              <ThumbsUp size={16} aria-hidden />
            </button>
            <button type="button" className="button subtle" title="Ответ не помог" aria-label="Ответ не помог"
              aria-pressed={message.feedback === 'down'} aria-disabled={savingFeedback} onClick={() => void rate('down')}>
              <ThumbsDown size={16} aria-hidden />
            </button>
          </div>}
          <ExportMenu title="Ответ DocuMind" markdown={answerMarkdown(message)} label="Ещё" onError={onExportError} onDraft={onDraft}
            permalink={permalink ? { url: permalink, label: 'Копировать ссылку на ответ', onError: onCopyError } : undefined} />
        </div>
      )}
      <InlineSourcesSlot>{inlineSources}</InlineSourcesSlot>
      {!message.pending && message.warning && <p className="answer-warning">{message.warning}</p>}
    </article>
  )
}
