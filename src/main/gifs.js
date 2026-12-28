'use strict'
const { net, app } = require('electron')
const fs = require('fs/promises')
const path = require('path')
const store = require('./store')

const API = (!app.isPackaged && process.env.NINE16_GIPHY) || 'https://api.giphy.com'
const MAX_BYTES = 30 * 1024 * 1024

async function search(query) {
  const key = store.get('giphyKey')
  if (!key) throw new Error('Add your GIPHY key first.')
  const params = new URLSearchParams({ api_key: key, limit: '24', rating: 'pg-13' })
  if (query) params.set('q', query)
  let response
  try {
    response = await net.fetch(`${API}/v1/gifs/${query ? 'search' : 'trending'}?${params}`)
  } catch {
    throw new Error('GIPHY can’t be reached. Check your internet connection.')
  }
  if (response.status === 401 || response.status === 403) {
    store.set('giphyKey', undefined)
    const error = new Error('GIPHY didn’t accept that key. Check it and paste it again.')
    error.code = 'key'
    throw error
  }
  if (response.status === 429) throw new Error('GIPHY’s hourly limit is used up. Try again later, or choose a GIF file.')
  if (!response.ok) throw new Error(`GIPHY returned an error (${response.status}). Try again.`)
  const { data } = await response.json()
  return data
    .filter((gif) => gif.images?.fixed_width?.url && gif.images?.original?.url)
    .map((gif) => ({ id: gif.id, title: gif.title || 'GIF', thumb: gif.images.fixed_width.url, url: (gif.images.downsized_large?.url || gif.images.original.url) }))
}

async function download(url, dir) {
  const { protocol, hostname } = new URL(url)
  const allowed = hostname === 'giphy.com' || hostname.endsWith('.giphy.com')
  if (app.isPackaged && !(protocol === 'https:' && allowed)) throw new Error('That GIF can’t be downloaded.')
  const response = await net.fetch(url)
  if (!response.ok) throw new Error('That GIF couldn’t be downloaded. Pick another one.')
  return save(Buffer.from(await response.arrayBuffer()), dir)
}

async function fromFile(file, dir) {
  if ((await fs.stat(file)).size > MAX_BYTES) throw new Error('That GIF is over 30 MB. Choose a smaller one.')
  return save(await fs.readFile(file), dir)
}

async function save(bytes, dir) {
  if (bytes.length > MAX_BYTES) throw new Error('That GIF is over 30 MB. Choose a smaller one.')
  if (bytes.length < 10 || bytes.toString('latin1', 0, 4) !== 'GIF8') throw new Error('That file isn’t a GIF.')
  const file = path.join(dir, `gif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.gif`)
  await fs.writeFile(file, bytes)
  return { file, width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
}

module.exports = { search, download, fromFile }
