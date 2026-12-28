// GIFs placed on the video: drag to move, corner to resize, Delete to remove.

const limit = (value, min, max) => Math.min(max, Math.max(min, value))

export class Overlays {
  constructor(layer, frame) {
    this.layer = layer
    this.frame = frame
    this.items = []
    document.addEventListener('pointerdown', (event) => {
      if (!event.target.closest('.gif')) this.select(null)
    })
  }

  get active() {
    return this.items.length > 0
  }

  add({ file, url, width, height }) {
    const w = width >= height ? 0.5 : 0.36
    const h = (w * 9 / 16) * (height / width)
    const shift = (this.items.length % 4) * 0.04
    const element = document.createElement('div')
    element.className = 'gif'
    element.tabIndex = 0
    element.setAttribute('role', 'group')
    element.setAttribute('aria-label', 'GIF. Arrow keys move it, plus and minus resize it, Delete removes it.')
    const image = document.createElement('img')
    image.src = url
    image.alt = ''
    const remove = document.createElement('button')
    remove.className = 'remove'
    remove.setAttribute('aria-label', 'Remove GIF')
    remove.innerHTML = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 1l8 8M9 1L1 9"/></svg>'
    const size = document.createElement('button')
    size.className = 'size'
    size.tabIndex = -1
    size.setAttribute('aria-label', 'Resize GIF')
    size.innerHTML = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 4v4H4"/></svg>'
    element.append(image, remove, size)
    const item = { file, element, x: 0.5 - w / 2 + shift, y: 0.68 - h / 2 + shift, w, h }
    this.items.push(item)
    this.layer.append(element)
    this.put(item)
    this.select(item)

    remove.addEventListener('click', () => this.remove(item))
    element.addEventListener('focus', () => this.select(item))
    element.addEventListener('keydown', (event) => {
      if (event.target !== element) return
      const moves = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.006], ArrowDown: [0, 0.006] }
      if (event.key === 'Delete' || event.key === 'Backspace') this.remove(item)
      else if (moves[event.key]) this.move(item, item.x + moves[event.key][0], item.y + moves[event.key][1])
      else if (event.key === '+' || event.key === '=') this.resize(item, item.w * 1.05)
      else if (event.key === '-') this.resize(item, item.w / 1.05)
      else return
      event.preventDefault()
    })
    element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('.remove')) return
      event.stopPropagation()
      this.select(item)
      const box = this.frame.getBoundingClientRect()
      const from = { x: event.clientX, y: event.clientY, item: { ...item } }
      const sizing = event.target.closest('.size')
      element.setPointerCapture(event.pointerId)
      const update = (e) => {
        const dx = (e.clientX - from.x) / box.width
        const dy = (e.clientY - from.y) / box.height
        if (sizing) this.resize(item, from.item.w + Math.max(dx, dy * (from.item.w / from.item.h)))
        else this.move(item, from.item.x + dx, from.item.y + dy)
      }
      const done = () => element.removeEventListener('pointermove', update)
      element.addEventListener('pointermove', update)
      element.addEventListener('pointerup', done, { once: true })
      element.addEventListener('pointercancel', done, { once: true })
    })
    return item
  }

  // Part of the GIF always stays in view, so it can be grabbed again.
  move(item, x, y) {
    item.x = limit(x, 0.08 - item.w, 0.92)
    item.y = limit(y, 0.05 - item.h, 0.95)
    this.put(item)
  }

  resize(item, w) {
    const ratio = item.h / item.w
    item.w = limit(w, 0.08, Math.min(1.5, 1.5 / ratio))
    item.h = item.w * ratio
    this.move(item, item.x, item.y)
  }

  put(item) {
    Object.assign(item.element.style, { left: `${item.x * 100}%`, top: `${item.y * 100}%`, width: `${item.w * 100}%`, height: `${item.h * 100}%` })
  }

  select(item) {
    for (const other of this.items) other.element.classList.toggle('on', other === item)
  }

  remove(item) {
    item.element.remove()
    this.items = this.items.filter((other) => other !== item)
  }

  clear() {
    for (const item of [...this.items]) this.remove(item)
  }

  export() {
    return this.items.map(({ file, x, y, w, h }) => ({ file, x, y, w, h }))
  }
}
