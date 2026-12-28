// The packaged app: import audio, save a video, quit cleanly.
// NINE16_APP is the program to test and NINE16_TRACK the audio to use.
const {_electron}=require('playwright-core'),fs=require('fs'),path=require('path'),os=require('os')
const exe=process.env.NINE16_APP||path.join(__dirname,'../dist/linux-unpacked/nine16'),track=process.env.NINE16_TRACK||'/tmp/t/130 Silent Voice.wav'
;(async()=>{const env={...process.env};delete env.NODE_OPTIONS
if(process.platform==='linux'){const HOME='/tmp/t/home 4 ü';fs.mkdirSync(HOME+'/.config',{recursive:true});Object.assign(env,{HOME,XDG_CONFIG_HOME:HOME+'/.config',TMPDIR:HOME})}
const app=await _electron.launch({executablePath:exe,args:process.platform==='linux'?['--no-sandbox','--enable-unsafe-swiftshader']:['--enable-unsafe-swiftshader'],env});const p=await app.firstWindow();const errors=[];p.on('pageerror',e=>errors.push(e.message))
const{packaged,downloads}=await app.evaluate(({app})=>({packaged:app.isPackaged,downloads:app.getPath('downloads')}));if(!packaged)throw new Error('Not the packaged app')
await app.evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]})},track)
await p.click('#tab-audio');await p.click('#open-audio');await p.waitForFunction(()=>document.body.dataset.phase==='edit',null,{timeout:60000});await p.fill('#end-time','1.5');await p.press('#end-time','Enter');await p.click('[data-group=reactive]');await p.click('[data-look=r-glass]')
const before=new Set(fs.readdirSync(downloads));await p.click('#save');await p.waitForFunction(()=>/Saved|failed|couldn/.test(document.getElementById('message').textContent),null,{timeout:300000})
const file=fs.readdirSync(downloads).find(f=>f.endsWith('.mp4')&&!before.has(f));if(!file)throw new Error('No video: '+await p.textContent('#message'))
const size=fs.statSync(path.join(downloads,file)).size;console.log(os.platform(),os.arch(),os.release(),file,size,'bytes');if(size<20000)throw new Error('The video is too small');if(errors.length)throw new Error(errors.join())
await app.close();console.log('PASSED');process.exit()})().catch(e=>{console.log(e);process.exit(1)})
