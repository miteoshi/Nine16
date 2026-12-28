import { call } from './bridge.js'
import { analyse, FPS } from './analysis.js'
import { Painter, LOOKS, GROUPS, lookById, fontsReady } from './visuals.js'
import { openScreen, openMic, Recorder } from './capture.js'
import { Timeline } from './timeline.js'
import { Overlays } from './overlays.js'

const $ = (id) => document.getElementById(id)
const body = document.body
const media = $('media')
const frame = $('frame')

const state = {
  clip: null, samples: null, features: null,
  look: lookById(LOOKS[0].id), group: 'waveform',
  framing: { mode: 'fill', x: 0.5, y: 0.5 },
  source: null, screen: null, recorder: null, opening: 0,
  busy: false, account: null, savedApp: null, afterConnect: null
}
let stagePainter = null
let thumbPainter = null

const overlays = new Overlays($('overlays'), frame)
const timeline = new Timeline({
  onTrim: (which) => seek(which === 'start' ? timeline.start : Math.max(timeline.start, timeline.end - 1.5)),
  onSeek: seek
})

// ---- Messages ----

function say(text = '', { error = false, action = null } = {}) {
  const line = $('message')
  line.className = error ? 'error' : ''
  line.textContent = text
  if (action) {
    const button = document.createElement('button')
    button.className = 'link'
    button.textContent = action.label
    button.addEventListener('click', action.run)
    line.append(button)
  }
}
const fail = (error) => {
  if (error?.cancelled) return say('Cancelled.')
  console.error(error)
  const action = error.code === 'screen-permission' ? { label: 'Open settings', run: () => call('openScreenSettings') } : null
  say(error.message, { error: true, action })
}
/** Wraps a click handler so any failure is shown instead of lost. */
const guard = (fn) => async (event) => {
  try {
    await fn(event)
  } catch (error) {
    fail(error)
  }
}

for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close())
}

// ---- Choosing what to make ----

function setMode(mode) {
  if (body.dataset.mode === mode) return
  closeScreen()
  body.dataset.mode = mode
  $('tab-screen').setAttribute('aria-selected', mode === 'screen')
  $('tab-audio').setAttribute('aria-selected', mode === 'audio')
  say()
  if (mode === 'screen') loadSources().catch(fail)
  showHint()
}
$('tab-screen').addEventListener('click', () => setMode('screen'))
$('tab-audio').addEventListener('click', () => setMode('audio'))

function showHint() {
  const { mode, phase } = body.dataset
  const canMove = mode === 'screen' && state.framing.mode === 'fill' && media.videoWidth > 0 && (state.screen || phase === 'edit')
  frame.classList.toggle('movable', Boolean(canMove))
  frame.classList.toggle('fit', mode === 'screen' && state.framing.mode === 'fit')
  $('hint').textContent = phase === 'edit' ? '' : mode === 'audio' ? '' : state.screen ? 'Drag to choose what fits in the Reel' : 'Pick a screen or window'
}

// ---- Screen setup ----

async function loadSources() {
  const list = await call('sources')
  const box = $('sources')
  box.replaceChildren(...list.map((source) => {
    const button = document.createElement('button')
    button.className = 'source'
    button.setAttribute('role', 'radio')
    button.setAttribute('aria-checked', source.id === state.source)
    button.dataset.id = source.id
    const image = document.createElement('img')
    image.src = source.thumb
    image.alt = ''
    const name = document.createElement('span')
    name.textContent = source.name
    button.title = source.name
    button.append(image, name)
    button.addEventListener('click', () => chooseSource(source.id))
    return button
  }))
  if (state.source && !list.some((source) => source.id === state.source)) closeScreen()
}

