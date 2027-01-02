'use strict'
const { app, BrowserWindow, ipcMain, desktopCapturer, session, dialog, shell, systemPreferences, screen, nativeTheme } = require('electron')
const fs = require('fs')
const fsp = require('fs/promises')
const path = require('path')
const { pathToFileURL } = require('url')
const ff = require('./ffmpeg')
const store = require('./store')
const gifs = require('./gifs')
const instagram = require('./instagram')
const youtube = require('./youtube')
const login = require('./login')

const MAX_SECONDS = 15 * 60 // Instagram's limit for a Reel
const isMac = process.platform === 'darwin'
const PAGE = path.join(__dirname, '../renderer/index.html')

let win = null
let pill = null
let dir = null // Working files, removed on quit
let listed = new Map() // Sources shown to the user, by id
let chosen = null // { id, systemAudio } for the next capture request
let recording = null // { files: { screen, camera? }, error }
let job = null // The running export

if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

function send(channel, value) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, value)
}

/** Errors cross to the page as plain text instead of Electron's wrapped form. */
function handle(name, fn) {
  ipcMain.handle(name, async (event, ...args) => {
    if (!win || event.sender !== win.webContents) return { error: 'Not allowed' }
    try {
      return { value: await fn(...args) }
    } catch (error) {
      if (!error.cancelled) console.error(name, error)
      return { error: error.message || String(error), cancelled: Boolean(error.cancelled), code: error.code }
    }
  })
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workAreaSize
  win = new BrowserWindow({
    width: Math.min(1080, area.width),
    height: Math.min(820, area.height),
    minWidth: 860,
    minHeight: 600,
    show: false,
    title: 'Nine16',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202326' : '#dfe2e4',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, '../preload.js'), sandbox: true, backgroundThrottling: false, spellcheck: false }
  })
  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.on('close', (event) => {
    if (!recording && !job) return
    const quit = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Keep working', 'Quit'], defaultId: 0, cancelId: 0,
      message: recording ? 'A recording is running' : 'Your Reel is still being made',
      detail: 'It will be lost if you quit now.'
    })
    if (quit === 0) event.preventDefault()
  })
  win.on('closed', () => {
    win = null
    app.quit()
  })
  win.loadFile(PAGE)
}

/** A small always-on-top Stop button, hidden from the recording itself. */
function openPill() {
  const { x, y, width } = screen.getPrimaryDisplay().workArea
  pill = new BrowserWindow({
    width: 172, height: 52, x: Math.round(x + width - 172 - 24), y: y + 24,
    frame: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, show: false, backgroundColor: '#14171a',
    webPreferences: { preload: path.join(__dirname, '../pill-preload.js'), sandbox: true }
  })
  pill.setAlwaysOnTop(true, 'screen-saver')
  if (isMac) pill.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  pill.setContentProtection(true)
  pill.once('ready-to-show', () => pill?.showInactive())
  pill.on('closed', () => {
    pill = null
    if (recording) send('stop-requested')
  })
  pill.loadFile(path.join(__dirname, '../renderer/pill.html'))
}

function closePill() {
  const open = pill
  pill = null
  if (open && !open.isDestroyed()) {
    open.removeAllListeners('closed')
    open.destroy()
  }
}

ipcMain.on('pill-stop', (event) => {
  if (pill && event.sender === pill.webContents) send('stop-requested')
})

