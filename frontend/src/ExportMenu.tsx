import { Download, Ellipsis, FilePenLine, LoaderCircle } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { exportName, saveDownload } from './transcriptExport'
import { CopyButton } from './CopyButton'

export function ExportMenu({ title, markdown, label, onError, iconOnly = false, onDraft, permalink }: {
  title: string; markdown: string; label: string; onError: () => void; iconOnly?: boolean; onDraft?: (trigger: HTMLElement | null) => void
  permalink?: { url: string; label: string; onError: () => void }
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  async function download(format: 'md' | 'pdf') {
    const file = `${exportName(title)}.${format}`
    setBusy(true)
    try {
      const blob = format === 'md' ? new Blob([markdown + '\n'], { type: 'text/markdown;charset=utf-8' })
        : await (await import('./pdfExport')).makePdf(title, markdown)
      saveDownload(blob, file)
    } catch { onError() }
    finally { setBusy(false) }
  }

  return <>
    <button ref={trigger} type="button" popoverTarget={id} className={iconOnly ? 'icon-button' : 'button subtle'}
      title={iconOnly ? label : undefined} aria-label={iconOnly ? label : undefined} disabled={(!permalink && !markdown.trim()) || busy}>
      {busy ? <LoaderCircle size={16} className="spin" aria-hidden />
        : onDraft || permalink ? <Ellipsis size={16} aria-hidden /> : <Download size={16} aria-hidden />}
      {!iconOnly && label}
    </button>
    <div id={id} className="export-options" popover="auto" aria-label={label}>
      {permalink && <CopyButton value={permalink.url} label={permalink.label} onError={permalink.onError} />}
      {onDraft && <button type="button" className="button subtle" popoverTarget={id} popoverTargetAction="hide"
        onClick={() => onDraft(trigger.current)}><FilePenLine size={16} aria-hidden />В черновик</button>}
      {markdown.trim() && <><button type="button" className="button subtle" popoverTarget={id} popoverTargetAction="hide"
        onClick={() => void download('md')}>Скачать Markdown</button>
      <button type="button" className="button subtle" popoverTarget={id} popoverTargetAction="hide"
        onClick={() => void download('pdf')}>Скачать PDF</button></>}
    </div>
  </>
}
