export function readTab(key: string) {
  try { return sessionStorage.getItem(key) } catch { return null }
}

export function readTabJson<T>(key: string): T | null {
  try { return JSON.parse(readTab(key) ?? 'null') as T | null } catch { return null }
}

export function saveTab(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value)
    return true
  } catch { return false }
}
