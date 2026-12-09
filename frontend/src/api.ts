export type Conversation = { id: string; title: string; created_at: string; pinned?: boolean }
export type Source = {
  number: number
  document_id: string | null
  chunk_id: string | null
  document_title: string
  heading_path: string | null
  content: string
  url: string | null
  page_number?: number | null
}
export type FeedbackValue = 'up' | 'down'
export type Message = {
  id: string
  role: 'user' | 'assistant'
  content: string
  created_at: string
  citations: Source[]
  pending?: boolean
  search_scope?: SearchScope | null
  reply_to?: string | null
  warning?: string
  feedback?: FeedbackValue | null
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
type SiteScope = { profile: string; personal?: boolean }
export type Scope = { mode: 'documents'; ids: string[] } | ({ mode: 'web' } & SiteScope)
  | ({ mode: 'mixed'; ids: string[] } & SiteScope)
export type SearchScope = {
  document_ids?: string[] | null; web_search: boolean; include_documents?: boolean
  web_profile?: string | null; my_web_profile_id?: string | null
}
export type TurnAction = { mode: 'retry' | 'edit'; message: Message }
export type PdfFile = { data: Uint8Array<ArrayBuffer>; page: number | null }
export type PdfCitation = Pick<Source, 'content' | 'page_number'>
export type Session = { email: string; token: string }
export type Account = {
  id: string
  email: string
  display_name: string | null
  created_at: string
  uploaded_files: number
  library_documents: number
  has_password: boolean
  questions_count: number
  positive_ratings: number
  negative_ratings: number
}

export type OAuthProvider = 'google' | 'github'
export type SourceFragment = { id: string; heading_path: string | null; content: string }

type ChatEvent =
  | { event: 'accepted'; data: { message_id: string } }
  | { event: 'status'; data: { stage: 'searching' | 'documents' | 'sources_found' | 'answering' | 'warning'; text: string } }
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

async function all<T>(path: string, token: string, options?: { query?: string; signal?: AbortSignal }) {
  const items: T[] = []
  const pageSize = 100
  while (true) {
    const params = new URLSearchParams({ limit: String(pageSize), offset: String(items.length) })
    if (options?.query) params.set('q', options.query)
    const page = await json<T[]>(`${path}?${params}`, token, { signal: options?.signal })
    items.push(...page)
    if (page.length < pageSize) return items
  }
}

export const api = {
  recordSiteVisit: (visitorId: string) => request('/analytics/visits', undefined, {
    ...payload({ visitor_id: visitorId }),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
  }),
  async signIn(email: string, password: string, signal?: AbortSignal): Promise<Session> {
    const { access_token } = await json<{ access_token: string }>('/auth/login', undefined, {
      method: 'POST',
      body: new URLSearchParams({ username: email, password }),
      signal,
    })
    return { email, token: access_token }
  },
  async register(email: string, password: string, signal?: AbortSignal) {
    await request('/auth/register', undefined, { ...payload({ email, password }), signal })
  },
  oauthProviders: (signal?: AbortSignal) => json<OAuthProvider[]>('/auth/oauth/providers', undefined, { signal }),
  forgotPassword: (email: string, signal: AbortSignal) =>
    request('/auth/password/forgot', undefined, { ...payload({ email }), signal }),
  resetPassword: (token: string, password: string, signal: AbortSignal) =>
    request('/auth/password/reset', undefined, { ...payload({ token, password }), signal }),
  sourceContext: (token: string, documentId: string, chunkId: string, signal: AbortSignal) =>
    json<SourceFragment[]>(`/documents/${documentId}/fragments/${chunkId}`, token, { signal }),
  oauthStart: (provider: OAuthProvider, signal: AbortSignal) =>
    json<{ authorization_url: string }>(`/auth/oauth/${provider}/start`, undefined, { method: 'POST', signal }),
  async oauthComplete(provider: OAuthProvider, code: string, state: string): Promise<Session> {
    const { email, access_token } = await json<{ email: string; access_token: string }>(
      `/auth/oauth/${provider}/complete`, undefined, payload({ code, state }),
    )
    return { email, token: access_token }
  },
  account: (token: string, signal?: AbortSignal) => json<Account>('/auth/me', token, { signal }),
  updateAccount: (token: string, displayName: string | null) =>
    json<Account>('/auth/me', token, payload({ display_name: displayName }, 'PATCH')),
  changePassword: (token: string, currentPassword: string, newPassword: string) =>
    json<{ access_token: string }>('/auth/me/password', token, payload({
      current_password: currentPassword,
      new_password: newPassword,
    })),
  conversations: (token: string, query?: string, signal?: AbortSignal) => all<Conversation>('/conversations', token, { query, signal }),
  conversation: (token: string, id: string, signal?: AbortSignal) =>
    json<Detail>(`/conversations/${id}`, token, { signal }),
  createConversation: (token: string, signal: AbortSignal) =>
    json<Conversation>('/conversations', token, { method: 'POST', signal }),
  deleteConversation: (token: string, id: string) =>
    request(`/conversations/${id}`, token, { method: 'DELETE' }),
  updateConversation: (token: string, id: string, changes: { title?: string; pinned?: boolean }) =>
    json<Conversation>(`/conversations/${id}`, token, payload(changes, 'PATCH')),
  setFeedback: (token: string, conversationId: string, messageId: string, feedback: FeedbackValue | null) =>
    json<{ feedback: FeedbackValue | null }>(`/conversations/${conversationId}/messages/${messageId}/feedback`, token, payload({ feedback }, 'PUT')),
  documents: (token: string) => all<Document>('/documents', token),
  upload: (token: string, file: File) => {
    const body = new FormData()
    body.append('file', file)
    return json<Document>('/documents/upload', token, { method: 'POST', body })
  },
  deleteDocument: (token: string, id: string) =>
    request(`/documents/${id}`, token, { method: 'DELETE' }),
  documentText: (token: string, id: string, signal: AbortSignal) =>
    request(`/documents/${id}/text`, token, { signal }).then((response) => response.text()),
  documentFragments: (token: string, id: string, offset: number, limit: number, signal: AbortSignal) =>
    json<SourceFragment[]>(`/documents/${id}/fragments?offset=${offset}&limit=${limit}`, token, { signal }),
  async previewPdf(token: string, documentId: string, signal: AbortSignal, citation?: PdfCitation): Promise<PdfFile> {
    const response = await request(`/documents/${documentId}/pdf`, token, {
      ...payload({ quote: citation?.page_number ? undefined : citation?.content.slice(0, 800) }), signal,
    })
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      page: citation?.page_number ?? (Number(response.headers.get('X-PDF-Page')) || null),
    }
  },
  profiles: () => json<Profile[]>('/web-profiles'),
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
  if (data.length && ['accepted', 'status', 'sources', 'token', 'done', 'error'].includes(event)) {
    return { event, data: JSON.parse(data.join('\n')) } as ChatEvent
  }
}

