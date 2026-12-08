import { ArrowUp, ChevronDown, FilePlus, FileText, Globe2, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, RefObject } from 'react'
import type { Document, OwnProfile, Profile, Scope } from './api'

export function Composer({
  draft, onDraft, onSend, onStop, onUpload, onSignIn, scope, onScope, documents, profiles,
  ownProfiles, demo, streaming, disabled, input,
}: {
  draft: string; onDraft: (value: string) => void; onSend: () => void; onStop: () => void
  onUpload: () => void; onSignIn: (reason?: string) => void; scope: Scope; onScope: (scope: Scope) => void
  documents: Document[]; profiles: Profile[]; ownProfiles: OwnProfile[]; demo: boolean
  streaming: boolean; disabled: boolean; input: RefObject<HTMLTextAreaElement | null>
}) {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const ready = documents.filter((item) => item.status === 'ready')
  const hasDraft = Boolean(draft.trim())
  const scopeLabel = scope.mode === 'web' ? 'Веб-поиск'
    : scope.mode === 'mixed' ? 'Документы и веб'
    : scope.ids.length ? `Выбрано: ${scope.ids.length}` : 'Все документы'
  const customized = scope.mode !== 'documents' || scope.ids.length > 0

  function chooseMode(mode: Scope['mode']) {
    if (mode === scope.mode) return
    const ids = scope.mode === 'web' ? [] : scope.ids
    if (mode === 'documents') { onScope({ mode, ids }); return }
    if (demo) {
      setOpen(false)
      trigger.current?.focus()
      onSignIn(mode === 'mixed' ? 'Войдите, чтобы искать по документам и в интернете.' : 'Войдите, чтобы искать в интернете.')
      return
    }
    const profile = scope.mode === 'documents' ? profiles.find((item) => item.is_default)?.name ?? '' : scope.profile
    const personal = scope.mode !== 'documents' && scope.personal
    onScope(mode === 'mixed' ? { mode, ids, profile, personal } : { mode, profile, personal })
  }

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
    <form className="composer" data-streaming={streaming} onSubmit={submit} aria-label="Задать вопрос">
      <textarea ref={input} rows={2} maxLength={2000} aria-label="Ваш вопрос" value={draft}
        onChange={(event) => onDraft(event.target.value)} onKeyDown={keyboard}
        placeholder={demo ? 'Спросите о релизах, HTTP 429 или инцидентах…' : scope.mode === 'documents' ? 'Задайте вопрос по документам…'
          : scope.mode === 'mixed' ? 'Вопрос по документам и интернету…' : 'Вопрос по веб-документации…'} />
      <div className="composer-tools">
        <button type="button" className="icon-button attach" aria-label={demo ? 'Добавить файл, требуется вход' : 'Добавить файл'}
          title={demo ? 'Войти, чтобы загрузить файл' : 'Загрузить документ'}
          onClick={onUpload}><FilePlus size={18} aria-hidden /><span>Добавить файл</span></button>
        <div className="scope" ref={menu} onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
        }} onKeyDown={(event) => {
          if (event.key === 'Escape' && open) { setOpen(false); trigger.current?.focus() }
        }}>
          <button ref={trigger} type="button" className={`button scope-trigger${customized ? ' scope-custom' : ''}`} aria-expanded={open}
            aria-controls="search-scope" aria-describedby="selected-search-scope" title={scopeLabel} onClick={() => setOpen(!open)}>
            {scope.mode !== 'documents' ? <Globe2 size={16} aria-hidden /> : <FileText size={16} aria-hidden />}
            Где искать<ChevronDown size={14} aria-hidden />
          </button>
          <span id="selected-search-scope" className="sr-only">{scopeLabel}</span>
          <div className="scope-menu" id="search-scope" hidden={!open} inert={!open}>
            <div className="segmented scope-modes" aria-label="Где искать">
              <button type="button" aria-pressed={scope.mode === 'documents'}
                onClick={() => chooseMode('documents')}>Документы</button>
              <button type="button" aria-pressed={scope.mode === 'web'} onClick={() => chooseMode('web')}>Веб{demo && <small>После входа</small>}</button>
              <button type="button" aria-pressed={scope.mode === 'mixed'} onClick={() => chooseMode('mixed')}>Документы и веб{demo && <small>После входа</small>}</button>
            </div>
            {scope.mode !== 'web' && <>
              <div className="scope-heading">
                <strong>Область поиска</strong>
                {scope.ids.length > 0 && <button className="text-button" type="button"
                  onClick={() => onScope({ ...scope, ids: [] })}>Сбросить</button>}
              </div>
              {ready.length === 0 && <p className="muted small">Здесь появятся готовые к поиску документы.</p>}
              {ready.map((item) => <label className="check-row" key={item.id}>
                <input type="checkbox" checked={scope.ids.includes(item.id)}
                  disabled={scope.ids.length >= 20 && !scope.ids.includes(item.id)}
                  onChange={() => onScope({
                    ...scope,
                    ids: scope.ids.includes(item.id) ? scope.ids.filter((id) => id !== item.id) : [...scope.ids, item.id],
                  })} />
                <span>{item.title}</span>
              </label>)}
            </>}
            {scope.mode !== 'documents' && <label className="field scope-field">Список сайтов
              <select value={`${scope.personal ? 'own' : 'preset'}:${scope.profile}`} onChange={(event) => {
                const [kind, ...id] = event.target.value.split(':')
                onScope({ ...scope, profile: id.join(':'), personal: kind === 'own' })
              }}>
                {!profiles.length && <option value="preset:">По умолчанию</option>}
                {profiles.map((item) => <option key={item.name} value={`preset:${item.name}`}>{item.title}</option>)}
                {ownProfiles.map((item) => <option key={item.id} value={`own:${item.id}`}>{item.title}</option>)}
              </select>
            </label>}
          </div>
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
