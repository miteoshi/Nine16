// Every look for audio clips. Drawing depends only on the time and the audio,
// so the preview and the exported video are the same picture.

import { at, bandAt, peaks, BANDS } from './analysis.js'

export const FORMATS = { reel: [1080, 1920], youtube: [1920, 1080] }

// Where each look sits in the wide frame: which height of the tall picture is
// centred, how far to zoom out, and where the text goes.
const WIDE = {
  'r-bloom': { y: 1274, zoom: 1.12, text: 940 },
  'r-dust': { y: 1102, zoom: 1.15, text: 940 },
  'r-glow': { y: 1380 },
  'r-ridges': { text: 150 },
  'r-sea': { text: 200 }
}
const FONT = '"DM Mono", ui-monospace, monospace'

const wave = (id, name, bg, ink) => ({ id, name, group: 'waveform', bg, ink, wave: true })
const liquid = (id, name, a, b, rim, ink, spectral) => ({ id, name, group: 'shader', shader: 'liquid', colors: [a, b, rim], ink, spectral })
const reactive = (id, name, shader, colors, textY, ink = '#ffffff') => ({ id, name, group: 'reactive', shader, colors, textY, ink, bg: colors[0] })

export const GROUPS = [
  { id: 'waveform', name: 'Waveform' },
  { id: 'shader', name: 'Shaders' },
  { id: 'reactive', name: 'Reactive' }
]

export const LOOKS = [
  wave('w-graphite', 'Graphite', '#17171c', '#ffffff'),
  wave('w-paper', 'Paper', '#d2d2d2', '#0c0c0c'),
  wave('w-black', 'Black', '#0a0a0a', '#ffffff'),
  wave('w-wine', 'Wine', '#321617', '#f0c4bc'),
  wave('w-sky', 'Sky', '#607bcd', '#f4f5fb'),
  wave('w-coral', 'Coral', '#fd6d4f', '#140705'),
  wave('w-moss', 'Moss', '#565f4c', '#f1f3ec'),
  wave('w-steel', 'Steel', '#616161', '#f7f7f7'),

  liquid('s-ink', 'Ink', '#0b0c0d', '#25282a', '#4a4d50', '#ffffff', 0.24),
  liquid('s-pearl', 'Pearl', '#c9cac9', '#a9abab', '#e6e7e6', '#111111', 0.2),
  liquid('s-blush', 'Blush', '#c3a59d', '#a98e87', '#dcc0b6', '#1d1210', 0.15),
  liquid('s-slate', 'Slate', '#5a5a5a', '#434343', '#7d7d7d', '#ffffff', 0),
  liquid('s-maroon', 'Maroon', '#2b1615', '#432b2b', '#5a3a35', '#ffffff', 0.18),
  liquid('s-azure', 'Azure', '#6f86cd', '#a2abd2', '#d3d6e6', '#0d1638', 0),
  { id: 's-midnight', name: 'Midnight', group: 'shader', shader: 'veil', colors: ['#040b13', '#49535f', '#b9c4ce'], ink: '#ffffff' },
  { id: 's-dusk', name: 'Dusk', group: 'shader', shader: 'veil', colors: ['#2b1514', '#5d4745', '#bca094'], ink: '#ffffff' },

  reactive('r-bloom', 'Type bloom', 'typeBloom', ['#0b0b0b', '#f2f2f2', '#ffffff'], 430),
  reactive('r-dust', 'Dust', 'dust', ['#b9b9b9', '#1a1a1a', '#1a1a1a'], 330, '#0c0c0c'),
  reactive('r-ridges', 'Ridges', null, ['#050c18', '#3f82ff', '#3f82ff'], 640),
  reactive('r-typesilk', 'Type silk', 'typeSilk', ['#170405', '#ff4338', '#ff4338']),
  reactive('r-silk', 'Silk', 'silk', ['#0b0603', '#6e3a1b', '#e2a455']),
  reactive('r-glow', 'Type glow', 'typeGlow', ['#0f0a1a', '#8b46ff', '#c79bff']),
  reactive('r-glass', 'Glass', 'glass', ['#0a0a0a', '#8a8a8a', '#f4f4f4']),
  reactive('r-sea', 'Sea', null, ['#090e08', '#7ddc4a', '#7ddc4a'], 700)
]

export const lookById = (id) => LOOKS.find((look) => look.id === id)

