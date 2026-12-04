import { ChevronLeft, PanelRightClose } from 'lucide-react'
import type { ReactNode } from 'react'

export function WorkspaceTool({ title, children, drawer, onBack, onClose }: {
  title: string; children: ReactNode; drawer: boolean; onBack: () => void; onClose: () => void
}) {
  return <section className="workspace-tool" aria-label={title}>
    <div className="workspace-tool-head">
      <button type="button" className="icon-button" aria-label="Вернуться к материалам" onClick={onBack}><ChevronLeft size={20} /></button>
      {drawer ? <span className="tool-title">{title}</span> : <h2 className="tool-title">{title}</h2>}
      {!drawer && <button type="button" className="icon-button" aria-label="Скрыть панель" onClick={onClose}><PanelRightClose size={18} /></button>}
    </div>
    {children}
  </section>
}

