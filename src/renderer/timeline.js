// The trim strip: waveform, two handles, playhead and the fade shapes.

import { peaks } from './analysis.js'

const MIN = 0.5
const $ = (id) => document.getElementById(id)

export const formatTime = (seconds) => {
  const tenths = Math.round(seconds * 10)
  return `${Math.floor(tenths / 600)}:${String(Math.floor((tenths % 600) / 10)).padStart(2, '0')}.${tenths % 10}`
}

export function parseTime(text) {
  const match = text.trim().match(/^(?:(\d+):)?(\d+(?:[.,]\d+)?)$/)
  return match ? Number(match[1] || 0) * 60 + Number(match[2].replace(',', '.')) : null
}

export class Timeline {
  constructor({ onTrim, onSeek }) {
    this.onTrim = onTrim
    this.onSeek = onSeek
    this.duration = 0
    this.start = 0
    this.end = 0
    this.fadeIn = 0
    this.fadeOut = 0
    this.box = $('timeline')
    this.canvas = $('wave')
    for (const which of ['start', 'end']) {
      const handle = $(which)
      this.drag(handle, (time) => this.trim(which, time))
      handle.addEventListener('keydown', (event) => {
        const step = { ArrowLeft: -0.1, ArrowDown: -0.1, ArrowRight: 0.1, ArrowUp: 0.1, PageDown: -1, PageUp: 1 }[event.key]
        if (!step) return
        event.preventDefault()
        this.trim(which, this[which] + step)
      })
      const field = $(`${which}-time`)
      field.addEventListener('change', () => {
        const time = parseTime(field.value)
        if (time !== null) this.trim(which, time)
        this.render()
      })
      field.addEventListener('keydown', (event) => event.key === 'Enter' && field.blur())
    }
    this.drag(this.canvas, (time) => this.onSeek(Math.min(this.end, Math.max(this.start, time))))
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.render())
    new ResizeObserver(() => this.render()).observe(this.box)
  }

  drag(element, move) {
    element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return
      const handle = element !== this.canvas
      // Keeps the grab point under the pointer rather than jumping to it.
      const offset = handle ? event.clientX - (this.box.getBoundingClientRect().left + (this[element.id] / this.duration) * this.box.clientWidth) : 0
      const update = (e) => {
        const box = this.box.getBoundingClientRect()
        move(((e.clientX - offset - box.left) / box.width) * this.duration)
      }
      element.setPointerCapture(event.pointerId)
      if (!handle) update(event)
      element.addEventListener('pointermove', update)
      const done = () => element.removeEventListener('pointermove', update)
      element.addEventListener('pointerup', done, { once: true })
      element.addEventListener('pointercancel', done, { once: true })
    })
  }

  load(samples, duration) {
    this.samples = samples
    this.duration = duration
    this.start = 0
    this.end = duration
    this.cache = null
    this.render()
  }

  trim(which, time) {
    if (which === 'start') this.start = Math.min(this.end - MIN, Math.max(0, time))
    else this.end = Math.max(this.start + MIN, Math.min(this.duration, time))
    this.render()
    this.onTrim(which)
  }

  place(time) {
    if (this.duration) $('playhead').style.left = `${(time / this.duration) * 100}%`
  }

  render() {
    if (!this.duration || !this.box.clientWidth) return
    const share = (time) => time / this.duration
    for (const which of ['start', 'end']) {
      const handle = $(which)
      handle.style.left = `${share(this[which]) * 100}%`
      handle.setAttribute('aria-valuemin', 0)
      handle.setAttribute('aria-valuemax', this.duration.toFixed(1))
      handle.setAttribute('aria-valuenow', this[which].toFixed(1))
      handle.setAttribute('aria-valuetext', formatTime(this[which]))
      const field = $(`${which}-time`)
      if (document.activeElement !== field) field.value = formatTime(this[which])
    }
    const ratio = window.devicePixelRatio || 1
    const width = this.box.clientWidth
    const height = this.box.clientHeight
    this.canvas.width = Math.round(width * ratio)
    this.canvas.height = Math.round(height * ratio)
    const c = this.canvas.getContext('2d')
    c.scale(ratio, ratio)
    const theme = getComputedStyle(document.documentElement)
    const [ink, faded] = ['--ink', '--faded'].map((name) => theme.getPropertyValue(name))
    const count = Math.floor(width / 3)
    if (this.cache?.length !== count) this.cache = peaks(this.samples, 0, this.duration, count)
    const from = share(this.start) * width
    const to = share(this.end) * width
    this.cache.forEach((peak, i) => {
      const x = i * 3 + 0.5
      const inside = x >= from && x <= to
      const time = (x / width) * this.duration
      const fade = Math.min(1, this.fadeIn ? (time - this.start) / this.fadeIn : 1, this.fadeOut ? (this.end - time) / this.fadeOut : 1)
      const size = Math.max(2, peak * (height - 12) * (inside ? Math.max(0, fade) : 1))
      c.fillStyle = inside ? ink : faded
      c.fillRect(x, (height - size) / 2, 2, size)
    })
  }
}
