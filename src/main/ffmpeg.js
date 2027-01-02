'use strict'
const { spawn } = require('child_process')
const path = require('path')
const fs = require('fs')

const FPS = 30
const CORNER = 0.08 // Camera box rounding, as in style.css
const EXACT = 'bicubic+accurate_rnd+full_chroma_int'

function ffmpegPath() {
  // Inside the packaged app the binary lives outside the asar archive.
  return require('ffmpeg-static').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep)
}

const n = (value) => String(Number(value.toFixed(4)))

/** Runs ffmpeg. Resolves with stderr text; rejects with a readable error. */
function run(args, { onTime, onSpawn, stdin = 'ignore', stdout = 'ignore' } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-y', ...args], {
      stdio: [stdin, stdout, 'pipe'],
      windowsHide: true
    })
    let log = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (text) => {
      log = (log + text).slice(-200000)
      if (!onTime) return
      const times = [...text.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].pop()
      if (times) onTime(Number(times[1]) * 3600 + Number(times[2]) * 60 + Number(times[3]))
    })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) return resolve(log)
      const error = new Error(signal ? 'Cancelled' : lastLine(log))
      error.cancelled = Boolean(signal)
      reject(error)
    })
    if (onSpawn) onSpawn(child)
  })
}

function lastLine(log) {
  const lines = log.trim().split(/\r?\n/).filter((line) => !/^\s*(frame|size)=|^Conversion failed/.test(line))
  return 'Video processing failed: ' + (lines.pop() || 'unknown error').trim()
}

/** Reads what a media file holds, without ffprobe. */
async function probe(file) {
  const log = await new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ['-hide_banner', '-i', file], { windowsHide: true })
    let text = ''
    child.stderr.on('data', (chunk) => (text += chunk))
    child.once('error', reject)
    child.once('close', () => resolve(text))
  })
  const d = log.match(/Duration: (\d+):(\d+):([\d.]+)/)
  return {
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    hasAudio: /Stream #.*Audio:/.test(log),
    hasVideo: /Stream #.*Video:/.test(log),
    log
  }
}

/** Mono 24 kHz samples for the waveform and the reactive visuals. */
function decodeMono(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ['-v', 'error', '-nostdin', '-i', file, '-ac', '1', '-ar', '24000', '-f', 'f32le', 'pipe:1'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    const chunks = []
    let log = ''
    child.stdout.on('data', (chunk) => chunks.push(chunk))
    child.stderr.on('data', (chunk) => (log += chunk))
    child.once('error', reject)
    child.once('close', (code) => {
      if (code !== 0) return reject(new Error(lastLine(log)))
      const all = Buffer.concat(chunks)
      resolve(all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength))
    })
  })
}

/** Integrated loudness (LUFS) and true peak (dBTP) of the part that will be exported. */
async function measure(file, start, duration) {
  const log = await run(['-ss', n(start), '-t', n(duration), '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'])
  const summary = log.slice(log.lastIndexOf('Summary:'))
  const read = (pattern) => {
    const match = summary.match(pattern)
    const value = match ? Number(match[1]) : NaN
    return Number.isFinite(value) ? value : -Infinity
  }
  return { loudness: read(/I:\s+(-?[\d.]+|-?inf) LUFS/), peak: read(/Peak:\s+(-?[\d.]+|-?inf) dBFS/) }
}

/**
 * Screen recordings are brought to -14 LUFS, with at most 6 dB of peak limiting.
 * Uploaded audio is someone's finished mix, so it is only turned down when its
 * peaks would clip once compressed to AAC.
 */
function levelFilter(kind, { loudness, peak }) {
  if (kind === 'audio') return peak > -1 ? `volume=${n(-1 - peak)}dB` : null
  if (!Number.isFinite(loudness) || loudness < -60) return null
  const gain = Math.min(-14 - loudness, 20, -1.5 - peak + 6)
  return `volume=${n(gain)}dB,aresample=192000,alimiter=limit=0.78:attack=2:release=60:level=disabled,aresample=48000`
}

