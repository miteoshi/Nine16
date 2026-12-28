'use strict'
const { app, net, shell } = require('electron')
const http = require('http')
const crypto = require('crypto')
const fs = require('fs/promises')
const store = require('./store')

const VERSION = 'v26.0'
const test = !app.isPackaged && process.env.NINE16_META
const GRAPH = test || 'https://graph.facebook.com'
const UPLOAD = test || 'https://rupload.facebook.com'
const DIALOG = test || 'https://www.facebook.com'
const PORT = 8917
const REDIRECT = `http://localhost:${PORT}/`
const SCOPES = ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement']
const POLL_MS = test ? 50 : 4000

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function graph(route, { method = 'GET', params = {}, token } = {}) {
  const body = new URLSearchParams(params)
  const url = `${GRAPH}/${VERSION}/${route}` + (method === 'GET' ? `?${body}` : '')
  let response
  try {
    response = await net.fetch(url, {
      method,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: method === 'GET' ? undefined : body
    })
  } catch {
    const error = new Error('Instagram can’t be reached. Check your internet connection.')
    error.network = true
    throw error
  }
  const data = await response.json().catch(() => ({}))
  if (response.ok && !data.error) return data
  const detail = data.error || {}
  if (detail.code === 190) {
    disconnect()
    const error = new Error('Your Instagram login has expired. Connect again to post.')
    error.code = 'login'
    throw error
  }
  throw new Error(detail.error_user_msg || detail.message || `Instagram returned an error (${response.status}).`)
}

function account() {
  const saved = store.get('instagram')
  return saved?.token ? { username: saved.username } : null
}

function savedApp() {
  const saved = store.get('instagram')
  return saved ? { appId: saved.appId } : null
}

/** Keeps the app details, so connecting again is one click. */
function disconnect() {
  const saved = store.get('instagram')
  if (saved) store.set('instagram', { appId: saved.appId, appSecret: saved.appSecret })
}

let cancelLogin = null

function cancelConnect() {
  if (cancelLogin) cancelLogin()
}

function waitForCode(state, onReady) {
  return new Promise((resolve, reject) => {
    const page = (text) => `<!doctype html><meta charset="utf-8"><title>Nine16</title><body style="font:18px system-ui;padding:15vh 10vw;color:#14171a;background:#dfe2e4"><p>${text}</p>`
    const server = http.createServer((request, response) => {
      const url = new URL(request.url, REDIRECT)
      if (url.pathname !== '/' || (!url.searchParams.has('code') && !url.searchParams.has('error'))) {
        response.writeHead(404).end()
        return
      }
      const valid = url.searchParams.get('state') === state
      const code = valid && url.searchParams.get('code')
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' })
      response.end(page(code ? 'Connected. You can close this tab and go back to Nine16.' : 'Instagram wasn’t connected. Go back to Nine16 and try again.'))
      if (code) finish(resolve, code)
      else finish(reject, new Error('Instagram wasn’t connected. Try again and allow every permission.'))
    })
    const timer = setTimeout(() => finish(reject, new Error('The login timed out. Try again.')), 5 * 60 * 1000)
    function finish(settle, value) {
      clearTimeout(timer)
      cancelLogin = null
      server.close()
      server.closeAllConnections?.()
      settle(value)
    }
    cancelLogin = () => {
      const error = new Error('Cancelled')
      error.cancelled = true
      finish(reject, error)
    }
    server.once('error', () => finish(reject, new Error(`Port ${PORT} is in use by another program. Close it and try again.`)))
    server.listen(PORT, '127.0.0.1', onReady)
  })
}

async function connect({ appId, appSecret }) {
  cancelConnect()
  const saved = store.get('instagram') || {}
  appId = String(appId || saved.appId || '').trim()
  appSecret = String(appSecret || (appId === saved.appId && saved.appSecret) || '').trim()
  if (!/^\d{6,}$/.test(appId)) throw new Error('The App ID is a long number. Copy it from your Meta app’s Basic settings.')
  if (!/^[0-9a-f]{20,}$/i.test(appSecret)) throw new Error('Paste the App secret from your Meta app’s Basic settings.')

  const state = crypto.randomBytes(16).toString('hex')
  const dialog = `${DIALOG}/${VERSION}/dialog/oauth?` + new URLSearchParams({
    client_id: appId, redirect_uri: REDIRECT, state, response_type: 'code', scope: SCOPES.join(',')
  })
  const code = await waitForCode(state, () => shell.openExternal(dialog))
  const short = await graph('oauth/access_token', { params: { client_id: appId, client_secret: appSecret, redirect_uri: REDIRECT, code } })
  const long = await graph('oauth/access_token', {
    params: { grant_type: 'fb_exchange_token', client_id: appId, client_secret: appSecret, fb_exchange_token: short.access_token }
  })
  const pages = await graph('me/accounts', {
    token: long.access_token,
    params: { fields: 'name,access_token,instagram_business_account{id,username}', limit: '100' }
  })
  const page = (pages.data || []).find((item) => item.instagram_business_account)
  if (!page) {
    throw new Error('No professional Instagram account was found. Switch your account to Creator or Business, link it to a Facebook Page, and allow that Page when you log in.')
  }
  store.set('instagram', {
    appId, appSecret, token: page.access_token,
    id: page.instagram_business_account.id, username: page.instagram_business_account.username
  })
  return account()
}

