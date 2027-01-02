import { call } from './bridge.js'
import { analyse, FPS } from './analysis.js'
import { Painter, LOOKS, GROUPS, FORMATS, lookById, fontsReady } from './visuals.js'
import { openScreen, openMic, openCamera, Recorder } from './capture.js'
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
  format: 'reel', layout: 'split', pan: { x: 0.5, y: 0.5 },
  source: null, screen: null, camera: null, cameraTurn: 0, recorder: null, opening: 0,
  busy: false
}
let stagePainter = null
let thumbPainter = null

const overlays = new Overlays($('overlays'), frame)
// The camera box shares the GIFs' dragging and resizing. It stays square.
const faceBox = overlays.adopt($('face'), { x: 0.06, y: 0.12, w: 0.42, h: 0.42 * 9 / 16 })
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
  syncCamera().catch(fail)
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

async function listDevices(id, kind, name) {
  const chosen = $(id).value
  const list = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === kind && device.deviceId !== 'communications')
  $(id).replaceChildren(...list.map((device, i) => new Option(device.label || `${name} ${i + 1}`, device.deviceId)))
  if (list.some((device) => device.deviceId === chosen)) $(id).value = chosen
}
const loadMics = () => listDevices('mic-device', 'audioinput', 'Microphone')

// ---- Camera ----

const hasCamera = () => body.dataset.mode === 'screen' && Boolean(body.dataset.phase === 'edit' ? state.clip?.cameraUrl : state.camera)

function showCamera() {
  const on = hasCamera() && state.layout !== 'off'
  const split = on && state.layout === 'split'
  $('face').hidden = !on
  $('face').classList.toggle('split', split)
  frame.classList.toggle('split', split)
  faceBox.locked = split
  if (split) Object.assign($('face').style, { left: 0, top: 0, width: '100%', height: '50%' })
  else overlays.put(faceBox)
  $('camera').style.objectPosition = `${state.pan.x * 100}% ${state.pan.y * 100}%`
  $('backdrop').height = split ? 48 : 96
  $('cam-row').hidden = $('cam-layout').hidden = !$('cam').checked
  $('edit-layout').hidden = !hasCamera()
  for (const button of document.querySelectorAll('[data-layout]')) button.setAttribute('aria-checked', button.dataset.layout === state.layout)
}
for (const button of document.querySelectorAll('[data-layout]')) {
  button.addEventListener('click', () => {
    state.layout = button.dataset.layout
    showCamera()
  })
}

/** Opens or closes the live camera to match the switch. It's only on while setting up or recording. */
async function syncCamera() {
  const turn = ++state.cameraTurn
  const wanted = $('cam').checked && body.dataset.mode === 'screen' && body.dataset.phase === 'setup'
  state.camera?.getTracks().forEach((track) => track.stop())
  state.camera = null
  if (!wanted) {
    if ($('camera').srcObject) $('camera').srcObject = null
    return showCamera()
  }
  if (state.layout === 'off') state.layout = 'split'
  try {
    const stream = await openCamera($('cam-device').value)
    if (turn !== state.cameraTurn) return stream.getTracks().forEach((track) => track.stop())
    state.camera = stream
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (state.camera !== stream || state.recorder) return
      $('cam').checked = false
      syncCamera()
      say('The camera was disconnected.', { error: true })
    })
    $('camera').srcObject = stream
    await $('camera').play()
    await listDevices('cam-device', 'videoinput', 'Camera')
    $('cam-device').value = stream.getVideoTracks()[0].getSettings().deviceId
    showCamera()
  } catch (error) {
    if (turn !== state.cameraTurn) return
    $('cam').checked = false
    await syncCamera()
    throw error
  }
}
$('cam').addEventListener('change', guard(syncCamera))
$('cam-device').addEventListener('change', guard(syncCamera))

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
    recorder = state.recorder = new Recorder({ screen: state.screen, mic, camera: state.camera, view: media })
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
    if (clip.cameraLost) say('The camera didn’t record, but the screen did.', { error: true })
  } catch (error) {
    fail(error)
  } finally {
    state.recorder = null
    idle()
    if (body.dataset.phase === 'setup') closeScreen()
    else call('capturing', false).catch(() => {})
    syncCamera().catch(fail)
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
    if (clip.shortened) say('Videos can be 15 minutes at most, so only the first 15 minutes were loaded.')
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
  if (clip.cameraUrl) {
    state.cameraTurn++
    state.camera = null
    $('camera').srcObject = null
    $('camera').src = clip.cameraUrl
  }
  state.clip = clip
  state.samples = samples
  state.features = features
  body.dataset.phase = 'edit'
  $('caption').value = (clip.name || '').slice(0, 40)
  for (const id of ['fade-in', 'fade-out']) $(id).value = 0
  readFades()
  timeline.load(samples, clip.duration)
  if (clip.kind === 'audio') showGroup(state.look.group)
  setFormat(state.format)
  showCamera()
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
  $('camera').removeAttribute('src')
  state.framing = { mode: 'fill', x: 0.5, y: 0.5 }
  state.pan = { x: 0.5, y: 0.5 }
  applyFraming()
  $('title').value = $('description').value = ''
  body.dataset.phase = 'setup'
  say()
  syncCamera().catch(fail)
  showHint()
  if (body.dataset.mode === 'screen') loadSources().catch(fail)
})

