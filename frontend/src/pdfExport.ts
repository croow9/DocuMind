import pdfMake from 'pdfmake/build/pdfmake'
import fonts from 'pdfmake/build/vfs_fonts'
import type { Content, ContentText, TDocumentDefinitions } from 'pdfmake/interfaces'
import type { PhrasingContent, RootContent } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

const markdownParser = unified().use(remarkParse).use(remarkGfm)
const ink = '#172620'
const muted = '#506258'

function inline(nodes: PhrasingContent[]): ContentText[] {
  return nodes.flatMap((node): ContentText[] => {
    switch (node.type) {
      case 'text': return [{ text: node.value }]
      case 'inlineCode': return [{ text: node.value, background: '#edf1e8', fontSize: 9.5 }]
      case 'break': return [{ text: '\n' }]
      case 'strong': return inline(node.children).map((child) => ({ ...child, bold: true }))
      case 'emphasis': return inline(node.children).map((child) => ({ ...child, italics: true }))
      case 'delete': return inline(node.children).map((child) => ({ ...child, decoration: 'lineThrough' }))
      case 'link': return inline(node.children).map((child) => ({
        ...child, color: '#235545', decoration: 'underline',
        link: /^https?:\/\//i.test(node.url) ? node.url : undefined,
      }))
      case 'image': case 'imageReference': return [{ text: node.alt || '' }]
      case 'linkReference': return inline(node.children)
      default: return []
    }
  })
}

function blocks(nodes: RootContent[]): Content[] {
  return nodes.flatMap((node): Content[] => {
    switch (node.type) {
      case 'heading':
        return [{ text: inline(node.children), fontSize: node.depth === 1 ? 21 : node.depth === 2 ? 15 : 12,
          bold: true, margin: [0, 9, 0, 6] }]
      case 'paragraph':
        return [{ text: inline(node.children), margin: [0, 0, 0, 8] }]
      case 'code':
        return [{ text: node.value.replace(/\t/g, '    '), preserveLeadingSpaces: true,
          background: '#f0f3ee', fontSize: 9.5, lineHeight: 1.23, margin: [8, 3, 0, 10] }]
      case 'blockquote':
        return [{ stack: blocks(node.children), color: muted, margin: [10, 0, 0, 6] }]
      case 'list': {
        const items = node.children.map((item) => ({ stack: blocks(item.children) }))
        return node.ordered ? [{ ol: items, start: node.start ?? 1, margin: [0, 0, 0, 6] }]
          : [{ ul: items, margin: [0, 0, 0, 6] }]
      }
      case 'table': {
        const width = Math.max(...node.children.map((row) => row.children.length))
        if (width > 5) {
          return node.children.map((row) => ({
            text: row.children.flatMap((cell, index) => [...(index ? [{ text: '  |  ' }] : []), ...inline(cell.children)]),
            margin: [0, 0, 0, 5],
          }))
        }
        const body = node.children.map((row, rowIndex) => Array.from({ length: width }, (_, index) => ({
          text: inline(row.children[index]?.children ?? []), bold: rowIndex === 0,
        })))
        return [{ table: { body, widths: Array<string>(width).fill('*'), headerRows: 1 },
          layout: 'lightHorizontalLines', margin: [0, 0, 0, 10] }]
      }
      case 'thematicBreak':
        return [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 493, y2: 0, lineColor: '#dce3d8' }], margin: [0, 5, 0, 12] }]
      default: return []
    }
  })
}

export function makePdf(title: string, markdown: string): Promise<Blob> {
  const tree = markdownParser.parse(markdown)
  const content = blocks(tree.children)
  if (tree.children[0]?.type !== 'heading' || tree.children[0].depth !== 1) {
    content.unshift({ text: title, fontSize: 21, bold: true, margin: [0, 0, 0, 11] })
  }
  const doc: TDocumentDefinitions = {
    info: { title, creator: 'DocuMind' },
    pageSize: 'A4',
    pageMargins: [51, 53, 51, 52],
    defaultStyle: { font: 'Roboto', fontSize: 10.5, lineHeight: 1.18, color: ink },
    header: { text: 'DocuMind', fontSize: 9, color: muted, margin: [51, 25, 51, 0] },
    footer: (page, count) => ({ text: `${page} / ${count}`, alignment: 'right', fontSize: 9, color: muted, margin: [51, 15, 51, 0] }),
    content,
  }
  return new Promise((resolve) => pdfMake.createPdf(doc, undefined, undefined, fonts).getBlob(resolve))
}
