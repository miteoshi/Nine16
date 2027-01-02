const {app,BrowserWindow}=require('electron'),fs=require('fs')
const [,,out,times,ids,w]=process.argv.filter(a=>!a.startsWith('--'))
app.whenReady().then(async()=>{const win=new BrowserWindow({show:false});win.webContents.on('console-message',e=>console.log('page:',e.message))
await win.loadFile(__dirname+'/looks.html');const b=fs.readFileSync('/tmp/t/beat.f32').toString('base64')
try{const r=await win.webContents.executeJavaScript(`window.wide=${process.env.WIDE?1:0};sheet(${JSON.stringify(b)},[${times}],${ids&&ids!=='all'?JSON.stringify(ids.split(',')):'null'},${w||270})`);console.log('analysis ms',r.ta);fs.writeFileSync(out,Buffer.from(r.url.split(',')[1],'base64'))}catch(e){console.log('ERR',e)}
app.quit()})
