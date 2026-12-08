export function afterTransitions(element: Element, finish: () => void) {
  const transitions = element.getAnimations().filter((animation) => 'transitionProperty' in animation)
  let active = true
  if (transitions.length) {
    void Promise.allSettled(transitions.map((animation) => animation.finished)).then(() => {
      if (active) finish()
    })
  } else finish()
  return () => { active = false }
}
