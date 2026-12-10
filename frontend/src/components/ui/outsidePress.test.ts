import { describe, expect, it, vi } from 'vitest'
import { watchOutsidePress } from './outsidePress'

/**
 * A pointer press on a dialog button while a PeoplePicker list is open: the search blurs on mousedown, but the list
 * may only close on the click, or the button moves away from under the pointer and isn't clicked (Add Co-authors).
 */
function setup() {
  const doc = new EventTarget()
  let inside = false
  const onPressEnd = vi.fn()
  const watch = watchOutsidePress(doc, () => inside, onPressEnd)
  const fire = (type: string) => doc.dispatchEvent(new Event(type))
  return { watch, onPressEnd, fire, setInside: (value: boolean) => { inside = value } }
}

describe('watchOutsidePress', () => {
  it('reports a press that starts outside until its click, then calls onPressEnd once', () => {
    const { watch, onPressEnd, fire } = setup()
    expect(watch.pressing()).toBe(false)
    fire('pointerdown')
    // The blur that the mousedown causes sees the press, so it leaves the list open.
    expect(watch.pressing()).toBe(true)
    expect(onPressEnd).not.toHaveBeenCalled()
    fire('click')
    expect(onPressEnd).toHaveBeenCalledTimes(1)
    expect(watch.pressing()).toBe(false)
    // A later click that didn't start outside doesn't close anything.
    fire('click')
    expect(onPressEnd).toHaveBeenCalledTimes(1)
  })
  it('ignores a press inside (e.g. on the search itself)', () => {
    const { watch, onPressEnd, fire, setInside } = setup()
    setInside(true)
    fire('pointerdown')
    expect(watch.pressing()).toBe(false)
    fire('click')
    expect(onPressEnd).not.toHaveBeenCalled()
  })
  it('ends the press on pointercancel too (e.g. a touch that turned into a scroll)', () => {
    const { watch, onPressEnd, fire } = setup()
    fire('pointerdown')
    fire('pointercancel')
    expect(onPressEnd).toHaveBeenCalledTimes(1)
    expect(watch.pressing()).toBe(false)
  })
  it('treats a key press as keyboard use, so Tab still closes the list on blur', () => {
    const { watch, onPressEnd, fire } = setup()
    fire('pointerdown')
    fire('keydown')
    expect(watch.pressing()).toBe(false)
    fire('click')
    expect(onPressEnd).not.toHaveBeenCalled()
  })
  it('stops listening', () => {
    const { watch, onPressEnd, fire } = setup()
    watch.stop()
    fire('pointerdown')
    expect(watch.pressing()).toBe(false)
    fire('click')
    expect(onPressEnd).not.toHaveBeenCalled()
  })
})
