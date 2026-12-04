import { BookOpen, FilePenLine, LoaderCircle, Quote } from 'lucide-react'
import { useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Root, PhrasingContent } from 'mdast'
import { CopyButton } from './CopyButton'
import { ExportMenu } from './ExportMenu'
import type { Message } from './api'
import { answerMarkdown } from './transcriptExport'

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
        for (const match of child.value.matchAll(/\[(\d+)\]/g)) {
          const index = match.index
          if (!numbers.has(Number(match[1]))) continue
          if (index > offset) updated.push({ type: 'text', value: child.value.slice(offset, index) })
          updated.push({
            type: 'link', url: `#cite-${match[1]}`,
            children: [{ type: 'text', value: match[0] }],
          })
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
    <div className="thinking" role="status"><LoaderCircle size={16} aria-hidden />{current}</div>
    <time aria-label="Время ожидания" dateTime={`PT${seconds}S`}>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</time>
    {previous.length > 0 && <details className="stream-history">
      <summary>Пройденные этапы</summary>
      <ul>{previous.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
    </details>}
  </div>
}

export default function Answer({ message, stage, steps, selectedCitation, onCitation, onSources, onCopyError, onExportError, onDraft }: {
  message: Message
  stage: string
  steps: string[]
  selectedCitation?: number
  onCitation: (number: number) => void
  onSources: () => void
  onCopyError: () => void
  onExportError: () => void
  onDraft: () => void
}) {
  const numbers = new Set(message.citations.map((source) => source.number))
  return (
    <article className="answer" aria-label="Ответ DocuMind">
      <div className="answer-author"><span className="answer-mark"><BookOpen size={16} aria-hidden /></span>DocuMind</div>
      {message.pending && <Progress stage={stage} steps={steps} />}
      {message.content ? (
        <div className="markdown">
          <Markdown
            remarkPlugins={[remarkGfm, citationLinks(numbers)]}
            components={{
              a: ({ href, children }) => {
                const citation = href?.match(/^#cite-(\d+)$/)
                if (citation && numbers.has(Number(citation[1]))) return (
                  <button type="button" className="citation" aria-label={`Источник ${citation[1]}`}
                    aria-pressed={selectedCitation === Number(citation[1])}
                    onClick={() => onCitation(Number(citation[1]))}>{citation[1]}</button>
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
      {!message.pending && (
        <div className="answer-actions">
          <CopyButton value={message.content} label="Копировать весь ответ" onError={onCopyError} />
          <ExportMenu title="Ответ DocuMind" markdown={answerMarkdown(message)} label="Скачать ответ" onError={onExportError} />
          <button type="button" className="button subtle" onClick={onDraft}><FilePenLine size={16} />В черновик</button>
          {message.citations.length > 0 && (
            <button type="button" className="button subtle" onClick={onSources}>
              <Quote size={16} />{message.citations.length} {message.citations.length === 1 ? 'источник' : message.citations.length < 5 ? 'источника' : 'источников'}
            </button>
          )}
        </div>
      )}
      {!message.pending && message.warning && <p className="answer-warning">{message.warning}</p>}
    </article>
  )
}
