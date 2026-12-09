import { api } from './api'

const visitorKey = 'documind-visitor'

export async function recordSiteVisit() {
  try {
    let visitorId = localStorage.getItem(visitorKey)
    if (!visitorId || !/^[0-9a-f]{32}$/.test(visitorId)) {
      visitorId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
        (byte) => byte.toString(16).padStart(2, '0')).join('')
      localStorage.setItem(visitorKey, visitorId)
    }
    await api.recordSiteVisit(visitorId)
  } catch {
    // Statistics must never interrupt the workspace.
  }
}
