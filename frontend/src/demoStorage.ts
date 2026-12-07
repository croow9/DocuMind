import type { Detail } from './api'
import { demoHistory } from './demo'
import { readTabJson, saveTab } from './tabStorage'

const key = 'documind-demo-chats'
const fallbackKey = `${key}-fallback`

function parseDetails(value: unknown): Detail[] {
  return Array.isArray(value) ? value.filter((item): item is Detail =>
    typeof item?.id === 'string' && typeof item.title === 'string' && typeof item.created_at === 'string' && Array.isArray(item.messages)) : []
}

export function readDemoChats() {
  let saved: Detail[] = []
  try { saved = parseDetails(JSON.parse(localStorage.getItem(key) ?? 'null')) } catch { /* The tab copy remains readable. */ }
  return new Map([...demoHistory, ...parseDetails(readTabJson(key)), ...saved, ...parseDetails(readTabJson(fallbackKey))]
    .map((item) => [item.id, item]))
}

export function saveDemoChats(conversations: Map<string, Detail>, updated?: Detail) {
  const latest = readDemoChats()
  for (const [id, item] of conversations) {
    if (!latest.has(id)) latest.set(id, item)
  }
  if (updated) latest.set(updated.id, updated)
  const value = JSON.stringify([...latest.values()])
  try {
    localStorage.setItem(key, value)
    saveTab(fallbackKey, 'null')
  } catch { saveTab(fallbackKey, value) }
  return latest
}
