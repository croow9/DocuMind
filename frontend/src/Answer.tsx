import { BookOpen, Check, Copy, LoaderCircle, Quote } from 'lucide-react'
import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Root, PhrasingContent } from 'mdast'
import type { Message } from './api'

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

export default function Answer({ message, stage, selectedCitation, onCitation, onSources, onCopyError }: {
  message: Message
  stage: string
  selectedCitation?: number
  onCitation: (number: number) => void
  onSources: () => void
  onCopyError: () => void
}) {
  const [copied, setCopied] = useState(false)
  const numbers = new Set(message.citations.map((source) => source.number))
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopied(true)
    } catch {
      onCopyError()
    }
  }
  return (
    <article className="answer" aria-label="Ответ DocuMind">
      <div className="answer-author"><span className="answer-mark"><BookOpen size={16} aria-hidden /></span>DocuMind</div>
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
            }}
          >{message.content}</Markdown>
        </div>
      ) : <p className="thinking" role="status"><LoaderCircle size={16} aria-hidden />{stage || 'Готовлю ответ…'}</p>}
      {message.pending && message.content && <span className="streaming-cursor" aria-hidden />}
      {!message.pending && (
        <div className="answer-actions">
          <button type="button" className="button subtle" onClick={copy} aria-label={copied ? 'Ответ скопирован' : 'Копировать ответ'}>
            {copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Скопировано' : 'Копировать'}
          </button>
          {message.citations.length > 0 && (
            <button type="button" className="button subtle" onClick={onSources}>
              <Quote size={16} />{message.citations.length} {message.citations.length === 1 ? 'источник' : message.citations.length < 5 ? 'источника' : 'источников'}
            </button>
          )}
        </div>
      )}
    </article>
  )
}
