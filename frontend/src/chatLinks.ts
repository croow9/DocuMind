const id = '[a-zA-Z0-9-]{1,80}'
const route = new RegExp(`^/chat/(${id})$`)
const answer = new RegExp(`^answer-(${id})$`)
const serverId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export function readChatLink(path: string) {
  const [pathname, hash] = path.split('#', 2)
  const match = route.exec(pathname)
  return match ? { id: match[1], answerId: answer.exec(hash ?? '')?.[1], private: serverId.test(match[1]) } : null
}

export function chatPath(conversationId: string, answerId?: string) {
  return `/chat/${conversationId}${answerId ? `#answer-${answerId}` : ''}`
}

export function locationPath() {
  return location.pathname + location.hash
}
