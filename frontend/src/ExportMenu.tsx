import { Download, LoaderCircle } from 'lucide-react'
import { useId, useState } from 'react'
import { exportName, saveDownload } from './transcriptExport'

export function ExportMenu({ title, markdown, label, onError, iconOnly = false }: {
  title: string; markdown: string; label: string; onError: () => void; iconOnly?: boolean
}) {
  const id = useId()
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
    <button type="button" popoverTarget={id} className={iconOnly ? 'icon-button' : 'button subtle'}
      title={iconOnly ? label : undefined} aria-label={iconOnly ? label : undefined} disabled={!markdown.trim() || busy}>
      {busy ? <LoaderCircle size={16} className="spin" aria-hidden /> : <Download size={16} aria-hidden />}
      {!iconOnly && label}
    </button>
    <div id={id} className="export-options" popover="auto" aria-label={label}>
      <button type="button" className="button subtle" popoverTarget={id} popoverTargetAction="hide"
        onClick={() => void download('md')}>Скачать Markdown</button>
      <button type="button" className="button subtle" popoverTarget={id} popoverTargetAction="hide"
        onClick={() => void download('pdf')}>Скачать PDF</button>
    </div>
  </>
}
