'use strict'
const { app, net, shell } = require('electron')
const crypto = require('crypto')
const fs = require('fs/promises')
const login = require('./login')
const store = require('./store')

const test = !app.isPackaged && process.env.NINE16_GOOGLE
const DIALOG = test ? `${test}/auth` : 'https://accounts.google.com/o/oauth2/v2/auth'
const OAUTH = test || 'https://oauth2.googleapis.com'
const API = test || 'https://www.googleapis.com'
const REDIRECT = `http://127.0.0.1:${login.PORT}/`
const UPLOAD_SCOPE = 'https://www.googleapis.com/auth/youtube.upload'
const SCOPES = [UPLOAD_SCOPE, 'https://www.googleapis.com/auth/youtube.readonly']
const PIECE = test ? 256 * 1024 : 16 * 1024 * 1024 // Must be a multiple of 256 KB
const RETRY_MS = test ? 20 : 2000
const MUSIC = '10'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const cancelled = () => Object.assign(new Error('Cancelled'), { cancelled: true })

async function request(url, options) {
  try {
    return await net.fetch(url, options)
  } catch (error) {
    if (options?.signal?.aborted) throw cancelled()
    throw Object.assign(new Error('YouTube can’t be reached. Check your internet connection.'), { network: true })
  }
}

const REASONS = {
  accessNotConfigured: 'Turn on “YouTube Data API v3” in your Google Cloud project, wait a few minutes, then try again.',
  youtubeSignupRequired: 'This Google account has no YouTube channel. Create one on youtube.com, then try again.',
  uploadLimitExceeded: 'YouTube’s daily upload limit for this channel is used up. Try again tomorrow.',
  quotaExceeded: 'Your Google project’s daily upload limit is used up. Try again tomorrow.',
  rateLimitExceeded: 'YouTube is getting too many requests. Wait a minute and try again.'
}
async function problem(response) {
  const { error } = await response.json().catch(() => ({}))
  return new Error(REASONS[error?.errors?.[0]?.reason] || error?.message || `YouTube returned an error (${response.status}).`)
}

function account() {
  const saved = store.get('youtube')
  return saved?.token ? { name: saved.name } : null
}

function savedApp() {
  const saved = store.get('youtube')
  return saved ? { appId: saved.appId } : null
}

/** Keeps the app details, so connecting again is one click. */
function disconnect() {
  const saved = store.get('youtube')
  if (!saved) return
  store.set('youtube', { appId: saved.appId, appSecret: saved.appSecret })
  if (saved.token) request(`${OAUTH}/revoke`, { method: 'POST', body: new URLSearchParams({ token: saved.token }) }).catch(() => {})
}

async function token(params) {
  const response = await request(`${OAUTH}/token`, { method: 'POST', body: new URLSearchParams(params) })
  const data = await response.json().catch(() => ({}))
  if (response.ok) return data
  if (data.error === 'invalid_client') throw new Error('Google didn’t accept that Client ID and secret. Copy both again.')
  throw Object.assign(new Error(data.error_description || `Google returned an error (${response.status}).`), { grant: data.error === 'invalid_grant' })
}

async function connect({ appId, appSecret }) {
  const saved = store.get('youtube') || {}
  appId = String(appId || saved.appId || '').trim()
  appSecret = String(appSecret || (appId === saved.appId && saved.appSecret) || '').trim()
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(appId)) throw new Error('The Client ID ends in .apps.googleusercontent.com. Copy the whole ID.')
  if (!/^[\w-]{10,}$/.test(appSecret)) throw new Error('Paste the Client secret that came with the Client ID.')

  const state = crypto.randomBytes(16).toString('hex')
  const verifier = crypto.randomBytes(48).toString('base64url')
  const dialog = `${DIALOG}?` + new URLSearchParams({
    client_id: appId, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPES.join(' '), state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    access_type: 'offline', prompt: 'consent select_account'
  })
  const code = await login.waitForCode('YouTube', state, () => shell.openExternal(dialog))
  const granted = await token({ client_id: appId, client_secret: appSecret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: REDIRECT })
  if (!String(granted.scope).split(' ').includes(UPLOAD_SCOPE)) throw new Error('Nine16 wasn’t allowed to upload. Connect again and tick every box.')
  const response = await request(`${API}/youtube/v3/channels?part=snippet&mine=true`, { headers: { Authorization: `Bearer ${granted.access_token}` } })
  if (!response.ok) throw await problem(response)
  const [channel] = (await response.json()).items || []
  if (!channel) throw new Error(REASONS.youtubeSignupRequired)
  store.set('youtube', { appId, appSecret, token: granted.refresh_token, name: channel.snippet.title })
  return account()
}

/** Uploads a finished MP4 in pieces, picking up where it left off after a dropped connection. */
async function post(file, { title = '', description = '', visibility = 'private' }, onStage, signal) {
  const saved = store.get('youtube')
  if (!saved?.token) throw new Error('Connect YouTube first.')
  title = title.trim()
  if (!title) throw new Error('YouTube needs a title.')
  if (!['public', 'unlisted', 'private'].includes(visibility)) throw new Error('Choose who can see the video.')
  onStage('youtube', 0)

  let access
  try {
    access = (await token({ client_id: saved.appId, client_secret: saved.appSecret, refresh_token: saved.token, grant_type: 'refresh_token' })).access_token
  } catch (error) {
    if (!error.grant) throw error
    disconnect()
    throw Object.assign(new Error('Your YouTube login has expired. Connect again to upload.'), { code: 'login' })
  }

  const handle = await fs.open(file)
  try {
    const { size } = await handle.stat()
    const opened = await request(`${API}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
      method: 'POST', signal,
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' },
      body: JSON.stringify({ snippet: { title, description: description.trim(), categoryId: MUSIC }, status: { privacyStatus: visibility } })
    })
    if (!opened.ok) throw await problem(opened)
    const session = opened.headers.get('location')
    if (!session) throw new Error('YouTube didn’t start the upload. Try again.')

    let offset = 0
    let failures = 0
    let ask = false // After a failure, ask how much arrived before sending more.
    for (;;) {
      if (signal.aborted) throw cancelled()
      const body = ask ? Buffer.alloc(0) : Buffer.alloc(Math.min(PIECE, size - offset))
      if (!ask) await handle.read(body, 0, body.length, offset)
      let response = null
      try {
        response = await request(session, {
          method: 'PUT', signal, body,
          headers: { Authorization: `Bearer ${access}`, 'Content-Range': ask ? `bytes */${size}` : `bytes ${offset}-${offset + body.length - 1}/${size}` }
        })
      } catch (error) {
        if (!error.network) throw error
      }
      if (response?.ok) {
        const { id } = await response.json()
        return { permalink: `https://www.youtube.com/watch?v=${id}` }
      }
      if (response?.status === 308) {
        const next = Number(response.headers.get('range')?.split('-')[1] ?? -1) + 1
        if (next > offset) failures = 0
        offset = next
        ask = false
        onStage('youtube', offset / size)
      } else if (!response || response.status >= 500 || response.status === 429) {
        if (++failures > 5) throw new Error('The upload to YouTube kept failing. Try again, or save the video instead.')
        ask = true
        await wait(RETRY_MS * failures)
      } else {
        throw await problem(response)
      }
    }
  } finally {
    await handle.close()
  }
}

module.exports = { account, savedApp, connect, disconnect, post }