/** Uploads a finished MP4 from this computer and publishes it as a Reel. */
async function post(file, { title = '', description = '', nameAudio = false }, onStage, signal) {
  const saved = store.get('instagram')
  if (!saved?.token) throw new Error('Connect Instagram first.')
  const { token, id } = saved
  const stop = () => {
    if (signal.aborted) throw Object.assign(new Error('Cancelled'), { cancelled: true })
  }
  const bytes = await fs.readFile(file)
  if (bytes.length > 300 * 1024 * 1024) throw new Error('This Reel is over Instagram’s 300 MB limit. Trim it and try again.')

  // Reels have no title field, so the title leads the caption.
  const caption = [title.trim(), description.trim()].filter(Boolean).join('\n\n')
  if (caption.length > 2200) throw new Error('The title and description are over Instagram’s 2,200 characters.')
  const params = { media_type: 'REELS', upload_type: 'resumable', share_to_feed: 'true', caption }
  if (nameAudio && title.trim()) params.audio_name = title.trim()

  onStage('upload')
  const container = await graph(`${id}/media`, { method: 'POST', token, params })
  stop()
  await upload(container.id, bytes, token, signal)
  stop()

  onStage('process')
  const deadline = Date.now() + 10 * 60 * 1000
  for (;;) {
    let state = {}
    try {
      state = await graph(container.id, { token, params: { fields: 'status_code,status' } })
    } catch (error) {
      if (!error.network) throw error // A dropped connection is retried on the next check.
    }
    if (state.status_code === 'FINISHED') break
    if (state.status_code === 'ERROR' || state.status_code === 'EXPIRED') throw new Error(`Instagram couldn’t process the video. ${state.status || ''}`.trim())
    if (Date.now() > deadline) throw new Error('Instagram is taking too long to process the video. Try again in a few minutes.')
    await wait(POLL_MS)
    stop()
  }

  onStage('publish')
  let mediaId = null
  try {
    mediaId = (await graph(`${id}/media_publish`, { method: 'POST', token, params: { creation_id: container.id } })).id
  } catch (error) {
    // Never publish twice: if the answer was lost, ask whether it went through.
    if (!error.network) throw error
    await wait(POLL_MS)
    const state = await graph(container.id, { token, params: { fields: 'status_code' } }).catch(() => ({}))
    if (state.status_code !== 'PUBLISHED') throw new Error('The connection dropped while publishing. Check your Instagram profile before you try again.')
  }
  const media = mediaId ? await graph(mediaId, { token, params: { fields: 'permalink' } }).catch(() => ({})) : {}
  return { permalink: media.permalink || `https://www.instagram.com/${saved.username}/` }
}

async function upload(containerId, bytes, token, signal) {
  let offset = 0
  let failure
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) {
      await wait(POLL_MS / 2)
      const state = await graph(containerId, { token, params: { fields: 'video_status' } }).catch(() => ({}))
      const phase = state.video_status?.uploading_phase
      if (phase?.status === 'complete') return
      offset = Math.min(Number(phase?.bytes_transferred) || 0, bytes.length - 1)
    }
    try {
      const response = await net.fetch(`${UPLOAD}/ig-api-upload/${VERSION}/${containerId}`, {
        method: 'POST', signal, body: bytes.subarray(offset),
        headers: { Authorization: `OAuth ${token}`, offset: String(offset), file_size: String(bytes.length), 'Content-Type': 'application/octet-stream' }
      })
      const data = await response.json().catch(() => ({}))
      if (response.ok && data.success !== false && !data.debug_info) return
      failure = data.debug_info?.message || data.error?.message || `error ${response.status}`
      if (data.debug_info?.retriable === false) break
    } catch (error) {
      if (signal.aborted) throw Object.assign(new Error('Cancelled'), { cancelled: true })
      failure = 'the connection dropped'
    }
  }
  throw new Error(`The upload to Instagram failed: ${failure}. Try again, or save the video instead.`)
}

module.exports = { account, savedApp, connect, cancelConnect, disconnect, post }