const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`

const COMMON = `#version 300 es
precision highp float;
uniform vec2 R; uniform vec3 V; uniform float T, P, L, B, M, H, S, K;
uniform vec3 C0, C1, C2;
uniform sampler2D A;
out vec4 o;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= .5; } return v; }
// Position on the 1080 x 1920 picture, from the top left. V is this frame's corner and scale.
vec2 px() { return vec2(gl_FragCoord.x, R.y - gl_FragCoord.y) * V.z + V.xy; }
// The same, pushed towards the viewer on every beat.
vec2 punch(vec2 p) { vec2 c = V.xy + R * V.z * .5; return c + (p - c) * (1. - .06 * K); }
void finish(vec3 c) { o = vec4(c + (hash(gl_FragCoord.xy + fract(T) * 61.) - .5) / 160., 1.); }
// Draws one character per cell; brighter areas get denser characters.
vec2 cell() { return floor(px() / vec2(15., 24.)); }
vec2 cellUv() { return punch((cell() + .5) * vec2(15., 24.)) / 1080.; }
float glyph(float v) {
  vec2 q = fract(px() / vec2(15., 24.));
  float i = floor(clamp(v, 0., .999) * 16.);
  return texture(A, vec2((i + q.x) / 16., q.y)).r;
}
float silkField(vec2 p, float t) {
  p = mat2(.87, .5, -.5, .87) * p;
  vec2 q = vec2(noise(p * vec2(.9, 1.5) + t * .24), noise(p * vec2(1.3, .8) + vec2(4.7, 2.1) - t * .2));
  float n = noise(p * vec2(.55, 1.25) + q * 1.5 + t * .1);
  float fold = .5 + .5 * sin(n * 8.5 + q.x * 5. + p.y * 1.6);
  return fold * fold * (.55 + .6 * q.y);
}
`

const SHADERS = {
  liquid: `
void main() {
  vec2 p = punch(px()) / 1080.;
  float t = P * .34;
  vec2 q = vec2(noise(p * 1.25 + vec2(0., t * .55)), noise(p * 1.25 + vec2(5.2, 1.3 - t * .5)));
  float n = noise(p * 1.05 + q * (1.3 + .35 * B) + vec2(t * .3, 2.7));
  // Treble ripples run along the edges; beats push the pools outwards.
  float ripple = (noise(p * 7. + t * 3.) - .5) * .55 * H;
  float f = sin(n * 10. + .6 + K * .42 + ripple);
  vec3 c = mix(C0, C1, smoothstep(-.45, .45, f));
  c += (q.y - .5) * .05;
  // The edge between the two pools catches light; each channel sits slightly apart.
  vec3 d = (vec3(f) - vec3(-.24, 0., .24) * step(.01, S)) / (.36 + .3 * K);
  vec3 rim = exp(-d * d);
  float w = smoothstep(.06, .75, abs(sin(n * 5.5 + q.x * 3.)));
  float lit = dot(rim, vec3(.333));
  c = mix(c, C2, min(1., lit * (.3 + .35 * L + .55 * K)) * w);
  c += (rim - lit) * S * (.22 + .5 * L + 1.1 * K) * w;
  c += (C2 - C0) * (.06 * L + .07 * K) * smoothstep(-.2, 1., f);
  finish(c);
}`,
  veil: `
void main() {
  vec2 p = (px() - V.xy) / (R * V.z);
  float edge = .12 + .08 * B + .05 * K + (.03 + .035 * M) * sin(p.x * 3.4 + P * .8) + .03 * sin(p.x * 6. - P * .6);
  float d = p.y - edge;
  float sway = .5 + .16 * sin(P * .55);
  float open = pow(abs(p.x - sway) * (1.75 + .18 * K), mix(1.7, 1.3, L));
  float reach = mix(1.5, 1., clamp(L * .6 + K * .4, 0., 1.));
  float fall = exp(-max(d, 0.) * mix(7.5 - 1.2 * L, reach, clamp(open, 0., 1.)));
  float lit = fall * (.16 + .95 * clamp(open, 0., 1.)) * (.6 + .25 * L + .26 * K + .3 * noise(vec2(p.x * 3. + P * .4, p.y * 2. - P * .3)));
  float above = (.3 + .3 * noise(p * vec2(2., 5.) + P * .3) + .12 * K) * smoothstep(-.19, 0., d);
  float k = mix(above * .9, lit, smoothstep(-.012, .035, d));
  vec3 c = mix(C0, C1, clamp(k * 1.6, 0., 1.));
  c = mix(c, C2, clamp(k * 1.5 - .5, 0., 1.));
  finish(c);
}`,
  typeBloom: `
