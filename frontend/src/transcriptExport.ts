import type { Message, Source } from './api'

function plainLine(value: string) {
  return value.replace(/[\r\n]/g, ' ')
}

function sourceLine(source: Source) {
  const location = [source.heading_path, source.page_number ? `стр. ${source.page_number}` : null].filter(Boolean).join(', ')
  const label = `[${source.number}] ${plainLine(source.document_title)}${location ? ` (${plainLine(location)})` : ''}`
  const link = source.url && /^https?:\/\//i.test(source.url) ? ` — <${encodeURI(source.url)}>` : ''
  return `- ${label}${link}`
}

export function answerMarkdown(message: Message) {
  if (!message.citations.length) return message.content.trim()
  return `${message.content.trim()}\n\n### Источники\n\n${message.citations.map(sourceLine).join('\n')}`
}

export function transcriptMarkdown(title: string, messages: Message[]) {
  return [`# ${plainLine(title)}`, ...messages.filter((message) => !message.pending)
    .map((message) => `## ${message.role === 'user' ? 'Вы' : 'DocuMind'}\n\n${answerMarkdown(message)}`)].join('\n\n')
}

export function exportName(title: string) {
  return title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 100) || 'DocuMind'
}

export function saveDownload(blob: Blob, fileName: string) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
