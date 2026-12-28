'use strict'
// Swaps in the FFmpeg program for the system being packaged.
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { Arch } = require('electron-builder')

exports.default = async ({ electronPlatformName, arch }) => {
  const folder = path.dirname(require.resolve('ffmpeg-static/package.json'))
  for (const name of ['ffmpeg', 'ffmpeg.exe']) fs.rmSync(path.join(folder, name), { force: true })
  execFileSync(process.execPath, ['install.js'], {
    cwd: folder, stdio: 'inherit',
    env: { ...process.env, npm_config_platform: electronPlatformName, npm_config_arch: Arch[arch] }
  })
}
