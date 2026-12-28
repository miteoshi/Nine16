// Turns audio samples into per-frame numbers the visuals can draw from.

export const RATE = 24000
export const FPS = 30
export const BANDS = 48
const SIZE = 2048

function fft(re, im) {
  const size = re.length
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= size; len <<= 1) {
    const angle = (-2 * Math.PI) / len
    const stepRe = Math.cos(angle)
    const stepIm = Math.sin(angle)
    for (let i = 0; i < size; i += len) {
      let wr = 1
      let wi = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * wr - im[b] * wi
        const ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const next = wr * stepRe - wi * stepIm
        wi = wr * stepIm + wi * stepRe
        wr = next
      }
    }
  }
}

/** Scales a track so its loud moments sit near 1, and smooths how it falls. */
function shape(track, release) {
  const sorted = Float32Array.from(track).sort()
  const top = sorted[Math.floor(sorted.length * 0.97)] || 0
  const floor = sorted[Math.floor(sorted.length * 0.08)] || 0
  const range = Math.max(top - floor, 1e-4)
  let held = 0
  return track.map((value) => {
    const scaled = Math.min(1.15, Math.max(0, (value - floor) / range))
    held = scaled > held ? held + (scaled - held) * 0.7 : held + (scaled - held) * release
    return held
  })
}

/** Beats: a jump in the low end or the overall level, then a quick fall. */
function hits(bass, level) {
  const rise = new Float32Array(bass.length)
  const top = (track) => track.reduce((most, value) => Math.max(most, value), 1e-6)
  const loudBass = top(bass)
  const loud = top(level)
  for (let f = 2; f < bass.length; f++) {
    const low = (bass[f] - Math.min(bass[f - 1], bass[f - 2])) / loudBass
    const all = (level[f] - Math.min(level[f - 1], level[f - 2])) / loud
    rise[f] = Math.max(0, low * 0.8 + all * 0.6)
  }
  const sorted = Float32Array.from(rise).sort()
  const strong = Math.max(sorted[Math.floor(sorted.length * 0.95)] || 0, 0.06)
  let held = 0
  return rise.map((value) => {
    const hit = Math.min(1, Math.max(0, value / strong - 0.25) / 0.75)
    held = hit > held ? held + (hit - held) * 0.6 : held * 0.84
    return held
  })
}

export async function analyse(samples) {
  const frames = Math.max(1, Math.ceil((samples.length / RATE) * FPS))
  const window = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE))
  const edges = Array.from({ length: BANDS + 1 }, (_, i) => (40 * (11000 / 40) ** (i / BANDS) * SIZE) / RATE)
  const spectrum = new Float32Array(frames * BANDS)
  const raw = { level: new Float32Array(frames), bass: new Float32Array(frames), mid: new Float32Array(frames), high: new Float32Array(frames) }
  const re = new Float32Array(SIZE)
  const im = new Float32Array(SIZE)
  let loudest = 1e-6

  for (let f = 0; f < frames; f++) {
    const centre = Math.round((f / FPS) * RATE)
    let energy = 0
    for (let i = 0; i < SIZE; i++) {
      const sample = samples[centre - SIZE / 2 + i] || 0
      re[i] = sample * window[i]
      im[i] = 0
      energy += re[i] * re[i]
    }
    raw.level[f] = Math.sqrt(energy / SIZE)
    if (energy > 0) {
      fft(re, im)
      for (let b = 0; b < BANDS; b++) {
        const from = Math.floor(edges[b])
        const to = Math.max(from + 1, Math.ceil(edges[b + 1]))
        let peak = 0
        for (let k = from; k < to; k++) peak = Math.max(peak, Math.hypot(re[k], im[k]))
        const value = Math.log1p(peak * (0.6 + (b / BANDS) * 2.2))
        spectrum[f * BANDS + b] = value
        loudest = Math.max(loudest, value)
        if (b < 12) raw.bass[f] += value / 12
        else if (b < 32) raw.mid[f] += value / 20
        else raw.high[f] += value / 16
      }
    }
    if (f % 400 === 399) await new Promise((resolve) => setTimeout(resolve))
  }

  for (let b = 0; b < BANDS; b++) {
    let held = 0
    for (let f = 0; f < frames; f++) {
      const value = spectrum[f * BANDS + b] / loudest
      held = value > held ? held + (value - held) * 0.65 : held + (value - held) * 0.18
      spectrum[f * BANDS + b] = held
    }
  }
  const level = shape(raw.level, 0.16)
  const kick = hits(raw.bass, raw.level)
  const phase = new Float32Array(frames)
  for (let f = 1; f < frames; f++) phase[f] = phase[f - 1] + (0.25 + level[f] * 1.5 + kick[f] * 2.6) / FPS
  return { frames, level, kick, bass: shape(raw.bass, 0.14), mid: shape(raw.mid, 0.14), high: shape(raw.high, 0.2), spectrum, phase }
}

/** Values at any moment, blended between analysis frames. */
export function at(features, seconds) {
  const position = Math.min(features.frames - 1, Math.max(0, seconds * FPS))
  const i = Math.floor(position)
  const j = Math.min(features.frames - 1, i + 1)
  const mix = position - i
  const read = (track) => track[i] + (track[j] - track[i]) * mix
  return { level: read(features.level), kick: read(features.kick), bass: read(features.bass), mid: read(features.mid), high: read(features.high), phase: read(features.phase) }
}

export function bandAt(features, seconds, band) {
  if (seconds < 0) return 0
  const f = Math.min(features.frames - 1, Math.round(seconds * FPS))
  const b = Math.min(BANDS - 1, Math.max(0, band))
  const low = Math.floor(b)
  const high = Math.min(BANDS - 1, low + 1)
  const a = features.spectrum[f * BANDS + low]
  return a + (features.spectrum[f * BANDS + high] - a) * (b - low)
}

/** Peak heights for a waveform with the given number of bars. */
export function peaks(samples, start, end, count) {
  const from = Math.max(0, Math.floor(start * RATE))
  const to = Math.min(samples.length, Math.ceil(end * RATE))
  const result = new Float32Array(count)
  let loudest = 1e-4
  for (let bar = 0; bar < count; bar++) {
    const a = from + Math.floor(((to - from) * bar) / count)
    const b = Math.max(a + 1, from + Math.floor(((to - from) * (bar + 1)) / count))
    const step = Math.max(1, Math.floor((b - a) / 400))
    let sum = 0
    let peak = 0
    let seen = 0
    for (let i = a; i < b && i < to; i += step) {
      const value = Math.abs(samples[i])
      peak = Math.max(peak, value)
      sum += value * value
      seen++
    }
    result[bar] = peak * 0.5 + Math.sqrt(sum / Math.max(1, seen)) * 0.9
    loudest = Math.max(loudest, result[bar])
  }
  return result.map((value) => value / loudest)
}