function restoreWindow() {
  closePill()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// ---- Recording ----

handle('sources', async () => {
  if (isMac && systemPreferences.getMediaAccessStatus('screen') === 'denied') {
    throw Object.assign(new Error('Nine16 isn’t allowed to record the screen. Turn it on in System Settings, then reopen Nine16.'), { code: 'screen-permission' })
  }
  let list
  try {
    // Asked for together, a slow window list can time out and take the screens with it.
    const ask = (type) => desktopCapturer.getSources({ types: [type], thumbnailSize: { width: 320, height: 200 } })
    list = [...(await ask('screen')), ...(await ask('window').catch(() => []))]
  } catch {
    throw Object.assign(new Error('Nine16 isn’t allowed to record the screen. Turn it on in System Settings, then reopen Nine16.'), { code: 'screen-permission' })
  }
  if (!list.length) throw new Error('No screens were found. Choose Refresh the list to try again.')
  listed = new Map(list.map((source) => [source.id, { id: source.id, name: source.name }]))
  const own = win.getMediaSourceId()
  const screens = list.filter((source) => source.id.startsWith('screen:')).length
  return list
    .filter((source) => source.id !== own && (source.id.startsWith('screen:') || !source.thumbnail.isEmpty()))
    .map((source) => {
      const isScreen = source.id.startsWith('screen:')
      return { id: source.id, isScreen, name: isScreen && screens === 1 ? 'Entire screen' : source.name, thumb: source.thumbnail.toDataURL() }
    })
    .sort((a, b) => b.isScreen - a.isScreen)
})

handle('open-screen-settings', () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'))

handle('choose-source', (id, systemAudio) => {
  chosen = { id: String(id), systemAudio: Boolean(systemAudio) }
})

handle('mic-access', async () => {
  if (!isMac) return true
  return systemPreferences.askForMediaAccess('microphone')
})

handle('camera-access', async () => {
  if (!isMac) return true
  return systemPreferences.askForMediaAccess('camera')
})

// While the live preview shows the screen, keep this window out of it.
handle('capturing', (on) => win.setContentProtection(Boolean(on)))

handle('record-start', async (withCamera) => {
  if (recording) throw new Error('A recording is already running.')
  const current = { files: {}, error: null }
  for (const kind of withCamera ? ['screen', 'camera'] : ['screen']) {
    const file = path.join(dir, `${kind}-${Date.now()}.mkv`)
    const stream = fs.createWriteStream(file)
    await new Promise((resolve, reject) => stream.once('open', resolve).once('error', reject))
    stream.on('error', (error) => {
      current.error = error
      send('stop-requested')
    })
    current.files[kind] = { stream, file }
  }
  recording = current
  openPill()
  win.minimize()
})

handle('record-chunk', (kind, bytes) => new Promise((resolve, reject) => {
  const target = recording?.files[kind]
  if (!target) return reject(new Error('No recording is running.'))
  if (recording.error) return reject(recording.error)
  target.stream.write(Buffer.from(bytes), (error) => (error ? reject(error) : resolve()))
}))

const closeFiles = ({ files }) => Promise.all(Object.values(files).map(({ stream }) => new Promise((resolve) => stream.end(resolve))))

handle('record-stop', async (resized) => {
  if (!recording) throw new Error('No recording is running.')
  const done = recording
  recording = null
  restoreWindow()
  await closeFiles(done)
  const { error, files } = done
  if (error) throw new Error(error.code === 'ENOSPC' ? 'The disk filled up, so the recording stopped.' : `The recording couldn’t be written: ${error.message}`)
  const target = await fsp.mkdtemp(path.join(dir, 'clip-'))
  const media = await ff.finishRecording(files.screen.file, target, Boolean(resized))
  if (files.camera) {
    try {
      media.camera = await ff.finishCamera(files.camera.file, target)
    } catch (problem) {
      console.error('camera', problem) // The screen recording is still good.
      media.cameraLost = true
    }
  }
  return describe('screen', media)
})

handle('record-abort', async () => {
  const open = recording
  recording = null
  restoreWindow()
  if (!open) return
  await closeFiles(open)
  for (const { file } of Object.values(open.files)) await fsp.rm(file, { force: true })
})

// ---- Media ----

let clip = null // { kind, video, audio, duration }
const placed = new Map() // GIF files this session created

async function describe(kind, media) {
  if (clip) fsp.rm(path.dirname(clip.audio), { recursive: true, force: true }).catch(() => {})
  clip = { kind, ...media }
  return {
    kind, duration: media.duration, shortened: Boolean(media.shortened), name: media.name,
    url: pathToFileURL(media.video || media.audio).href,
    cameraUrl: media.camera ? pathToFileURL(media.camera).href : null, cameraLost: Boolean(media.cameraLost),
    samples: await ff.decodeMono(media.audio)
  }
}

handle('open-audio', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose audio', properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'aif', 'aiff', 'wma'] }]
  })
  return canceled || !filePaths[0] ? null : loadAudio(filePaths[0])
})
handle('drop-audio', (file) => loadAudio(String(file)))

async function loadAudio(file) {
  const target = await fsp.mkdtemp(path.join(dir, 'clip-'))
  const media = await ff.importAudio(file, target, MAX_SECONDS)
  return describe('audio', { ...media, name: path.parse(file).name })
}

// ---- GIFs ----