/** Builds the full export command for either mode. */
function exportArgs(job, output) {
  const { kind, video, audio, camera, start, duration, fadeIn, fadeOut, frame, layout, gifs, level, audioBitrate, wide } = job
  const [W, H] = wide ? [1920, 1080] : [1080, 1920]
  const cut = ['-ss', n(start), '-t', n(duration)]
  const args = []
  if (kind === 'audio') {
    args.push('-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${W}x${H}`, '-framerate', String(FPS), '-i', 'pipe:0')
  } else {
    args.push(...cut, '-i', video)
  }
  args.push(...cut, '-i', audio)
  if (layout) args.push(...cut, '-i', camera)
  for (const gif of gifs) args.push('-ignore_loop', '0', '-i', gif.file)

  const f = []
  if (kind === 'audio') {
    f.push(`[0:v]scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=${EXACT},format=yuv420p,setsar=1[base]`)
  } else {
    const steady = `scale=out_color_matrix=bt709:out_range=tv:flags=${EXACT},format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv,fps=${FPS}:start_time=0,tpad=stop_mode=clone:stop_duration=${n(duration)}`
    // Fills a box of any shape, keeping the part chosen by x and y.
    const cover = (w, h, x, y) => `crop=w='min(iw,ih*${w}/${h})':h='min(ih,iw*${h}/${w})':x='(iw-ow)*${n(x)}':y='(ih-oh)*${n(y)}',scale=${w}:${h}:flags=lanczos,setsar=1,format=yuv420p`
    // With the camera on top, the screen gets the lower half.
    const split = layout?.mode === 'split'
    const S = split ? H / 2 : H
    if (frame.mode === 'fit') {
      f.push(
        `[0:v]${steady},split[a][b]`,
        `[a]scale=216:${S / 5}:force_original_aspect_ratio=increase,crop=216:${S / 5},gblur=sigma=9,scale=${W}:${S}:flags=bicubic,lutyuv=y=16+(val-16)*0.6,setsar=1[back]`,
        `[b]scale=${W}:${S}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,setsar=1[front]`,
        '[back][front]overlay=(W-w)/2:(H-h)/2:format=yuv420,format=yuv420p[screen]'
      )
    } else {
      f.push(`[0:v]${steady},${cover(W, S, frame.x, frame.y)}[screen]`)
    }
    if (split) {
      f.push(`[screen]pad=${W}:${H}:0:${S}[room]`, `[2:v]${steady},${cover(W, S, layout.px, layout.py)}[face]`, '[room][face]overlay=0:0:format=yuv420[base]')
    } else if (layout) {
      const w = Math.round(layout.w * W / 2) * 2
      const h = Math.round(layout.h * H / 2) * 2
      const r = Math.round(w * CORNER)
      const far = (axis, size) => `max(abs(${axis}-${size / 2}+0.5)-${size / 2 - r},0)`
      f.push(
        `[2:v]${steady},${cover(w, h, layout.px, layout.py)}[square]`,
        `color=c=black:s=${w}x${h}:r=${FPS},format=gray,trim=end_frame=1,geq=lum='255*clip(${r}-hypot(${far('X', w)},${far('Y', h)})+0.5,0,1)',loop=loop=-1:size=1:start=0,setpts=N/${FPS}/TB[mask]`,
        '[square][mask]alphamerge[face]',
        `[screen][face]overlay=${Math.round(layout.x * W)}:${Math.round(layout.y * H)}:format=yuv420[base]`
      )
    } else {
      f.push('[screen]null[base]')
    }
  }
  let last = 'base'
  gifs.forEach((gif, i) => {
    const input = i + (layout ? 3 : 2)
    const w = Math.max(2, Math.round(gif.w * W))
    const h = Math.max(2, Math.round(gif.h * H))
    f.push(
      `[${input}:v]setpts=PTS-STARTPTS,scale=${w}:${h}:flags=lanczos+accurate_rnd+full_chroma_int:out_color_matrix=bt709:out_range=tv,format=yuva444p[g${i}]`,
      `[${last}][g${i}]overlay=${Math.round(gif.x * W)}:${Math.round(gif.y * H)}:format=yuv420[v${i}]`
    )
    last = `v${i}`
  })
  const vf = []
  if (fadeIn > 0) vf.push(`fade=t=in:st=0:d=${n(fadeIn)}`)
  if (fadeOut > 0) vf.push(`fade=t=out:st=${n(duration - fadeOut)}:d=${n(fadeOut)}`)
  vf.push('format=yuv420p')
  f.push(`[${last}]${vf.join(',')}[v]`)

  const af = ['aresample=48000:filter_size=64:cutoff=0.97', 'aformat=sample_fmts=fltp:channel_layouts=stereo']
  if (level) af.push(level)
  if (fadeIn > 0) af.push(`afade=t=in:st=0:d=${n(fadeIn)}:curve=tri`)
  if (fadeOut > 0) af.push(`afade=t=out:st=${n(duration - fadeOut)}:d=${n(fadeOut)}:curve=tri`)
  af.push('apad', `atrim=duration=${n(duration)}`)
  f.push(`[1:a]${af.join(',')}[a_out]`)

  // Instagram accepts at most 25 Mbps and 300 MB.
  const roomKbps = wide ? 16000 : Math.floor((280 * 8 * 1024) / duration) - audioBitrate
  const maxrate = Math.max(800, Math.min(16000, roomKbps))
  args.push(
    '-filter_complex', f.join(';'), '-map', '[v]', '-map', '[a_out]', '-t', n(duration),
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-maxrate', `${maxrate}k`, '-bufsize', `${maxrate * 2}k`,
    '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-g', String(FPS * 2), '-flags', '+cgop',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', `${audioBitrate}k`, '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart+negative_cts_offsets', '-use_editlist', '0', '-f', 'mp4', output
  )
  return args
}

/** Rewrites a raw capture as an MP4 that can be played, searched and cut. */
async function indexVideo(raw, info, output, { resized = false, audio = null } = {}) {
  const x264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', '-fps_mode', 'vfr']
  // Chromium's software encoder uses BT.601 colour without saying so, and players
  // would then guess BT.709 and shift the colours. Label it when it isn't labelled.
  const labelled = /Video:.*\((?:tv|pc)?,? ?(bt709|smpte170m|bt470bg|bt2020)/.test(info.log)
  let codec = ['-c:v', 'copy', ...(labelled ? [] : ['-bsf:v', 'h264_metadata=video_full_range_flag=0:colour_primaries=1:transfer_characteristics=1:matrix_coefficients=6'])]
  const input = labelled ? '' : 'setparams=range=tv:colorspace=smpte170m,'
  // A captured window that changed size part-way gets one steady frame size.
  if (resized) codec = ['-vf', `${input}scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1`, ...x264]
  else if (!/Video: h264/.test(info.log)) codec = ['-vf', `${input}scale=trunc(iw/2)*2:trunc(ih/2)*2`, ...x264]
  await run([
    '-i', raw, ...(audio ? ['-i', audio, '-map', '1:a', '-c:a', 'aac', '-b:a', '192k'] : []),
    '-map', '0:v', ...codec, '-movflags', '+faststart', output
  ])
}

async function finishCamera(raw, dir) {
  const info = await probe(raw)
  if (!info.hasVideo) throw new Error('The camera recorded nothing.')
  const camera = path.join(dir, 'camera.mp4')
  await indexVideo(raw, info, camera)
  fs.rmSync(raw, { force: true })
  return camera
}

/**
 * Turns the raw capture into an indexed MP4 for previewing and cutting, plus a
 * lossless WAV that every export reads from.
 */
async function finishRecording(raw, dir, resized) {
  const info = await probe(raw)
  if (!info.hasVideo) throw new Error('Nothing was recorded. Pick the screen again and retry.')
  const video = path.join(dir, 'recording.mp4')
  const audio = path.join(dir, 'recording.wav')
  if (info.hasAudio) {
    await run(['-i', raw, '-vn', '-af', 'aresample=async=1:first_pts=0', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s24le', audio])
  }
  await indexVideo(raw, info, video, { resized, audio: info.hasAudio ? audio : null })
  const { duration } = await probe(video)
  if (!info.hasAudio) {
    await run(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', n(duration), '-c:a', 'pcm_s24le', audio])
  }
  fs.rmSync(raw, { force: true })
  return { video, audio, duration }
}

/** Converts any audio file to the WAV used for preview and export. */
async function importAudio(file, dir, maxSeconds) {
  const info = await probe(file)
  if (!info.hasAudio) throw new Error('That file has no audio in it. Choose an MP3, WAV, M4A, FLAC or OGG.')
  const audio = path.join(dir, 'audio.wav')
  await run(['-i', file, '-vn', '-sn', '-map', '0:a:0', '-t', String(maxSeconds), '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s24le', audio])
  const { duration } = await probe(audio)
  if (duration < 0.5) throw new Error('That file is too short to use.')
  return { audio, duration, shortened: info.duration > maxSeconds + 1 }
}

module.exports = { FPS, run, probe, decodeMono, measure, levelFilter, exportArgs, finishRecording, finishCamera, importAudio }
