import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'

export function CopyButton({ value, label, onError, iconOnly = false, className = '' }: {
  value: string; label: string; onError: () => void; iconOnly?: boolean; className?: string
}) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      onError()
    }
  }

  const labelText = copied ? 'Скопировано' : label
  return <button type="button" className={`${iconOnly ? 'icon-button' : 'button subtle'} copy-button ${className}`} data-copied={copied}
    title={iconOnly ? labelText : undefined} onClick={copy} disabled={!value}>
    <span className="copy-glyph" aria-hidden="true"><Copy size={16} /><Check size={16} /></span>
    {!iconOnly && <span className="copy-label" aria-hidden="true">
      <span>{label}</span><span>Скопировано</span>
    </span>}
    <span className="sr-only" aria-live="polite">{labelText}</span>
  </button>
}
