'use strict'
const began = Date.now()
const time = document.getElementById('time')
setInterval(() => {
  const seconds = Math.floor((Date.now() - began) / 1000)
  time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}, 250)
document.getElementById('stop').addEventListener('click', (event) => {
  event.target.disabled = true
  window.pill.stop()
})