async function chooseSource(id) {
  const turn = ++state.opening
  say()
  try {
    const wantSound = $('system').checked
    let stream
    try {
      stream = await openScreen(id, wantSound)
    } catch (error) {
      if (!wantSound) throw error
      stream = await openScreen(id, false) // The picture may still work without sound.
    }
    if (turn !== state.opening) return stream.getTracks().forEach((track) => track.stop())
    dropScreen()
    state.source = id
    state.screen = stream
    const [video] = stream.getVideoTracks()
    video.addEventListener('ended', () => {
      if (state.screen === stream && !state.recorder) {
        closeScreen()
        say('That window was closed. Pick another one.')
        loadSources().catch(fail)
      }
    })
    media.muted = true
    media.srcObject = stream
    await media.play()
    if (wantSound) checkSound(stream, turn)
    call('capturing', true).catch(() => {})
    for (const button of $('sources').children) button.setAttribute('aria-checked', button.dataset.id === id)
    $('record').disabled = false
    showHint()
  } catch (error) {
    if (turn !== state.opening) return
    closeScreen()
    say('That screen or window couldn’t be opened. Refresh the list and pick again.', { error: true })
    console.error(error)
  }
}

/** Computer sound can be refused without an error, so look at the track itself. */
async function checkSound(stream, turn) {
  await new Promise((resolve) => setTimeout(resolve, 1200))
  if (turn !== state.opening || state.screen !== stream) return
  if (stream.getAudioTracks().some((track) => track.readyState === 'live')) return
  $('system').checked = false
  showEcho()
  say(window.bridge.platform === 'darwin'
    ? 'Computer sound isn’t available. It needs macOS 14.2 or later, and Nine16 turned on under Screen & System Audio Recording.'
    : 'Computer sound isn’t available on this device. The picture will still record.', { error: true })
}

function dropScreen() {
  state.screen?.getTracks().forEach((track) => track.stop())
  state.screen = null
}

function closeScreen() {
  state.opening++
  dropScreen()
  state.source = null
  if (media.srcObject) media.srcObject = null
  $('record').disabled = true
  for (const button of $('sources').children) button.setAttribute('aria-checked', false)
  call('capturing', false).catch(() => {})
  showHint()
}

function showEcho() {
  $('echo').hidden = !($('system').checked && $('mic').checked)
  $('mic-row').hidden = !$('mic').checked
}

async function loadMics() {
  const chosen = $('mic-device').value
  const list = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput' && device.deviceId !== 'communications')
  $('mic-device').replaceChildren(...list.map((device, i) => new Option(device.label || `Microphone ${i + 1}`, device.deviceId)))
  if (list.some((device) => device.deviceId === chosen)) $('mic-device').value = chosen
}

$('refresh').addEventListener('click', guard(loadSources))
$('system').addEventListener('change', () => {
  showEcho()
  if (state.source) chooseSource(state.source)
})
$('mic').addEventListener('change', guard(async () => {
  showEcho()
  if (!$('mic').checked) return
  try {
    const stream = await openMic() // Asks for access now, not in the middle of a take.
    stream.getTracks().forEach((track) => track.stop())
    await loadMics()
  } catch (error) {
    $('mic').checked = false
    showEcho()
    throw error
  }
}))
navigator.mediaDevices.addEventListener('devicechange', () => $('mic').checked && loadMics().catch(() => {}))

$('record').addEventListener('click', guard(async () => {
  if (state.recorder || !state.screen) return
  $('record').disabled = true
  say()
  let recorder
  try {
    const mic = $('mic').checked ? await openMic($('mic-device').value) : null
    recorder = state.recorder = new Recorder(state.screen, mic, media)
    try {
      await recorder.start()
    } catch (error) {
      recorder.release()
      await call('recordAbort')
      throw error
    }
    const result = recorder.result()
    recorder.finished.then(() => working('Finishing the recording'))
    const clip = await result
    state.screen = null
    await edit(clip)
  } catch (error) {
    fail(error)
  } finally {
    state.recorder = null
    idle()
    if (body.dataset.phase === 'setup') closeScreen()
    else call('capturing', false).catch(() => {})
  }
}))
window.bridge.onStopRequested(() => state.recorder?.stop())

