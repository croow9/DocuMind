import { useLayoutEffect, useRef } from 'react'

export type CitationOrigin = { x: number; y: number }

// The badge only crosses the gutter when both ends of the citation are in view.
export function CitationFlight({ origin, number }: { origin?: CitationOrigin; number?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const badge = ref.current
    const workspace = badge?.closest<HTMLElement>('.workspace')
    const panel = workspace?.querySelector('.right-panel.is-open')
    const card = panel?.querySelector('.source-current')
    const target = card?.querySelector('.source-index')
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (!origin || !badge || !panel || !card || !target || preference.matches || !CSS.supports('offset-path', 'path("M0 0 L1 1")')) return
    // Both endpoints must be stationary for the badge to meet the source.
    if (workspace?.getAnimations().some((animation) =>
      'transitionProperty' in animation && animation.transitionProperty === 'grid-template-columns')) return

    const bounds = panel.getBoundingClientRect()
    const source = card.getBoundingClientRect()
    const end = target.getBoundingClientRect()
    const x = end.left + end.width / 2
    const y = end.top + end.height / 2
    if (source.top < bounds.top || source.bottom > bounds.bottom || x <= origin.x || Math.abs(y - origin.y) > 320) return

    const bend = Math.min(42, (x - origin.x) / 5)
    badge.style.offsetPath = `path("M ${origin.x} ${origin.y} Q ${(x + origin.x) / 2} ${Math.min(y, origin.y) - bend} ${x} ${y}")`
    const flight = badge.animate([
      { offsetDistance: '0%', opacity: 0 },
      { offsetDistance: '14%', opacity: 1, offset: 0.18 },
      { offsetDistance: '87%', opacity: 1, offset: 0.8 },
      { offsetDistance: '100%', opacity: 0 },
    ], { duration: 280, easing: getComputedStyle(badge).getPropertyValue('--ease-out').trim() })
    const listeners = new AbortController()
    const cancel = () => flight.cancel()
    window.addEventListener('scroll', cancel, { signal: listeners.signal, capture: true })
    window.addEventListener('resize', cancel, { signal: listeners.signal })
    workspace?.addEventListener('transitionrun', (event) => {
      if (event.target === workspace && event.propertyName === 'grid-template-columns') cancel()
    }, { signal: listeners.signal })
    preference.addEventListener('change', cancel, { signal: listeners.signal })
    flight.onfinish = flight.oncancel = () => listeners.abort()
    return () => {
      cancel()
      listeners.abort()
    }
  }, [origin])
  if (!origin) return null
  return <span ref={ref} className="citation-flight" aria-hidden="true">{number}</span>
}
