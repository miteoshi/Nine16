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

export class Recorder {
  /** screen: live capture stream; view: the video element showing it. */
  constructor(screen, mic, view) {
    this.screen = screen
    this.mic = mic
    this.view = view
    this.pending = Promise.resolve()
    this.failure = null
    this.resized = false
    this.finished = new Promise((resolve) => (this.finish = resolve))
  }

  async start() {
    const [video] = this.screen.getVideoTracks()
    const tracks = [video]
    const sources = [this.screen, this.mic].filter((stream) => stream?.getAudioTracks().some((track) => track.readyState === 'live'))
    if (sources.length) {
      // One steady 48 kHz stereo track, even while nothing is playing.
      this.context = new AudioContext({ sampleRate: 48000, latencyHint: 'balanced' })
      const mix = this.context.createMediaStreamDestination()
      mix.channelCount = 2
      for (const stream of sources) this.context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(mix)
      await this.context.resume()
      tracks.push(mix.stream.getAudioTracks()[0])
    }
    const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type))
    this.recorder = new MediaRecorder(new MediaStream(tracks), { mimeType, videoBitsPerSecond: 20_000_000, audioBitsPerSecond: 320_000 })
    this.recorder.ondataavailable = ({ data }) => {
      if (!data.size) return
      this.pending = this.pending
        .then(async () => this.failure || call('recordChunk', await data.arrayBuffer()))
        .catch((error) => {
          this.failure ||= error
          this.stop()
        })
    }
    this.recorder.onerror = (event) => {
      this.failure ||= new Error(`Recording stopped: ${event.error?.message || 'unknown error'}`)
      this.stop()
    }
    this.recorder.onstop = () => this.finish()
    this.onResize = () => (this.resized = true)

    await call('recordStart')
    await wait(450) // Lets this window finish minimising first.
    if (video.readyState !== 'live') throw new Error('The window you were recording was closed.')
    video.addEventListener('ended', () => this.stop())
    this.view.addEventListener('resize', this.onResize)
    this.recorder.start(1000)
    this.limit = setTimeout(() => this.stop(), MAX_MS)
  }

  stop() {
    if (this.recorder?.state === 'recording') this.recorder.stop()
    else if (!this.recorder || this.recorder.state === 'inactive') this.finish()
  }

  /** Waits for the recording to end and returns the finished clip. */
  async result() {
    await this.finished
    clearTimeout(this.limit)
    await this.pending
    this.view.removeEventListener('resize', this.onResize)
    this.release()
    if (this.failure) {
      await call('recordAbort')
      throw this.failure
    }
    return call('recordStop', this.resized)
  }

  release() {
    for (const stream of [this.screen, this.mic]) stream?.getTracks().forEach((track) => track.stop())
    this.context?.close()
    this.context = null
  }
}