// ---- Audio setup ----

async function loadAudio(get) {
  if ($('open-audio').disabled) return
  $('open-audio').disabled = true
  try {
    say()
    const clip = await get()
    if (!clip) return
    working('Reading the track')
    await edit(clip)
    if (clip.shortened) say('Reels can be 15 minutes at most, so only the first 15 minutes were loaded.')
  } finally {
    $('open-audio').disabled = false
    idle()
  }
}
$('open-audio').addEventListener('click', guard(() => loadAudio(() => call('openAudio'))))

// A track can be dropped anywhere in the window, from either tab.
const canDrop = (event) => body.dataset.phase === 'setup' && !state.recorder && event.dataTransfer.types.includes('Files')
document.addEventListener('dragover', (event) => {
  event.preventDefault()
  event.dataTransfer.dropEffect = canDrop(event) ? 'copy' : 'none'
  body.classList.toggle('dropping', canDrop(event))
})
document.addEventListener('dragleave', (event) => event.relatedTarget || body.classList.remove('dropping'))
document.addEventListener('drop', guard(async (event) => {
  event.preventDefault()
  body.classList.remove('dropping')
  const [file] = event.dataTransfer.files
  if (!file || !canDrop(event) || $('tab-audio').disabled) return
  setMode('audio')
  await loadAudio(() => call('dropAudio', window.bridge.pathOf(file)))
}))

$('theme').addEventListener('click', guard(() => call('toggleTheme')))

// ---- Editing ----

async function edit(clip) {
  const samples = new Float32Array(clip.samples)
  const features = clip.kind === 'audio' ? await analyse(samples) : null
  await openMedia(clip.url)
  state.clip = clip
  state.samples = samples
  state.features = features
  body.dataset.phase = 'edit'
  $('caption').value = (clip.name || '').slice(0, 40)
  for (const id of ['fade-in', 'fade-out']) $(id).value = 0
  readFades()
  timeline.load(samples, clip.duration)
  if (clip.kind === 'audio') showGroup(state.look.group)
  showHint()
  seek(0)
  say()
}

function openMedia(url) {
  return new Promise((resolve, reject) => {
    media.srcObject = null
    media.muted = false
    media.volume = 1
    const done = (settle) => () => {
      media.onloadeddata = media.onerror = null
      settle()
    }
    media.onloadeddata = done(resolve)
    media.onerror = done(() => reject(new Error('The clip couldn’t be opened. Try again.')))
    media.src = url
    media.load()
  })
}

$('again').addEventListener('click', () => {
  media.pause()
  $('discard-text').textContent = state.clip.kind === 'screen'
    ? 'This recording and its edits will be deleted. Videos you already saved stay in Downloads.'
    : 'Your edits will be cleared. The audio file itself isn’t touched.'
  $('discard-go').textContent = 'Start over'
  $('discard-dialog').showModal()
})
$('discard-go').addEventListener('click', () => {
  $('discard-dialog').close()
  media.pause()
  media.removeAttribute('src')
  media.load()
  overlays.clear()
  state.clip = state.samples = state.features = null
  state.framing = { mode: 'fill', x: 0.5, y: 0.5 }
  applyFraming()
  $('title').value = $('description').value = ''
  body.dataset.phase = 'setup'
  say()
  showHint()
  if (body.dataset.mode === 'screen') loadSources().catch(fail)
})

function seek(time) {
  media.currentTime = time
  timeline.place(time)
}

