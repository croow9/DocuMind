import { Ellipsis, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { useId, useRef } from 'react'
import type { Conversation } from './api'

export function HistoryMenu({ item, onPin, onRename, onDelete }: {
  item: Conversation
  onPin: () => void
  onRename: () => void
  onDelete?: () => void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const label = `Действия с диалогом «${item.title}»`

  function run(action: () => void) {
    popup.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
    action()
  }

  return <>
    <button ref={trigger} type="button" className="history-delete" aria-label={label} popoverTarget={id}>
      <Ellipsis size={17} aria-hidden />
    </button>
    <div ref={popup} id={id} role="group" aria-label={label} className="export-options history-row-menu" popover="auto"
      onBeforeToggle={(event) => {
        if (event.newState !== 'open' || CSS.supports('position-area', 'bottom span-left')) return
        const bounds = trigger.current?.getBoundingClientRect()
        if (!bounds) return
        const above = window.innerHeight - bounds.bottom < (onDelete ? 140 : 100)
        const menu = event.currentTarget
        menu.style.right = `${Math.max(8, window.innerWidth - bounds.right)}px`
        menu.style.top = above ? 'auto' : `${bounds.bottom}px`
        menu.style.bottom = above ? `${window.innerHeight - bounds.top}px` : 'auto'
        menu.style.transformOrigin = above ? 'bottom right' : 'top right'
      }}>
      <button type="button" className="button subtle" onClick={() => run(onPin)}>
        {item.pinned ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />}
        {item.pinned ? 'Открепить' : 'Закрепить'}
      </button>
      <button type="button" className="button subtle" onClick={() => run(onRename)}><Pencil size={16} aria-hidden />Переименовать</button>
      {onDelete && <button type="button" className="button subtle history-menu-delete" onClick={() => run(onDelete)}>
        <Trash2 size={16} aria-hidden />Удалить
      </button>}
    </div>
  </>
}
