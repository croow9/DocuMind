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
  return <button type="button" className={`${iconOnly ? 'icon-button' : 'button subtle'} copy-button ${className}`}
    title={iconOnly ? labelText : undefined} onClick={copy} disabled={!value}>
    {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
    <span className={iconOnly ? 'sr-only' : undefined} aria-live="polite">{labelText}</span>
  </button>
}