float field(vec2 u) {
  vec2 p = u - vec2(.5, 1.18);
  float r = length(p), a = atan(p.y, p.x) + P * .28;
  float petals = .5 + .5 * cos(a * 5.);
  float edge = .15 + .1 * B + .08 * K + (.07 + .24 * B + .12 * K) * pow(petals, 1.5);
  float body = smoothstep(edge + .05, edge - .16, r);
  float fold = .55 + .45 * cos(a * 5. + r * 9. - P * 1.6);
  float core = exp(-r * r * 60.) * (.4 + L);
  float haze = exp(-max(r - edge, 0.) * 7.) * .4 * (.15 + M + .7 * K) * noise(u * 26. + T * 1.6);
  return body * (.4 + .6 * fold) * (.52 + .4 * L + .4 * K) + core * (.4 + .8 * K) + haze;
}
void main() {
  float v = field(cellUv());
  finish(mix(C0, C1, glyph(v) * (.22 + .85 * clamp(v, 0., 1.))));
}`,
  dust: `
void main() {
  vec2 u = px() / 1080.;
  vec2 p = u - vec2(.5, 1.02);
  float a = atan(p.y, p.x);
  float radius = .17 + .12 * B + .05 * K + .035 * M * sin(a * 3. + P * 2.) + .03 * H * sin(a * 9. - P * 4.);
  float r = length(p) / radius;
  float z = sqrt(max(0., 1. - r * r));
  float light = dot(normalize(vec3(p / radius, z)), normalize(vec3(-.5 + .2 * sin(P), -.7, .6)));
  float sphere = r < 1. ? .1 + .8 * pow(clamp(1. - light, 0., 1.), 1.5) : 0.;
  float ring = exp(-abs(r - 1.95 + .8 * K) * 11.) * .5 * K;
  float halo = r > 1. ? .4 * exp(-(r - 1.) * (4.8 - 2.6 * L - .9 * K)) * (.12 + .7 * L + .5 * K) : 0.;
  float dense = sphere + ring + halo + .004;
  vec2 grain = floor(px() / 3.);
  float dot_ = step(hash(grain + floor(T * 15.) * 17.), dense);
  finish(mix(C0, C1, dot_ * .88));
}`,
  typeSilk: `
void main() {
  vec2 u = cellUv();
  float v = silkField(u * 1.05, P) * (.34 + .55 * L + .45 * K) + (.05 + .22 * H) * noise(u * 40. + T * 3.);
  finish(mix(C0, C1, glyph(v) * (.2 + .9 * clamp(v, 0., 1.))));
}`,
  silk: `
void main() {
  vec2 p = punch(px()) / 1080.;
  float a = silkField(p * .85, P);
  float b = silkField(p * .85 + .035, P);
  float sheen = clamp((a - b) * 2.4, 0., 1.);
  float k = a * (.24 + .56 * L + .24 * K);
  vec3 c = mix(C0, C1, clamp(k * 1.25, 0., 1.));
  c = mix(c, C2, clamp(pow(k, 2.4) * .75 + sheen * (.08 + .5 * M + .6 * K), 0., 1.));
  finish(c);
}`,
  typeGlow: `
void main() {
  vec2 u = cellUv();
  vec2 p = (u - vec2(.5, 1.78)) * vec2(1., .92);
  float r = length(p);
  float reach = .55 + .65 * B + .35 * K;
  float glow = pow(clamp(1. - r / reach, 0., 1.), 1.15);
  float rings = .62 + .38 * sin(r * 34. - P * 9.);
  float v = glow * rings * (.55 + .5 * L + .45 * K) + .03 * step(.93, noise(u * 60. + T * .6));
  vec3 c = mix(C1, C2, clamp(glow * 1.3 - .35, 0., 1.));
  finish(mix(C0, c, glyph(v) * (.25 + .9 * clamp(v, 0., 1.))));
}`,
  glass: `
