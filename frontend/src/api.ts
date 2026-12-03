export type Conversation = { id: string; title: string; created_at: string }
export type Source = {
  number: number
  document_id: string | null
  chunk_id: string | null
  document_title: string
  heading_path: string | null
  content: string
  url: string | null
}
export type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  created_at: string
  citations: Source[]
  pending?: boolean
}
export type Detail = Conversation & { messages: Message[] }
export type Document = {
  id: string
  title: string
  source_type: 'upload' | 'url'
  original_filename: string | null
  source_url: string | null
  status: 'pending' | 'processing' | 'ready' | 'failed'
  chunk_count: number
  error: string | null
  created_at: string
}
export type Profile = { name: string; title: string; description: string; domains_count: number; is_default: boolean }
export type OwnProfile = { id: string; title: string; description: string; domains: string[] }
export type ProfileInput = Omit<OwnProfile, 'id'>
export type Scope = { mode: 'documents'; ids: string[] } | { mode: 'web'; profile: string; personal?: boolean }
export type Session = { email: string; token: string }

type ChatEvent =
  | { event: 'status'; data: { stage: 'searching' | 'answering'; text: string } }
  | { event: 'sources'; data: Source[] }
  | { event: 'token'; data: { text: string } }
  | { event: 'done'; data: { message_id: string; citations: number[] } }
  | { event: 'error'; data: { detail: string } }

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export function errorText(error: unknown) {
  return error instanceof ApiError ? error.message : 'Не удалось связаться с сервером. Проверьте соединение и попробуйте снова.'
}

async function request(path: string, token?: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(`/api/v1${path}`, { ...init, headers })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const detail = body?.detail
    const retry = response.headers.get('Retry-After')
    const message = typeof detail === 'string'
      ? detail
      : Array.isArray(detail) ? 'Проверьте введённые данные.' : 'Сервер не смог обработать запрос.'
    throw new ApiError(response.status, retry ? `${message} Повторите через ${retry} с.` : message)
  }
  return response
}

async function json<T>(path: string, token?: string, init?: RequestInit): Promise<T> {
  const response = await request(path, token, init)
  return response.json()
}

function payload(body: object, method = 'POST'): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

async function all<T>(path: string, token: string) {
  const items: T[] = []
  const pageSize = 100
  while (true) {
    const page = await json<T[]>(`${path}?limit=${pageSize}&offset=${items.length}`, token)
    items.push(...page)
    if (page.length < pageSize) return items
  }
}

export const api = {
  async signIn(email: string, password: string): Promise<Session> {
    const { access_token } = await json<{ access_token: string }>('/auth/login', undefined, {
      method: 'POST',
      body: new URLSearchParams({ username: email, password }),
    })
    return { email, token: access_token }
  },
  async register(email: string, password: string) {
    await request('/auth/register', undefined, payload({ email, password }))
    return api.signIn(email, password)
  },
  conversations: (token: string) => all<Conversation>('/conversations', token),
  conversation: (token: string, id: string, signal?: AbortSignal) =>
    json<Detail>(`/conversations/${id}`, token, { signal }),
  createConversation: (token: string, signal: AbortSignal) =>
    json<Conversation>('/conversations', token, { method: 'POST', signal }),
  deleteConversation: (token: string, id: string) =>
    request(`/conversations/${id}`, token, { method: 'DELETE' }),
  documents: (token: string) => all<Document>('/documents', token),
  upload: (token: string, file: File) => {
    const body = new FormData()
    body.append('file', file)
    return json<Document>('/documents/upload', token, { method: 'POST', body })
  },
  deleteDocument: (token: string, id: string) =>
    request(`/documents/${id}`, token, { method: 'DELETE' }),
  profiles: (token: string) => json<Profile[]>('/web-profiles', token),
  ownProfiles: (token: string) => json<OwnProfile[]>('/my-web-profiles', token),
  saveProfile: (token: string, profile: ProfileInput, id?: string) =>
    id ? json<OwnProfile>(`/my-web-profiles/${id}`, token, payload(profile, 'PATCH'))
      : json<OwnProfile>('/my-web-profiles', token, payload(profile)),
  deleteProfile: (token: string, id: string) =>
    request(`/my-web-profiles/${id}`, token, { method: 'DELETE' }),
}

function decodeEvent(frame: string): ChatEvent | undefined {
  let event = ''
  const data: string[] = []
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
  }
  if (data.length && ['status', 'sources', 'token', 'done', 'error'].includes(event)) {
    return { event, data: JSON.parse(data.join('\n')) } as ChatEvent
  }
}

export async function* answer(token: string, id: string, question: string, scope: Scope, signal: AbortSignal) {
  const body = scope.mode === 'web'
    ? { question, web_search: true, [scope.personal ? 'my_web_profile_id' : 'web_profile']: scope.profile || undefined }
    : { question, document_ids: scope.ids.length ? scope.ids : undefined }
  const response = await request(`/conversations/${id}/messages`, token, {
    ...payload(body), signal, headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
  })
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new ApiError(502, 'Сервер не открыл поток ответа.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop() ?? ''
      for (const frame of frames) {
        const event = decodeEvent(frame)
        if (event) yield event
      }
      if (done) return
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
