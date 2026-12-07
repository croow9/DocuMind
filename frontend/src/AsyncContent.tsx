import { CircleAlert, RotateCcw } from 'lucide-react'
import { Component } from 'react'
import type { ReactNode } from 'react'

export class AsyncContent extends Component<{ children: ReactNode; label: string; text?: string }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() { return { failed: true } }

  render() {
    if (!this.state.failed) return this.props.children
    return <article className="async-content-error">
      <p role="alert"><CircleAlert size={18} aria-hidden />{this.props.label}</p>
      {this.props.text && <div className="async-content-text">{this.props.text}</div>}
      <button type="button" className="button secondary" onClick={() => location.reload()}>
        <RotateCcw size={16} aria-hidden />Повторить
      </button>
    </article>
  }
}
