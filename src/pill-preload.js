'use strict'
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('pill', { stop: () => ipcRenderer.send('pill-stop') })
