import { afterEach, describe, expect, it, vi } from 'vitest'
import { trapTabKey } from './focus'

type FakeButton = { offsetParent: object | null; focus: ReturnType<typeof vi.fn> }

function setup(activeIndex: number, visible: boolean[] = [true, true, true]) {
  const buttons: FakeButton[] = visible.map((isVisible) => ({
    offsetParent: isVisible ? {} : null,
    focus: vi.fn(),
  }))
  const container = {
    querySelectorAll: () => buttons,
    contains: (element: unknown) => buttons.includes(element as FakeButton),
  } as unknown as HTMLElement
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { activeElement: buttons[activeIndex] },
  })
  return { buttons, container }
}

function tabEvent(shiftKey = false, key = 'Tab') {
  return {
    key,
    shiftKey,
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent & { preventDefault: ReturnType<typeof vi.fn> }
}

describe('trapTabKey', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'document')
  })

  it('lleva el foco del último elemento al primero y salta los ocultos', () => {
    const { buttons, container } = setup(1, [true, true, false])
    const event = tabEvent()
    trapTabKey(container, event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(buttons[0]?.focus).toHaveBeenCalledOnce()
  })

  it('lleva el foco del primero al último con Shift+Tab', () => {
    const { buttons, container } = setup(0)
    const event = tabEvent(true)
    trapTabKey(container, event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(buttons[2]?.focus).toHaveBeenCalledOnce()
    expect(buttons[1]?.focus).not.toHaveBeenCalled()
  })

  it('no intercepta Tab en un elemento intermedio ni con otro teclado', () => {
    const { buttons, container } = setup(1)
    const event = tabEvent()
    trapTabKey(container, event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    const escapeEvent = tabEvent(false, 'Escape')
    trapTabKey(container, escapeEvent)
    expect(escapeEvent.preventDefault).not.toHaveBeenCalled()
    expect(buttons.every((button) => button.focus.mock.calls.length === 0)).toBe(true)
  })

  it('bloquea Tab si no hay elementos enfocables y recoge el foco si está fuera', () => {
    const empty = setup(0, [false, false])
    const blocked = tabEvent()
    trapTabKey(empty.container, blocked)
    expect(blocked.preventDefault).toHaveBeenCalledOnce()

    const { buttons, container } = setup(1)
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { activeElement: null },
    })
    const outside = tabEvent()
    trapTabKey(container, outside)
    expect(outside.preventDefault).toHaveBeenCalledOnce()
    expect(buttons[0]?.focus).toHaveBeenCalledOnce()
  })
})
