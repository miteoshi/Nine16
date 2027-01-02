// GIFs placed on the video: drag to move, corner to resize, Delete to remove.

const limit = (value, min, max) => Math.min(max, Math.max(min, value))

export class Overlays {
  constructor(layer, frame) {
    this.layer = layer
    this.frame = frame
    this.items = []
    this.aspect = 9 / 16
    document.addEventListener('pointerdown', (event) => {
      if (!event.target.closest('.gif')) this.select(null)
    })
  }

  /** Keeps each GIF's shape and height when the frame changes shape. */
  reshape(aspect) {
    for (const item of this.items) {
      const middle = item.x + item.w / 2
      item.w *= this.aspect / aspect
      this.move(item, middle - item.w / 2, item.y)
    }
    this.aspect = aspect
  }

  add({ file, url, width, height }) {
    const size = (width >= height ? 0.5 : 0.36) * (this.aspect > 1 ? 0.45 : 1)
    const ratio = this.aspect * (height / width)
    const shift = (this.items.length % 4) * 0.04
    const element = document.createElement('div')
    element.setAttribute('aria-label', 'GIF. Arrow keys move it, plus and minus resize it, Delete removes it.')
    const image = document.createElement('img')
    image.src = url
    image.alt = ''
    const remove = document.createElement('button')
    remove.className = 'remove'
    remove.setAttribute('aria-label', 'Remove GIF')
    remove.innerHTML = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 1l8 8M9 1L1 9"/></svg>'
    element.append(image, remove)
    this.layer.append(element)
    const item = this.adopt(element, { file, x: 0.5 - size / 2 + shift, y: 0.68 - (size * ratio) / 2 + shift, w: size, h: size * ratio })
    remove.addEventListener('click', () => this.remove(item))
    this.select(item)
    return item
  }

  /** Makes an element on the video movable and resizable. Only items with a file are GIFs. */
  adopt(element, item) {
    element.classList.add('gif')
    element.tabIndex = 0
    element.setAttribute('role', 'group')
    const size = document.createElement('button')
    size.className = 'size'
    size.tabIndex = -1
    size.setAttribute('aria-label', 'Resize')
    size.innerHTML = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 4v4H4"/></svg>'
    element.append(size)
    item.element = element
    this.items.push(item)
    this.put(item)

    element.addEventListener('focus', () => this.select(item))
    element.addEventListener('keydown', (event) => {
      if (event.target !== element || item.locked) return
      const moves = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.006], ArrowDown: [0, 0.006] }
      if (item.file && (event.key === 'Delete' || event.key === 'Backspace')) this.remove(item)
      else if (moves[event.key]) this.move(item, item.x + moves[event.key][0], item.y + moves[event.key][1])
      else if (event.key === '+' || event.key === '=') this.resize(item, item.w * 1.05)
      else if (event.key === '-') this.resize(item, item.w / 1.05)
      else return
      event.preventDefault()
    })
    element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || item.locked || event.target.closest('.remove')) return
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
    item.w = limit(w, 0.08, item.file ? Math.min(1.5, 1.5 / ratio) : 1)
    item.h = item.w * ratio
    this.move(item, item.x, item.y)
  }

  put(item) {
    Object.assign(item.element.style, { left: `${item.x * 100}%`, top: `${item.y * 100}%`, width: `${item.w * 100}%`, height: `${item.h * 100}%` })
  }

  select(item) {
    for (const other of this.items) other.element.classList.toggle('on', other === item && !other.locked)
  }

  remove(item) {
    item.element.remove()
    this.items = this.items.filter((other) => other !== item)
  }

  clear() {
    for (const item of this.items.filter((other) => other.file)) this.remove(item)
  }

  export() {
    return this.items.filter((item) => item.file).map(({ file, x, y, w, h }) => ({ file, x, y, w, h }))
  }
}
