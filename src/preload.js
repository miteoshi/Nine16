'use strict'
const { contextBridge, ipcRenderer, webUtils } = require('electron')

const names = [
  'sources', 'open-screen-settings', 'choose-source', 'mic-access', 'camera-access', 'capturing', 'record-start', 'record-chunk', 'record-stop', 'record-abort',
  'open-audio', 'drop-audio', 'gif-key', 'gif-set-key', 'gif-search', 'gif-add', 'gif-file',
  'export-start', 'export-frame', 'export-finish', 'export-cancel', 'show-file',
  'ig-account', 'ig-connect', 'ig-disconnect', 'yt-account', 'yt-connect', 'yt-disconnect', 'cancel-connect', 'open-link', 'toggle-theme'
]
const api = {}
for (const name of names) {
  api[name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase())] = (...args) => ipcRenderer.invoke(name, ...args)
}
for (const channel of ['stop-requested', 'progress', 'stage']) {
  api['on' + channel.replace(/(^|-)(\w)/g, (_, dash, letter) => letter.toUpperCase())] = (listener) => ipcRenderer.on(channel, (event, value) => listener(value))
}
api.pathOf = (file) => webUtils.getPathForFile(file)
api.platform = process.platform
contextBridge.exposeInMainWorld('bridge', api)