const place = ({ file, width, height }) => {
  placed.set(file, true)
  return { file, width, height, url: pathToFileURL(file).href }
}
handle('gif-key', () => Boolean(store.get('giphyKey')))
handle('gif-set-key', (key) => {
  const value = String(key || '').trim()
  if (!/^\w{16,64}$/.test(value)) throw new Error('That doesn’t look like a GIPHY key. Copy the whole key and paste it again.')
  store.set('giphyKey', value)
})
handle('gif-search', (query) => gifs.search(String(query || '').trim().slice(0, 50)))
handle('gif-add', async (url) => place(await gifs.download(String(url), dir)))
handle('gif-file', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose a GIF', properties: ['openFile'], filters: [{ name: 'GIF', extensions: ['gif'] }]
  })
  return canceled || !filePaths[0] ? null : place(await gifs.fromFile(filePaths[0], dir))
})

// ---- Export ----

function clean(options) {
  if (!clip) throw new Error('There’s nothing to export yet.')
  const num = (value, min, max) => {
    const number = Number(value)
    if (!Number.isFinite(number)) throw new Error('Invalid export settings.')
    return Math.min(max, Math.max(min, number))
  }
  const start = num(options.start, 0, clip.duration)
  const duration = Math.round(num(options.end - start, 0, Math.min(MAX_SECONDS, clip.duration - start)) * ff.FPS) / ff.FPS
  if (duration < 0.5) throw new Error('The clip is too short. Move the trim handles apart.')
  let fadeIn = num(options.fadeIn, 0, 5)
  let fadeOut = num(options.fadeOut, 0, 5)
  if (fadeIn + fadeOut > duration) {
    const scale = duration / (fadeIn + fadeOut)
    fadeIn *= scale
    fadeOut *= scale
  }
  const camera = options.camera || {}
  const wide = clip.kind === 'audio' && options.format === 'youtube'
  return {
    ...clip, start, duration, fadeIn, fadeOut, wide,
    layout: clip.camera && ['split', 'corner'].includes(camera.layout) ? {
      mode: camera.layout, px: num(camera.px, 0, 1), py: num(camera.py, 0, 1),
      x: num(camera.x, -2, 2), y: num(camera.y, -2, 2), w: num(camera.w, 0.01, 1), h: num(camera.h, 0.01, 1)
    } : null,
    frame: { mode: options.frame?.mode === 'fit' ? 'fit' : 'fill', x: num(options.frame?.x ?? 0.5, 0, 1), y: num(options.frame?.y ?? 0.5, 0, 1) },
    gifs: (options.gifs || []).filter((gif) => placed.has(gif.file)).map((gif) => ({
      file: gif.file, x: num(gif.x, -2, 2), y: num(gif.y, -2, 2), w: num(gif.w, 0.01, 3), h: num(gif.h, 0.01, 3)
    }))
  }
}

/**
 * Starts an export. Screen clips run by themselves; audio clips wait for the page
 * to send each drawn frame through 'export-frame'.
 */
handle('export-start', async (options, purpose) => {
  if (job) throw new Error('Another export is still running.')
  const settings = clean(options)
  if (purpose === 'post' && settings.wide) throw new Error('Switch the size to Reel to post on Instagram.')
  if (purpose === 'post' && settings.duration < 3) throw new Error('Instagram needs Reels to be at least 3 seconds long.')
  const current = { abort: new AbortController(), child: null, output: path.join(dir, `export-${Date.now()}.mp4`), done: null, purpose }
  job = current
  try {
    settings.level = ff.levelFilter(settings.kind, await ff.measure(settings.audio, settings.start, settings.duration))
    if (current.abort.signal.aborted) throw Object.assign(new Error('Cancelled'), { cancelled: true })
    // 128 kbps is Instagram's documented audio limit for uploads through its API.
    settings.audioBitrate = purpose === 'post' ? 128 : settings.wide ? 384 : 320
    const args = ff.exportArgs(settings, current.output)
    const audioMode = settings.kind === 'audio'
    const ready = new Promise((resolve) => {
      current.done = ff.run(args, {
        stdin: audioMode ? 'pipe' : 'ignore',
        onSpawn: (child) => {
          current.child = child
          child.stdin?.on('error', () => {}) // Reported through the exit code
          resolve()
        },
        onTime: audioMode ? undefined : (time) => send('progress', Math.min(1, time / settings.duration))
      })
      current.done.catch(() => resolve())
    })
    await ready
    return { frames: audioMode ? Math.round(settings.duration * ff.FPS) : 0, start: settings.start, duration: settings.duration }
  } catch (error) {
    if (job === current) job = null
    throw error
  }
})

