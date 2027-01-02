'use strict'
// Browser login shared by Instagram and YouTube: waits on this computer for the
// one-time code the browser brings back.
const http = require('http')

const PORT = 8917
const page = (text) => `<!doctype html><meta charset="utf-8"><title>Nine16</title><body style="font:18px system-ui;padding:15vh 10vw;color:#14171a;background:#dfe2e4"><p>${text}</p>`

let stop = null

function cancel() {
  if (stop) stop()
}

function waitForCode(name, state, onReady) {
  cancel()
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const url = new URL(request.url, `http://127.0.0.1:${PORT}`)
      if (url.pathname !== '/' || (!url.searchParams.has('code') && !url.searchParams.has('error'))) {
        response.writeHead(404).end()
        return
      }
      const valid = url.searchParams.get('state') === state
      const code = valid && url.searchParams.get('code')
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' })
      response.end(page(code ? 'Connected. You can close this tab and go back to Nine16.' : `${name} wasn’t connected. Go back to Nine16 and try again.`))
      if (code) finish(resolve, code)
      else finish(reject, new Error(`${name} wasn’t connected. Try again and allow every permission.`))
    })
    const timer = setTimeout(() => finish(reject, new Error('The login timed out. Try again.')), 5 * 60 * 1000)
    function finish(settle, value) {
      clearTimeout(timer)
      stop = null
      server.close()
      server.closeAllConnections?.()
      settle(value)
    }
    stop = () => finish(reject, Object.assign(new Error('Cancelled'), { cancelled: true }))
    server.once('error', () => finish(reject, new Error(`Port ${PORT} is in use by another program. Close it and try again.`)))
    server.listen(PORT, '127.0.0.1', onReady)
  })
}

module.exports = { PORT, waitForCode, cancel }