function togglePlay() {
  if (body.dataset.phase !== 'edit' || state.busy) return
  if (!media.paused) return media.pause()
  if (media.currentTime < timeline.start || media.currentTime >= timeline.end - 0.05) seek(timeline.start)
  media.play().catch(fail)
}
$('play').addEventListener('click', togglePlay)
media.addEventListener('ended', () => {
  if (body.dataset.phase !== 'edit') return
  seek(timeline.start)
  media.play().catch(() => {})
})
for (const name of ['play', 'pause']) {
  media.addEventListener(name, () => {
    $('play-icon').setAttribute('d', media.paused ? 'M4 2.5v11l9.5-5.5z' : 'M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z')
    $('play').setAttribute('aria-label', media.paused ? 'Play' : 'Pause')
  })
}
document.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || event.target.closest('input, textarea, select, button, dialog')) return
  event.preventDefault()
  togglePlay()
})

function readFades() {
  for (const [id, key] of [['fade-in', 'fadeIn'], ['fade-out', 'fadeOut']]) {
    const value = Number($(id).value)
    timeline[key] = value
    $(`${id}-out`).textContent = value ? `${value.toFixed(1)}s` : 'Off'
  }
  timeline.render()
}
$('fade-in').addEventListener('input', readFades)
$('fade-out').addEventListener('input', readFades)

function applyFraming() {
  const { mode, x, y } = state.framing
  media.style.objectPosition = mode === 'fill' ? `${x * 100}% ${y * 100}%` : '50% 50%'
  $('fill').setAttribute('aria-checked', mode === 'fill')
  $('fit').setAttribute('aria-checked', mode === 'fit')
  showHint()
}
for (const mode of ['fill', 'fit']) {
  $(mode).addEventListener('click', () => {
    state.framing.mode = mode
    applyFraming()
  })
}
frame.addEventListener('pointerdown', (event) => {
  if (!frame.classList.contains('movable') || event.button !== 0 || event.target.closest('.gif')) return
  const box = frame.getBoundingClientRect()
  const scale = Math.max(box.width / media.videoWidth, box.height / media.videoHeight)
  const spareX = media.videoWidth * scale - box.width
  const spareY = media.videoHeight * scale - box.height
  const from = { px: event.clientX, py: event.clientY, ...state.framing }
  const limit = (value) => Math.min(1, Math.max(0, value))
  frame.setPointerCapture(event.pointerId)
  const move = (e) => {
    if (spareX > 1) state.framing.x = limit(from.x - (e.clientX - from.px) / spareX)
    if (spareY > 1) state.framing.y = limit(from.y - (e.clientY - from.py) / spareY)
    applyFraming()
  }
  const done = () => frame.removeEventListener('pointermove', move)
  frame.addEventListener('pointermove', move)
  frame.addEventListener('pointerup', done, { once: true })
  frame.addEventListener('pointercancel', done, { once: true })
})
media.addEventListener('loadedmetadata', showHint)

// ---- Looks ----

$('groups').replaceChildren(...GROUPS.map((group) => {
  const button = document.createElement('button')
  button.setAttribute('role', 'tab')
  button.dataset.group = group.id
  button.textContent = group.name
  button.addEventListener('click', () => showGroup(group.id))
  return button
}))

function showGroup(id) {
  state.group = id
  for (const button of $('groups').children) button.setAttribute('aria-selected', button.dataset.group === id)
  $('looks').replaceChildren(...LOOKS.filter((look) => look.group === id).map((look) => {
    const button = document.createElement('button')
    button.className = 'look'
    button.setAttribute('role', 'radio')
    button.setAttribute('aria-label', look.name)
    button.title = look.name
    button.dataset.look = look.id
    const canvas = document.createElement('canvas')
    canvas.width = 162
    canvas.height = 288
    button.append(canvas)
    button.addEventListener('click', () => {
      state.look = look
      markLook()
    })
    return button
  }))
  markLook()
  thumbTurn = 0
}
function markLook() {
  for (const button of $('looks').children) button.setAttribute('aria-checked', button.dataset.look === state.look.id)
}

const scene = () => ({ features: state.features, samples: state.samples, start: timeline.start, end: timeline.end, caption: $('caption').value.trim() })

// ---- Preview loop ----