export function searchScope(scope: Scope): SearchScope {
  return {
    web_search: scope.mode !== 'documents',
    include_documents: scope.mode === 'mixed',
    document_ids: scope.mode !== 'web' && scope.ids.length ? scope.ids : undefined,
    web_profile: scope.mode !== 'documents' && !scope.personal ? scope.profile || undefined : undefined,
    my_web_profile_id: scope.mode !== 'documents' && scope.personal ? scope.profile || undefined : undefined,
  }
}

export function scopeForMessage(value: SearchScope | null | undefined, fallback: Scope): Scope {
  if (!value) return fallback
  if (!value.web_search) return { mode: 'documents', ids: value.document_ids ?? [] }
  const site = { profile: value.my_web_profile_id ?? value.web_profile ?? '', personal: Boolean(value.my_web_profile_id) }
  return value.include_documents ? { mode: 'mixed', ids: value.document_ids ?? [], ...site } : { mode: 'web', ...site }
}

export async function* answer(token: string, id: string, question: string, scope: Scope, signal: AbortSignal, action?: TurnAction) {
  const body = {
    question, ...searchScope(scope), detailed_progress: true,
    retry_message_id: action?.mode === 'retry' ? action.message.id : undefined,
    edit_message_id: action?.mode === 'edit' ? action.message.id : undefined,
  }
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
