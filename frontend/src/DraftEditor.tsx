import { FileText } from 'lucide-react'
import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ExportMenu } from './ExportMenu'

export default function DraftEditor({ value, onChange, onError, saved }: {
  value: string; onChange: (value: string) => void; onError: () => void; saved: boolean
}) {
  const [preview, setPreview] = useState(false)
  return <>
    <div className="workspace-tool-toolbar">
      <div className="segmented" aria-label="Вид черновика">
        <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Markdown</button>
        <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>Просмотр</button>
      </div>
      <ExportMenu title="Черновик DocuMind" markdown={value} label="Скачать черновик" iconOnly onError={onError} />
    </div>
    {preview
      ? <div className="workspace-draft-preview markdown">
        {value.trim()
          ? <Markdown remarkPlugins={[remarkGfm]} components={{
            img: ({alt}) => <span>{alt}</span>,
            a: ({href, children}) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
            table: ({children}) => <div className="table-scroll"><table>{children}</table></div>,
          }}>{value}</Markdown>
          : <p className="muted"><FileText size={17} /> Черновик пуст.</p>}
      </div>
      : <textarea className="workspace-draft-input" value={value} onChange={(event) => onChange(event.target.value)}
        aria-label="Текст черновика" spellCheck={false} />}
    <p className="workspace-tool-foot" role="status">{saved ? 'Правки сохраняются при обновлении этой вкладки.'
      : 'Браузер не сохранил правки. Скачайте черновик перед обновлением.'}</p>
  </>
}
