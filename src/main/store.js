'use strict'
const { app, safeStorage } = require('electron')
const fs = require('fs')
const path = require('path')

const file = () => path.join(app.getPath('userData'), 'settings.json')
const SECRET = new Set(['instagram', 'youtube', 'giphyKey'])

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8'))
  } catch {
    return {}
  }
}

function get(key) {
  const value = readAll()[key]
  if (value === undefined || !SECRET.has(key)) return value
  try {
    return JSON.parse(safeStorage.decryptString(Buffer.from(value, 'base64')))
  } catch {
    return undefined // Written under another account or keychain: ask again.
  }
}

function set(key, value) {
  const all = readAll()
  if (value === undefined) {
    delete all[key]
  } else if (SECRET.has(key)) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer’s secure storage is not available, so the login can’t be saved.')
    all[key] = safeStorage.encryptString(JSON.stringify(value)).toString('base64')
  } else {
    all[key] = value
  }
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  const temp = file() + '.tmp'
  fs.writeFileSync(temp, JSON.stringify(all, null, 2))
  fs.renameSync(temp, file())
}

module.exports = { get, set }