function seek(time) {
  media.currentTime = time
  if (state.clip?.cameraUrl) $('camera').currentTime = time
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
// Loading a new clip stops the old one without a pause event, hence 'emptied'.
for (const name of ['play', 'pause', 'emptied']) {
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
/** Lets a drag choose which part of a cropped picture shows. */
function pan(event, video, place, apply) {
  const box = video.getBoundingClientRect()
  const scale = Math.max(box.width / video.videoWidth, box.height / video.videoHeight)
  const spareX = video.videoWidth * scale - box.width
  const spareY = video.videoHeight * scale - box.height
  const from = { px: event.clientX, py: event.clientY, x: place.x, y: place.y }
  const limit = (value) => Math.min(1, Math.max(0, value))
  frame.setPointerCapture(event.pointerId)
  const move = (e) => {
    if (spareX > 1) place.x = limit(from.x - (e.clientX - from.px) / spareX)
    if (spareY > 1) place.y = limit(from.y - (e.clientY - from.py) / spareY)
    apply()
  }
  const done = () => frame.removeEventListener('pointermove', move)
  frame.addEventListener('pointermove', move)
  frame.addEventListener('pointerup', done, { once: true })
  frame.addEventListener('pointercancel', done, { once: true })
}
frame.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return
  const box = event.target.closest('.gif')
  if (box === $('face') && faceBox.locked && $('camera').videoWidth) pan(event, $('camera'), state.pan, showCamera)
  else if (!box && frame.classList.contains('movable')) pan(event, media, state.framing, applyFraming)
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
    canvas.width = thumbPainter.canvas.width
    canvas.height = thumbPainter.canvas.height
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

// ---- Video size, for audio clips ----

function setFormat(format) {
  state.format = format
  const wide = format === 'youtube' && state.clip?.kind === 'audio'
  body.dataset.format = wide ? 'youtube' : 'reel'
  const [width, height] = FORMATS[body.dataset.format]
  for (const button of document.querySelectorAll('[data-format]')) if (button !== body) button.setAttribute('aria-checked', button.dataset.format === format)
  overlays.reshape(width / height)
  if (broken || state.clip?.kind !== 'audio' || stagePainter.W === width) return
  const shrink = (size) => [(width * size) / 1080, (height * size) / 1080]
  for (const painter of [stagePainter, thumbPainter]) painter.free()
  stagePainter = new Painter(...shrink(wide ? 640 : 540))
  thumbPainter = new Painter(...shrink(162))
  ;[$('visual').width, $('visual').height] = shrink(wide ? 640 : 540)
  showGroup(state.group)
}
for (const button of document.querySelectorAll('button[data-format]')) button.addEventListener('click', () => setFormat(button.dataset.format))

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
    if (state.clip.cameraUrl) followCamera()
    $('shade').style.opacity = 1 - strength
  } else {
    $('shade').style.opacity = 0
  }
  if (mode === 'screen') {
    if (state.framing.mode === 'fit' && media.videoWidth) {
      const tall = $('backdrop').height
      const scale = Math.max(54 / media.videoWidth, tall / media.videoHeight)
      backdrop.drawImage(media, (54 - media.videoWidth * scale) / 2, (tall - media.videoHeight * scale) / 2, media.videoWidth * scale, media.videoHeight * scale)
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
/** Keeps the camera beside the recording; the recording leads. */
function followCamera() {
  const camera = $('camera')
  if (camera.readyState < 2 || camera.seeking || media.seeking) return
  if (Math.abs(camera.currentTime - media.currentTime) > (media.paused ? 0.02 : 0.1) && media.currentTime < camera.duration) camera.currentTime = media.currentTime
  if (camera.paused !== media.paused) media.paused ? camera.pause() : camera.play().catch(() => {})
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
  for (const id of ['exports', 'again', 'account', 'yt-account']) $(id).hidden = false
  for (const part of document.querySelectorAll('.stage, .scroll, .strip')) part.inert = false
}

async function runExport(purpose, details) {
  if (state.busy) return null
  media.pause()
  overlays.select(null)
  working('Making the video')
  $('cancel-row').hidden = false
  $('cancel').disabled = false
  for (const id of ['exports', 'again', 'account', 'yt-account']) $(id).hidden = true
  for (const part of document.querySelectorAll('.stage, .scroll, .strip')) part.inert = true
  const percent = (share) => working(`Making the video, ${Math.round(share * 100)}%`, share)
  try {
    const plan = await call('exportStart', {
      start: timeline.start, end: timeline.end, fadeIn: timeline.fadeIn, fadeOut: timeline.fadeOut,
      frame: state.framing, gifs: overlays.export(), format: body.dataset.format,
      camera: { layout: state.layout, px: state.pan.x, py: state.pan.y, x: faceBox.x, y: faceBox.y, w: faceBox.w, h: faceBox.h }
    }, purpose)
    progress = plan.frames ? null : percent
    if (plan.frames) {
      const painter = new Painter(...FORMATS[body.dataset.format], { readable: true })
      const shot = { ...scene(), end: plan.start + plan.duration }
      try {
        for (let i = 0; i < plan.frames; i++) {
          painter.draw(state.look, shot, plan.start + i / FPS)
          if (painter.lost) throw new Error('The graphics driver restarted during the export. Try again.')
          await call('exportFrame', painter.ctx.getImageData(0, 0, painter.canvas.width, painter.canvas.height).data)
          if (i % 5 === 0) percent(i / plan.frames)
        }
      } catch (error) {
        if (!$('cancel').disabled) await call('exportCancel')
        throw error
      } finally {
        painter.free()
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
window.bridge.onStage(({ stage, share }) => {
  progress = null
  if (stage === 'youtube') return working(`Uploading to YouTube, ${Math.round(share * 100)}%`, share)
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

// ---- Instagram and YouTube ----

const PLACES = {
  instagram: {
    name: 'Instagram', api: 'ig', button: 'account', dialog: 'connect-dialog', form: 'connect-form', go: 'connect-go', message: 'connect-message',
    id: 'app-id', secret: 'app-secret', purpose: 'post', label: (account) => `@${account.username}`,
    heading: 'Post to Instagram', action: 'Post now', limit: 2200, done: 'Posted to Instagram.', view: 'View the Reel'
  },
  youtube: {
    name: 'YouTube', api: 'yt', button: 'yt-account', dialog: 'yt-dialog', form: 'yt-form', go: 'yt-go', message: 'yt-message',
    id: 'yt-id', secret: 'yt-secret', purpose: 'youtube', label: (account) => account.name,
    heading: 'Upload to YouTube', action: 'Upload now', limit: 5000, done: 'Uploaded to YouTube.', view: 'View the video'
  }
}
let target = PLACES.instagram // Where the open post dialog sends the video

async function loadAccount(place) {
  const { account, app } = await call(`${place.api}Account`)
  place.account = account
  place.app = app
  $(place.button).textContent = account ? place.label(account) : `Connect ${place.name}`
}

function askConnect(place, then = null) {
  place.next = then
  $(place.id).value = place.app?.appId || ''
  $(place.secret).value = ''
  $(place.secret).placeholder = place.app ? 'Saved' : ''
  $(place.message).textContent = ''
  $(place.dialog).showModal()
}
$('open-meta').addEventListener('click', () => call('openLink', 'meta'))
$('open-google').addEventListener('click', () => call('openLink', 'google'))

for (const place of Object.values(PLACES)) {
  $(place.button).addEventListener('click', guard(async () => {
    if (!place.account) return askConnect(place)
    await call(`${place.api}Disconnect`)
    await loadAccount(place)
    say(`${place.name} disconnected.`)
  }))
  $(place.dialog).addEventListener('close', () => call('cancelConnect'))
  $(place.form).addEventListener('submit', async (event) => {
    event.preventDefault()
    const button = $(place.go)
    button.disabled = true
    button.textContent = 'Waiting for your browser'
    $(place.message).textContent = ''
    try {
      await call(`${place.api}Connect`, { appId: $(place.id).value, appSecret: $(place.secret).value })
      await loadAccount(place)
      $(place.dialog).close()
      if (place.next) place.next()
      else say(`Connected as ${place.label(place.account)}.`)
    } catch (error) {
      if (!error.cancelled) $(place.message).textContent = error.message
    } finally {
      button.disabled = false
      button.textContent = 'Connect in browser'
    }
  })
}

function askPost(place) {
  target = place
  media.pause()
  if (!$('title').value && state.clip.kind === 'audio') $('title').value = $('caption').value.trim()
  $('post-title').textContent = place.heading
  $('post-go').textContent = place.action
  $('visibility-field').hidden = place !== PLACES.youtube
  noteLength()
  $('post-dialog').showModal()
}
function noteLength() {
  const title = $('title').value.trim()
  const description = $('description').value.trim()
  const youtube = target === PLACES.youtube
  $('post-message').textContent = ''
  // YouTube counts only the description, in bytes; Instagram joins both into one caption.
  const used = youtube ? new TextEncoder().encode(description).length : [title, description].filter(Boolean).join('\n\n').length
  const left = target.limit - used
  const place = youtube ? '' : state.clip?.kind === 'audio' ? 'The title is the caption’s first line and names your audio. ' : 'The title is the caption’s first line. '
  $('post-note').textContent = `${place}${left >= 0 ? `${left.toLocaleString()} characters left.` : `${(-left).toLocaleString()} characters too many.`}`
  $('post-go').disabled = left < 0 || (youtube && !title)
}
$('title').addEventListener('input', noteLength)
$('description').addEventListener('input', noteLength)
function startPost(place) {
  if (place.account) askPost(place)
  else askConnect(place, () => askPost(place))
}
$('post').addEventListener('click', () => {
  if (timeline.end - timeline.start < 3) return say('Instagram needs Reels to be at least 3 seconds long.', { error: true })
  startPost(PLACES.instagram)
})
$('upload').addEventListener('click', () => startPost(PLACES.youtube))
$('post-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const place = target
  const text = `${$('title').value} ${$('description').value}`
  const refuse = (reason) => ($('post-message').textContent = reason)
  if (place === PLACES.youtube) {
    if (/[<>]/.test(text)) return refuse('YouTube doesn’t allow < or > in the title or description.')
  } else {
    if ((text.match(/#[^\s#]+/g) || []).length > 30) return refuse('Instagram allows 30 hashtags at most.')
    if ((text.match(/@[\w.]+/g) || []).length > 20) return refuse('Instagram allows 20 @ mentions at most.')
  }
  $('post-dialog').close()
  try {
    const result = await runExport(place.purpose, { title: $('title').value, description: $('description').value, visibility: $('visibility').value, nameAudio: state.clip.kind === 'audio' })
    if (result) say(place.done, { action: { label: place.view, run: () => call('openLink', result.permalink) } })
  } catch (error) {
    fail(error)
    if (error.code === 'login') loadAccount(place).catch(() => {})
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
for (const place of Object.values(PLACES)) loadAccount(place).catch(fail)
