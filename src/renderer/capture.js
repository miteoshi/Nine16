// Screen, computer sound and microphone capture, written to disk as it happens.

import { call } from './bridge.js'

const RAW_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
const TYPES = [
  'video/x-matroska;codecs=avc1,pcm', 'video/webm;codecs=h264,pcm', 'video/webm;codecs=vp8,pcm',
  'video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus'
]
const MAX_MS = 15 * 60 * 1000
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function openScreen(id, systemAudio) {
  await call('chooseSource', id, systemAudio)
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 30, max: 30 }, width: { max: 2560 }, height: { max: 2560 } },
    audio: systemAudio ? { ...RAW_AUDIO, channelCount: 2, sampleRate: 48000 } : false
  })
  const [video] = stream.getVideoTracks()
  video.contentHint = 'detail'
  return stream
}

export async function openMic(deviceId) {
  if (!(await call('micAccess'))) throw new Error('Nine16 isn’t allowed to use the microphone. Turn it on in System Settings.')
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...RAW_AUDIO, sampleRate: 48000, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } })
  } catch (error) {
    throw new Error(error.name === 'NotFoundError' || error.name === 'OverconstrainedError'
      ? 'No microphone was found. Plug one in, or turn Microphone off.'
      : 'The microphone couldn’t be opened. Check that another app isn’t using it.')
  }
}

export async function openCamera(deviceId) {
  if (!(await call('cameraAccess'))) throw new Error('Nine16 isn’t allowed to use the camera. Turn it on in System Settings.')
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 }, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) }
    })
  } catch (error) {
    throw new Error(error.name === 'NotFoundError' || error.name === 'OverconstrainedError'
      ? 'No camera was found. Plug one in, or turn Camera off.'
      : 'The camera couldn’t be opened. Check that another app isn’t using it.')
  }
}

export class Recorder {
  /** screen, mic, camera: live streams, the last two optional; view: the video element showing the screen. */
  constructor({ screen, mic, camera, view }) {
    this.streams = [screen, mic, camera]
    this.screen = screen
    this.mic = mic
    this.camera = camera
    this.view = view
    this.resized = false
    this.finished = new Promise((resolve) => (this.finish = resolve))
  }

  async start() {
    const [video] = this.screen.getVideoTracks()
    const sound = []
    const sources = [this.screen, this.mic].filter((stream) => stream?.getAudioTracks().some((track) => track.readyState === 'live'))
    if (sources.length) {
      // One steady 48 kHz stereo track, even while nothing is playing.
      this.context = new AudioContext({ sampleRate: 48000, latencyHint: 'balanced' })
      const mix = this.context.createMediaStreamDestination()
      mix.channelCount = 2
      for (const stream of sources) this.context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(mix)
      await this.context.resume()
      sound.push(mix.stream.getAudioTracks()[0])
    }
    this.main = this.take('screen', [video, ...sound], 20_000_000)
    // The camera is its own file, so its layout can still change afterwards. It
    // carries the same sound, which gives both files the same starting point.
    const face = this.camera?.getVideoTracks().find((track) => track.readyState === 'live')
    if (face) this.face = this.take('camera', [face, ...sound], 10_000_000)
    this.onResize = () => (this.resized = true)

    await call('recordStart', Boolean(this.face))
    await wait(450) // Lets this window finish minimising first.
    if (this.stopped) throw Object.assign(new Error('Cancelled'), { cancelled: true })
    if (video.readyState !== 'live') throw new Error('The window you were recording was closed.')
    video.addEventListener('ended', () => this.stop())
    this.view.addEventListener('resize', this.onResize)
    this.main.recorder.start(1000)
    this.face?.recorder.start(1000)
    this.limit = setTimeout(() => this.stop(), MAX_MS)
  }

  /** One MediaRecorder writing one file. */
  take(kind, tracks, videoBitsPerSecond) {
    const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type))
    const recorder = new MediaRecorder(new MediaStream(tracks), { mimeType, videoBitsPerSecond, audioBitsPerSecond: 320_000 })
    const take = { recorder, pending: Promise.resolve(), failure: null }
    take.done = new Promise((resolve) => (recorder.onstop = resolve))
    // A camera problem ends only the camera; the screen keeps recording.
    const end = (error) => {
      take.failure ||= error
      if (kind === 'screen') this.stop()
      else if (recorder.state !== 'inactive') recorder.stop()
    }
    recorder.ondataavailable = ({ data }) => {
      if (!data.size) return
      take.pending = take.pending.then(async () => take.failure || call('recordChunk', kind, await data.arrayBuffer())).catch(end)
    }
    recorder.onerror = (event) => end(new Error(`Recording stopped: ${event.error?.message || 'unknown error'}`))
    if (kind === 'screen') take.done.then(() => this.finish())
    return take
  }

  /** The recording only counts as finished once its last piece has arrived. */
  stop() {
    this.stopped = true
    for (const take of [this.main, this.face]) if (take?.recorder.state === 'recording') take.recorder.stop()
  }

  /** Waits for the recording to end and returns the finished clip. */
  async result() {
    await this.finished
    clearTimeout(this.limit)
    this.stop()
    await this.main.pending
    if (this.face) {
      await this.face.done
      await this.face.pending
    }
    this.view.removeEventListener('resize', this.onResize)
    this.release()
    if (this.main.failure) {
      await call('recordAbort')
      throw this.main.failure
    }
    return call('recordStop', this.resized)
  }

  release() {
    for (const stream of this.streams) stream?.getTracks().forEach((track) => track.stop())
    this.context?.close()
    this.context = null
  }
}