const backdrop = $('backdrop').getContext('2d', { alpha: false })
const visual = $('visual').getContext('2d', { alpha: false })
let thumbTurn = 0
let broken = false
let demo = null

function tick() {
  requestAnimationFrame(tick)
  if (state.recorder || state.busy || document.hidden) return
  const { mode, phase } = body.dataset
  const editing = phase === 'edit'
  const time = media.currentTime
  if (editing) {
    if (!media.paused && time >= timeline.end - 0.01) seek(timeline.start)
    timeline.place(Math.min(timeline.duration, media.currentTime))
    // Fades are heard and seen while playing; a paused frame stays visible to edit.
    let strength = 1
    if (!media.paused) {
      if (timeline.fadeIn) strength = Math.min(strength, (time - timeline.start) / timeline.fadeIn)
      if (timeline.fadeOut) strength = Math.min(strength, (timeline.end - time) / timeline.fadeOut)
      strength = Math.min(1, Math.max(0, strength))
    }
    media.volume = strength
    $('shade').style.opacity = 1 - strength
  } else {
    $('shade').style.opacity = 0
  }
  if (mode === 'screen') {
    if (state.framing.mode === 'fit' && media.videoWidth) {
      const scale = Math.max(54 / media.videoWidth, 96 / media.videoHeight)
      backdrop.drawImage(media, (54 - media.videoWidth * scale) / 2, (96 - media.videoHeight * scale) / 2, media.videoWidth * scale, media.videoHeight * scale)
    }
    return
  }
  if (broken) return
  try {
    if (!editing) {
      demo ||= silentScene()
      stagePainter.draw(lookById('s-azure'), demo, performance.now() / 1000, { text: false })
      visual.drawImage(stagePainter.canvas, 0, 0)
      return
    }
    if (!state.features || stagePainter.lost) return
    stagePainter.draw(state.look, scene(), time)
    visual.drawImage(stagePainter.canvas, 0, 0)
    // One thumbnail per frame keeps the grid moving without slowing the preview.
    const tiles = $('looks').children
    const tile = tiles[thumbTurn++ % tiles.length]
    const moment = media.paused ? timeline.start + ((performance.now() / 1000) % (timeline.end - timeline.start)) : time
    thumbPainter.draw(lookById(tile.dataset.look), scene(), moment, { text: false })
    tile.firstChild.getContext('2d', { alpha: false }).drawImage(thumbPainter.canvas, 0, 0)
  } catch (error) {
    broken = true
    fail(error)
  }
}
function silentScene() {
  const flat = new Float32Array(2)
  return { features: { frames: 2, level: flat, kick: flat, bass: flat, mid: flat, high: flat, phase: flat }, start: 0, end: 1, caption: '' }
}

// ---- Exporting ----

function working(text, share = null) {
  state.busy = true
  say(text)
  $('progress').hidden = false
  $('progress').classList.toggle('busy', share === null)
  $('bar').style.width = share === null ? '' : `${share * 100}%`
}
function idle() {
  state.busy = false
  $('progress').hidden = true
  $('cancel-row').hidden = true
  body.inert = false
  for (const id of ['exports', 'again', 'account']) $(id).hidden = false
  for (const part of document.querySelectorAll('.stage, .scroll, .strip')) part.inert = false
}

