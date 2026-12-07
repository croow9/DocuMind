function words(text: string) {
  return [...text.matchAll(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu)].map(({ 0: value, index }) => ({
    value: value.toLocaleLowerCase().replaceAll('ё', 'е'), start: index, end: index + value.length,
  }))
}

export function citationHighlight(quote: string, answer: string, number: number) {
  const marker = new RegExp(`\\[(?:\\d+\\s*,\\s*)*${number}(?:\\s*,\\s*\\d+)*\\]`)
  const citedBlocks = answer.split(/\n\s*\n|\n(?=\s*(?:\d+[.)]|[-*])\s)/).filter((block) => marker.test(block))
  const citedText = (citedBlocks.length ? citedBlocks.join('\n') : answer).replace(/\[\d+(?:\s*,\s*\d+)*\]/g, ' ')
  const source = words(quote)
  const emphasised = [...citedText.matchAll(/\*\*([^*\n]+)\*\*/g)].map((match) => match[1])

  for (const candidate of [...emphasised, citedText]) {
    const target = words(candidate)
    let best = { start: 0, count: 0 }
    for (let start = 0; start < source.length; start++) {
      for (let offset = 0; offset < target.length; offset++) {
        if (source[start].value !== target[offset].value) continue
        let count = 1
        while (count < 8 && source[start + count] && target[offset + count]?.value === source[start + count].value) count++
        if (count <= best.count) continue
        const meaningful = source.slice(start, start + count).filter(({ value }) => value.length >= 4 || /^\d{3,}$/.test(value))
        if (meaningful.length >= 2 && (!emphasised.includes(candidate) || count === target.length)) best = { start, count }
      }
    }
    if (best.count) return quote.slice(source[best.start].start, source[best.start + best.count - 1].end)
  }
}

export function HighlightedText({ text, excerpt }: { text: string; excerpt?: string }) {
  const start = excerpt ? text.indexOf(excerpt) : -1
  if (start < 0 || !excerpt) return <>{text}</>
  return <>{text.slice(0, start)}<mark>{excerpt}</mark>{text.slice(start + excerpt.length)}</>
}