handle('export-frame', (bytes) => new Promise((resolve, reject) => {
  const stdin = job?.child?.stdin
  if (!stdin || stdin.destroyed) return reject(new Error('The export stopped early.'))
  const settle = () => {
    stdin.off('drain', settle)
    stdin.off('close', settle)
    resolve()
  }
  if (stdin.write(Buffer.from(bytes.buffer || bytes))) return resolve()
  stdin.on('drain', settle)
  stdin.on('close', settle)
}))

handle('export-finish', async (details) => {
  const current = job
  if (!current) throw Object.assign(new Error('Cancelled'), { cancelled: true })
  try {
    current.child?.stdin?.end()
    await current.done
    const service = { post: instagram, youtube }[current.purpose]
    if (service) return await service.post(current.output, details, (stage, share) => send('stage', { stage, share }), current.abort.signal)
    return { file: await saveToDownloads(current.output) }
  } finally {
    await fsp.rm(current.output, { force: true }).catch(() => {})
    if (job === current) job = null
  }
})

handle('export-cancel', async () => {
  const current = job
  if (!current) return
  current.abort.abort()
  if (current.child && current.child.exitCode === null) current.child.kill('SIGKILL')
  await current.done?.catch(() => {})
  if (job === current) job = null
})

async function saveToDownloads(file) {
  const now = new Date()
  const two = (value) => String(value).padStart(2, '0')
  const base = `Nine16 ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`
  const folder = app.getPath('downloads')
  await fsp.mkdir(folder, { recursive: true })
  for (let i = 1; ; i++) {
    const target = path.join(folder, `${base}${i > 1 ? ` (${i})` : ''}.mp4`)
    try {
      await fsp.copyFile(file, target, fs.constants.COPYFILE_EXCL)
      return target
    } catch (error) {
      if (error.code !== 'EEXIST') throw new Error(`The video couldn’t be saved to Downloads: ${error.message}`)
    }
  }
}

handle('show-file', (file) => shell.showItemInFolder(String(file)))

// ---- Instagram and YouTube ----

for (const [name, service] of [['ig', instagram], ['yt', youtube]]) {
  handle(`${name}-account`, () => ({ account: service.account(), app: service.savedApp() }))
  handle(`${name}-connect`, async (details) => {
    const account = await service.connect(details || {})
    restoreWindow()
    return account
  })
  handle(`${name}-disconnect`, () => service.disconnect())
}
handle('cancel-connect', () => login.cancel())

const LINKS = {
  google: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
  meta: 'https://developers.facebook.com/apps/',
  giphy: 'https://developers.giphy.com/dashboard/'
}
handle('open-link', (name) => {
  const target = LINKS[name] || (/^https:\/\/www\.(instagram|youtube)\.com\//.test(name) ? name : null)
  if (target) return shell.openExternal(target)
})

// Starts with the system's setting until the user picks one.
handle('toggle-theme', () => {
  nativeTheme.themeSource = nativeTheme.shouldUseDarkColors ? 'light' : 'dark'
  store.set('theme', nativeTheme.themeSource)
})

// ---- Start-up ----

function clearOldWork(root) {
  // Folders left behind by a crash. A live one belongs to a running process.
  for (const name of fs.readdirSync(root)) {
    try {
      process.kill(Number(name), 0)
    } catch (error) {
      if (error.code !== 'EPERM') fs.rmSync(path.join(root, name), { recursive: true, force: true })
    }
  }
}

app.whenReady().then(() => {
  const root = path.join(app.getPath('temp'), 'nine16-work')
  fs.mkdirSync(root, { recursive: true })
  clearOldWork(root)
  dir = path.join(root, String(process.pid))
  fs.mkdirSync(dir, { recursive: true })

  nativeTheme.themeSource = store.get('theme') || 'system'

  const allowed = new Set(['media', 'display-capture'])
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(contents === win?.webContents && allowed.has(permission)))
  session.defaultSession.setPermissionCheckHandler((contents, permission) => allowed.has(permission))
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const source = chosen && listed.get(chosen.id)
    const systemAudio = chosen?.systemAudio && request.audioRequested
    chosen = null
    if (!source) return callback(null)
    callback(systemAudio ? { video: source, audio: 'loopback' } : { video: source })
  })
  createWindow()
})

app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => {
  job?.child?.kill('SIGKILL')
  if (dir) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    } catch {
      // Cleared on the next start instead.
    }
  }
})