async function runExport(purpose, details) {
  if (state.busy) return null
  media.pause()
  overlays.select(null)
  working('Making the video')
  $('cancel-row').hidden = false
  $('cancel').disabled = false
  for (const id of ['exports', 'again', 'account']) $(id).hidden = true
  for (const part of document.querySelectorAll('.stage, .scroll, .strip')) part.inert = true
  const percent = (share) => working(`Making the video, ${Math.round(share * 100)}%`, share)
  try {
    const plan = await call('exportStart', {
      start: timeline.start, end: timeline.end, fadeIn: timeline.fadeIn, fadeOut: timeline.fadeOut,
      frame: state.framing, gifs: overlays.export()
    }, purpose)
    progress = plan.frames ? null : percent
    if (plan.frames) {
      const painter = new Painter(1080, 1920, { readable: true })
      const shot = { ...scene(), end: plan.start + plan.duration }
      try {
        for (let i = 0; i < plan.frames; i++) {
          painter.draw(state.look, shot, plan.start + i / FPS)
          if (painter.lost) throw new Error('The graphics driver restarted during the export. Try again.')
          await call('exportFrame', painter.ctx.getImageData(0, 0, 1080, 1920).data)
          if (i % 5 === 0) percent(i / plan.frames)
        }
      } catch (error) {
        if (!$('cancel').disabled) await call('exportCancel')
        throw error
      } finally {
        painter.gl.getExtension('WEBGL_lose_context')?.loseContext()
      }
      working('Finishing the video')
    }
    return await call('exportFinish', details)
  } catch (error) {
    // Cancelling stops the work part-way, which also surfaces as a write error.
    if ($('cancel').disabled) throw Object.assign(new Error('Cancelled'), { cancelled: true })
    throw error
  } finally {
    progress = null
    idle()
  }
}
let progress = null
window.bridge.onProgress((share) => progress?.(share))
window.bridge.onStage((stage) => {
  progress = null
  working({ upload: 'Uploading to Instagram', process: 'Instagram is processing the video', publish: 'Publishing' }[stage])
  if (stage === 'publish') $('cancel-row').hidden = true
})
$('cancel').addEventListener('click', guard(async () => {
  $('cancel').disabled = true
  await call('exportCancel')
}))

$('save').addEventListener('click', guard(async () => {
  const result = await runExport('save', {})
  if (result) say('Saved to Downloads.', { action: { label: 'Show the file', run: () => call('showFile', result.file) } })
}))

// ---- Instagram ----

function showAccount() {
  $('account').textContent = state.account ? `@${state.account.username}` : 'Connect Instagram'
}
async function loadAccount() {
  const { account, app } = await call('igAccount')
  state.account = account
  state.savedApp = app
  showAccount()
}

function askConnect(then = null) {
  state.afterConnect = then
  $('app-id').value = state.savedApp?.appId || ''
  $('app-secret').value = ''
  $('app-secret').placeholder = state.savedApp ? 'Saved' : ''
  $('connect-message').textContent = ''
  $('connect-dialog').showModal()
}
$('account').addEventListener('click', guard(async () => {
  if (!state.account) return askConnect()
  await call('igDisconnect')
  await loadAccount()
  say('Instagram disconnected.')
}))
$('open-meta').addEventListener('click', () => call('openLink', 'meta'))
$('connect-dialog').addEventListener('close', () => call('igCancel'))
$('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = $('connect-go')
  button.disabled = true
  button.textContent = 'Waiting for your browser'
  $('connect-message').textContent = ''
  try {
    await call('igConnect', { appId: $('app-id').value, appSecret: $('app-secret').value })
    await loadAccount()
    const next = state.afterConnect
    $('connect-dialog').close()
    if (next) next()
    else say(`Connected as @${state.account.username}.`)
  } catch (error) {
    if (!error.cancelled) $('connect-message').textContent = error.message
  } finally {
    button.disabled = false
    button.textContent = 'Connect in browser'
  }
})

