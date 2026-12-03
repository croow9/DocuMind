import { ArrowUp, ChevronDown, FileText, Globe2, Paperclip, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, RefObject } from 'react'
import type { Document, OwnProfile, Profile, Scope } from './api'

export function Composer({
  draft, onDraft, onSend, onStop, onUpload, onSignIn, scope, onScope, documents, profiles,
  ownProfiles, demo, streaming, disabled, input,
}: {
  draft: string; onDraft: (value: string) => void; onSend: () => void; onStop: () => void
  onUpload: () => void; onSignIn: () => void; scope: Scope; onScope: (scope: Scope) => void
  documents: Document[]; profiles: Profile[]; ownProfiles: OwnProfile[]; demo: boolean
  streaming: boolean; disabled: boolean; input: RefObject<HTMLTextAreaElement | null>
}) {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const ready = documents.filter((item) => item.status === 'ready')
  const hasDraft = Boolean(draft.trim())
  const scopeLabel = scope.mode === 'web' ? 'Веб-поиск'
    : scope.ids.length ? `Выбрано: ${scope.ids.length}` : 'Все документы'

  useEffect(() => {
    if (!open) return
    const handle = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', handle)
    return () => document.removeEventListener('pointerdown', handle)
  }, [open])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (hasDraft && !disabled && !streaming) onSend()
  }

  function keyboard(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (hasDraft && !disabled && !streaming) onSend()
    }
  }

  return (
    <form className="composer" onSubmit={submit} aria-label="Задать вопрос">
      <textarea ref={input} rows={2} maxLength={2000} aria-label="Ваш вопрос" value={draft}
        onChange={(event) => onDraft(event.target.value)} onKeyDown={keyboard}
        placeholder={scope.mode === 'web' ? 'Вопрос по веб-документации…' : 'Задайте вопрос по документам…'} />
      <div className="composer-tools">
        <button type="button" className="icon-button attach" aria-label="Загрузить документ" title="Загрузить документ"
          onClick={onUpload}><Paperclip size={19} /></button>
        <div className="scope" ref={menu} onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
        }} onKeyDown={(event) => {
          if (event.key === 'Escape' && open) { setOpen(false); trigger.current?.focus() }
        }}>
          <button ref={trigger} type="button" className="button scope-trigger" aria-expanded={open}
            aria-controls="search-scope" onClick={() => setOpen(!open)}>
            {scope.mode === 'web' ? <Globe2 size={16} /> : <FileText size={16} />}
            {scopeLabel}<ChevronDown size={14} />
          </button>
          {open && <div className="scope-menu" id="search-scope">
            <div className="segmented" aria-label="Где искать">
              <button type="button" aria-pressed={scope.mode === 'documents'}
                onClick={() => onScope(scope.mode === 'documents' ? scope : { mode: 'documents', ids: [] })}>Документы</button>
              <button type="button" aria-pressed={scope.mode === 'web'} onClick={() => {
                if (demo) { setOpen(false); onSignIn() }
                else if (scope.mode !== 'web') onScope({ mode: 'web', profile: profiles.find((item) => item.is_default)?.name ?? '' })
              }}>Веб-поиск</button>
            </div>
            {scope.mode === 'documents' ? <>
              <div className="scope-heading">
                <strong>Область поиска</strong>
                {scope.ids.length > 0 && <button className="text-button" type="button"
                  onClick={() => onScope({ mode: 'documents', ids: [] })}>Сбросить</button>}
              </div>
              {ready.length === 0 && <p className="muted small">Здесь появятся готовые к поиску документы.</p>}
              {ready.map((item) => <label className="check-row" key={item.id}>
                <input type="checkbox" checked={scope.ids.includes(item.id)}
                  disabled={scope.ids.length >= 20 && !scope.ids.includes(item.id)}
                  onChange={() => onScope({
                    mode: 'documents',
                    ids: scope.ids.includes(item.id) ? scope.ids.filter((id) => id !== item.id) : [...scope.ids, item.id],
                  })} />
                <span>{item.title}</span>
              </label>)}
            </> : <label className="field scope-field">Список сайтов
              <select value={`${scope.personal ? 'own' : 'preset'}:${scope.profile}`} onChange={(event) => {
                const [kind, ...id] = event.target.value.split(':')
                onScope({ mode: 'web', profile: id.join(':'), personal: kind === 'own' })
              }}>
                {!profiles.length && <option value="preset:">По умолчанию</option>}
                {profiles.map((item) => <option key={item.name} value={`preset:${item.name}`}>{item.title}</option>)}
                {ownProfiles.map((item) => <option key={item.id} value={`own:${item.id}`}>{item.title}</option>)}
              </select>
            </label>}
          </div>}
        </div>
        <span className="composer-spacer" />
        {draft.length >= 1800 && <span className="character-count">{draft.length}/2000</span>}
        {streaming
          ? <button className="send-button" type="button" onClick={onStop} aria-label="Остановить ответ" title="Остановить ответ"><Square size={16} fill="currentColor" /></button>
          : <button className="send-button" type="submit" disabled={!hasDraft || disabled}
            aria-label="Отправить вопрос" title="Отправить вопрос"><ArrowUp size={21} strokeWidth={2.2} /></button>}
      </div>
    </form>
  )
}