void main() {
  vec2 p = punch(px()) / 1080.;
  float n = 17.;
  float i = floor(p.x * n), f = fract(p.x * n);
  float bend = (f - .5) * (1. + 1.1 * K + .8 * M);
  vec2 q = vec2((i + .5) / n + bend * .2, p.y + bend * .1);
  float a = silkField(q * vec2(.8, .62) + vec2(0., .4), P * .8);
  float k = a * (.2 + .6 * L + .24 * K);
  float shade = .5 + .5 * smoothstep(0., .55, f);
  float seam = smoothstep(0., .07, f) * smoothstep(1., .96, f);
  vec3 c = mix(C0, C1, clamp(k * 1.2 * shade, 0., 1.));
  c = mix(c, C2, clamp(pow(k, 3.) * .6 * smoothstep(.5, .95, f), 0., 1.));
  finish(c * (.45 + .55 * seam));
}`
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)

function glyphSheet() {
  const canvas = document.createElement('canvas')
  canvas.width = 16 * 60
  canvas.height = 96
  const c = canvas.getContext('2d')
  c.fillStyle = '#000'
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.fillStyle = '#fff'
  c.font = `84px ${FONT}`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  ;[...' .:-~=+*ozxaeO8@'].forEach((letter, i) => c.fillText(letter, i * 60 + 30, 50))
  return canvas
}

export class Painter {
  constructor(width, height, { readable = false } = {}) {
    this.wide = width > height
    ;[this.W, this.H] = this.wide ? FORMATS.youtube : FORMATS.reel
    this.canvas = document.createElement('canvas')
    this.canvas.width = width
    this.canvas.height = height
    this.ctx = this.canvas.getContext('2d', { alpha: false, willReadFrequently: readable })
    this.surface = document.createElement('canvas')
    this.surface.width = width
    this.surface.height = height
    this.surface.addEventListener('webglcontextlost', (event) => event.preventDefault())
    this.surface.addEventListener('webglcontextrestored', () => (this.programs = null))
    this.gl = this.surface.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' })
    if (!this.gl) throw new Error('This computer’s graphics driver doesn’t support WebGL 2, which the visuals need.')
    this.programs = null
  }

  /** Hands the graphics memory back now rather than at some later clean-up. */
  free() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  get lost() {
    return this.gl.isContextLost()
  }

  setUp() {
    const gl = this.gl
    this.programs = new Map()
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, glyphSheet())
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  program(name) {
    if (!this.programs) this.setUp()
    if (this.programs.has(name)) return this.programs.get(name)
    const gl = this.gl
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, COMMON + SHADERS[name]]]) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Visual "${name}" failed: ${gl.getShaderInfoLog(shader)}`)
      gl.attachShader(program, shader)
    }
    gl.bindAttribLocation(program, 0, 'p')
    gl.linkProgram(program)
    const uniforms = {}
    for (const key of ['R', 'V', 'T', 'P', 'L', 'B', 'M', 'H', 'S', 'K', 'C0', 'C1', 'C2']) uniforms[key] = gl.getUniformLocation(program, key)
    this.programs.set(name, { program, uniforms })
    return this.programs.get(name)
  }

  /**
   * scene: { features, samples, start, end, caption }; time is seconds into the audio.
   * With text off, only the background is drawn, for thumbnails.
   */
  draw(look, scene, time, { text = true } = {}) {
    const { ctx, canvas } = this
    const now = at(scene.features, time)
    const local = Math.max(0, time - scene.start)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    if (look.shader) {
      const gl = this.gl
      const { program, uniforms: u } = this.program(look.shader)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.useProgram(program)
      gl.uniform2f(u.R, canvas.width, canvas.height)
      const { y = 960, zoom = 1 } = (this.wide && WIDE[look.id]) || {}
      gl.uniform3f(u.V, 540 - this.W * zoom / 2, y - this.H * zoom / 2, this.W * zoom / canvas.width)
      gl.uniform1f(u.T, local)
      gl.uniform1f(u.P, now.phase - at(scene.features, scene.start).phase + 3)
      gl.uniform1f(u.L, now.level)
      gl.uniform1f(u.B, now.bass)
      gl.uniform1f(u.M, now.mid)
      gl.uniform1f(u.H, now.high)
      gl.uniform1f(u.K, now.kick)
      gl.uniform1f(u.S, look.spectral || 0)
      look.colors.forEach((color, i) => gl.uniform3fv(u['C' + i], rgb(color)))
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      ctx.drawImage(this.surface, 0, 0)
    } else {
      ctx.fillStyle = look.bg
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.scale(canvas.width / this.W, canvas.width / this.W)
    if (look.id === 'r-ridges') this.ridges(look, scene, time, now)
    if (look.id === 'r-sea') this.sea(look, now, now.phase)
    if (look.wave) this.waveform(look, scene, time)
    if (text) this.words(look, scene, local)
  }

  words(look, scene, local) {
    const { ctx, W } = this
    const y = this.wide ? (look.wave ? 352 : WIDE[look.id]?.text || 522) : look.wave ? 706 : look.textY || 936
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = look.ink
    ctx.font = `34px ${FONT}`
    if (!look.wave) {
      // A soft glow keeps the text readable when bright shapes pass behind it.
      const [r, g, b] = rgb(look.ink)
      ctx.shadowColor = r + g + b > 1.5 ? 'rgba(0,0,0,.6)' : 'rgba(255,255,255,.55)'
      ctx.shadowBlur = 22 * (this.canvas.width / W)
    }
    if (scene.caption) {
      ctx.globalAlpha = 0.68
      ctx.fillText(scene.caption, W / 2, y, 900)
    }
    ctx.globalAlpha = 1
    const total = scene.end - scene.start
    ctx.fillText(`${clock(Math.min(local, total))} / ${clock(total)}`, W / 2, y + 48)
    ctx.shadowBlur = 0
    ctx.shadowColor = 'transparent'
  }

  waveform(look, scene, time) {
    const { ctx, W } = this
    const count = this.wide ? 260 : 134
    const left = this.wide ? 180 : 138
    const width = W - left * 2
    const key = `${scene.start}:${scene.end}`
    if (this.barsKey !== key || this.barsFrom !== scene.samples) {
      this.bars = peaks(scene.samples, scene.start, scene.end, count)
      this.barsKey = key
      this.barsFrom = scene.samples
    }
    const done = Math.min(1, Math.max(0, (time - scene.start) / (scene.end - scene.start)))
    const step = width / count
    const middle = this.wide ? 614 : 968
    ctx.fillStyle = look.ink
    this.bars.forEach((peak, i) => {
      const height = Math.max(5, peak * 216)
      ctx.globalAlpha = 0.18 + 0.74 * Math.min(1, Math.max(0, done * count - i))
      ctx.fillRect(left + i * step, middle - height / 2, 3, height)
    })
    const x = left + done * width
    ctx.globalAlpha = 1
    ctx.beginPath()
    ctx.moveTo(x - 11, middle - 152)
    ctx.lineTo(x + 11, middle - 152)
    ctx.lineTo(x, middle - 134)
    ctx.fill()
  }

  /** Recent spectra stacked into the distance. */
  ridges(look, scene, time, now) {
    const { ctx, W } = this
    const [reach, front, back, lift] = this.wide ? [1560, 960, 420, 0.62] : [940, 1560, 560, 1]
    const rows = 30
    const points = 72
    ctx.lineJoin = 'round'
    for (let row = rows - 1; row >= 0; row--) {
      const depth = row / (rows - 1)
      const spread = reach * (1 - depth * 0.3)
      const base = front - depth * back + now.kick * 26
      const tall = lift * (600 + 420 * at(scene.features, time - row * 0.055).kick) * (1 - depth * 0.35)
      const left = (W - spread) / 2 + depth * 46
      ctx.beginPath()
      for (let i = 0; i <= points; i++) {
        const u = i / points
        const taper = Math.sin(Math.PI * u) ** 0.7
        const value = bandAt(scene.features, time - row * 0.055, u * (BANDS - 1))
        const y = base - value ** 1.5 * tall * taper
        i ? ctx.lineTo(left + u * spread, y) : ctx.moveTo(left, y)
      }
      ctx.globalAlpha = 1
      ctx.strokeStyle = look.colors[1]
      ctx.globalAlpha = (1 - depth) ** 1.5 * 0.9 + 0.07
      ctx.lineWidth = 3.6 - depth * 1.6 + now.kick * 2 * (1 - depth)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  /** Dotted swell seen from low over the water. */
  sea(look, now, local) {
    const { ctx, W } = this
    ctx.fillStyle = look.colors[1]
    const [top, deep] = this.wide ? [420, 620] : [930, 900]
    const rows = 64
    for (let row = 0; row < rows; row++) {
      const near = ((row + 1) / rows) ** 1.7
      const base = top + near * deep
      const gap = 9 + near * 11
      const size = 2.4 + near * 3
      const lift = (50 + 190 * near) * (0.34 + now.bass * 0.75 + now.kick * 0.45)
      const count = Math.ceil(W / gap / 2) + 2
      for (let i = -count; i <= count; i++) {
        const wx = (i * gap) / (0.35 + near)
        const z = row * 0.13
        const swell = Math.sin(wx * 0.0062 + z * 1.7 + local * 1.6) * 0.55 + Math.sin(wx * 0.0117 - z * 2.3 - local * 0.8) * 0.3 + Math.sin(wx * 0.021 + z * 3.1 + local * 1.7) * 0.18 * (0.4 + now.high)
        const y = base - swell * lift
        const crest = Math.max(0, swell)
        ctx.globalAlpha = Math.min(1, (0.2 + crest * (0.5 + now.level * 0.9 + now.kick * 0.6)) * (0.45 + near * 0.8))
        ctx.fillRect(W / 2 + i * gap, y, size, size)
      }
    }
    ctx.globalAlpha = 1
  }
}

export function clock(seconds) {
  const whole = Math.floor(seconds + 1e-6)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export const fontsReady = () => Promise.all([document.fonts.load(`34px ${FONT}`), document.fonts.load('500 16px "Instrument Sans"')])