function askPost() {
  media.pause()
  const audio = state.clip.kind === 'audio'
  if (!$('title').value && audio) $('title').value = $('caption').value.trim()
  $('post-message').textContent = ''
  noteLength()
  $('post-dialog').showModal()
}
const captionLength = () => [$('title').value.trim(), $('description').value.trim()].filter(Boolean).join('\n\n').length
function noteLength() {
  const left = 2200 - captionLength()
  const place = state.clip?.kind === 'audio' ? 'The title is the caption’s first line and names your audio.' : 'The title is the caption’s first line.'
  $('post-note').textContent = `${place} ${left >= 0 ? `${left.toLocaleString()} characters left.` : `${(-left).toLocaleString()} characters too many.`}`
  $('post-go').disabled = left < 0
}
$('title').addEventListener('input', noteLength)
$('description').addEventListener('input', noteLength)
$('post').addEventListener('click', () => {
  if (timeline.end - timeline.start < 3) return say('Instagram needs Reels to be at least 3 seconds long.', { error: true })
  if (state.account) askPost()
  else askConnect(askPost)
})
$('post-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const text = `${$('title').value} ${$('description').value}`
  if ((text.match(/#[^\s#]+/g) || []).length > 30) return ($('post-message').textContent = 'Instagram allows 30 hashtags at most.')
  if ((text.match(/@[\w.]+/g) || []).length > 20) return ($('post-message').textContent = 'Instagram allows 20 @ mentions at most.')
  $('post-dialog').close()
  try {
    const result = await runExport('post', { title: $('title').value, description: $('description').value, nameAudio: state.clip.kind === 'audio' })
    if (result) say('Posted to Instagram.', { action: { label: 'View the Reel', run: () => call('openLink', result.permalink) } })
  } catch (error) {
    fail(error)
    if (error.code === 'login') loadAccount().catch(() => {})
  }
})

// ---- GIFs ----

let gifTurn = 0
function gifKeyNeeded(needed) {
  $('gif-key-form').hidden = !needed
  for (const id of ['gif-search-form', 'gif-results', 'gif-credit']) $(id).hidden = needed
}
$('add-gif').addEventListener('click', guard(async () => {
  media.pause()
  const ready = await call('gifKey')
  $('gif-message').textContent = ''
  gifKeyNeeded(!ready)
  $('gif-dialog').showModal()
  if (ready) searchGifs()
}))
const gifFail = (error) => {
  $('gif-message').textContent = error.message
  if (error.code === 'key') gifKeyNeeded(true)
}
async function searchGifs() {
  const turn = ++gifTurn
  $('gif-message').textContent = ''
  try {
    const list = await call('gifSearch', $('gif-query').value)
    if (turn !== gifTurn) return
    if (!list.length) $('gif-message').textContent = 'No GIFs match that. Try another word.'
    $('gif-results').replaceChildren(...list.map((gif) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.setAttribute('aria-label', gif.title)
      const image = document.createElement('img')
      image.src = gif.thumb
      image.alt = ''
      button.append(image)
      button.addEventListener('click', () => addGif(() => call('gifAdd', gif.url)))
      return button
    }))
  } catch (error) {
    if (turn === gifTurn) gifFail(error)
  }
}
let adding = false
async function addGif(get) {
  if (adding) return
  adding = true
  $('gif-message').textContent = ''
  try {
    const gif = await get()
    if (gif) {
      overlays.add(gif)
      $('gif-dialog').close()
    }
  } catch (error) {
    gifFail(error)
  } finally {
    adding = false
  }
}
let typing
$('gif-query').addEventListener('input', () => {
  clearTimeout(typing)
  typing = setTimeout(searchGifs, 450)
})
$('gif-search-form').addEventListener('submit', (event) => {
  event.preventDefault()
  clearTimeout(typing)
  searchGifs()
})
$('gif-key-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  $('gif-message').textContent = ''
  try {
    await call('gifSetKey', $('gif-key').value)
    $('gif-key').value = ''
    gifKeyNeeded(false)
    searchGifs()
  } catch (error) {
    gifFail(error)
  }
})
$('gif-get-key').addEventListener('click', () => call('openLink', 'giphy'))
$('gif-file').addEventListener('click', () => addGif(() => call('gifFile')))

// ---- Start ----

await fontsReady()
try {
  stagePainter = new Painter(540, 960)
  thumbPainter = new Painter(162, 288)
} catch (error) {
  broken = true
  $('tab-audio').disabled = true
  console.error(error)
}
showHint()
requestAnimationFrame(tick)
loadSources().catch(fail)
loadAccount().catch(fail)
