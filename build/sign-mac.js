'use strict'
// Apple silicon only runs signed apps. This adds a local signature, which is
// free and needs no Apple account.
const { execFileSync } = require('child_process')
const path = require('path')

exports.default = async ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== 'darwin') return
  const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`)
  if (process.platform === 'darwin') execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  else execFileSync(process.env.RCODESIGN || 'rcodesign', ['sign', app], { stdio: 'inherit' })
}
