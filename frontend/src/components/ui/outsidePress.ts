/**
 * Follows pointer presses that start outside an element (e.g. a combobox whose list sits in the page flow), so the
 * element can wait for the press to end before changing its layout. Closing such a list on mousedown would move what
 * is below it (e.g. a dialog's Add button) away from under the pointer before mouseup, and the browser would then not
 * click it.
 *
 * - `pressing()` is true from a pointerdown outside until that press ends in a click (or is cancelled), or a key is
 *   pressed (keyboard use, e.g. Tab, isn't a press).
 * - `onPressEnd` is called when a press that started outside ends: on its click (after the clicked element has handled
 *   it) or on pointercancel.
 * - `stop()` stops listening.
 */
export function watchOutsidePress(
  doc: EventTarget,
  isInside: (target: EventTarget | null) => boolean,
  onPressEnd: () => void,
): { pressing: () => boolean; stop: () => void } {
  let outside = false
  const onPointerDown = (event: Event) => { outside = !isInside(event.target) }
  const onEnd = () => {
    if (!outside) return
    outside = false
    onPressEnd()
  }
  const onKeyDown = () => { outside = false }
  doc.addEventListener('pointerdown', onPointerDown, { capture: true })
  doc.addEventListener('keydown', onKeyDown, { capture: true })
  // Bubble phase: the clicked element (e.g. the submit button) has handled the click first.
  doc.addEventListener('click', onEnd)
  doc.addEventListener('pointercancel', onEnd)
  return {
    pressing: () => outside,
    stop: () => {
      doc.removeEventListener('pointerdown', onPointerDown, { capture: true })
      doc.removeEventListener('keydown', onKeyDown, { capture: true })
      doc.removeEventListener('click', onEnd)
      doc.removeEventListener('pointercancel', onEnd)
    },
  }
}
