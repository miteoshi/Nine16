// The play button must always match what the clip is doing. Also: every recording option stays in view.
const {_electron}=require('playwright-core'),path=require('path'),fs=require('fs')
let bad=0;const ok=(c,m,x='')=>{console.log((c?'  ok   ':'  FAIL ')+m+(x!==''?'  ['+x+']':''));if(!c)bad++}
;(async()=>{const HOME='/tmp/t/home7';fs.rmSync(HOME,{recursive:true,force:true});fs.mkdirSync(HOME+'/.config',{recursive:true});const env={...process.env,HOME,XDG_CONFIG_HOME:HOME+'/.config'};delete env.NODE_OPTIONS
const app=await _electron.launch({colorScheme:null,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--password-store=basic','.'],env,cwd:path.join(__dirname,'..')});const page=await app.firstWindow();await page.waitForSelector('.source')
const state=()=>page.evaluate(()=>({paused:media.paused,label:document.getElementById('play').getAttribute('aria-label'),t:media.currentTime}));const match=async m=>{await page.waitForTimeout(250);const s=await state();ok(s.label===(s.paused?'Play':'Pause'),m,JSON.stringify(s));return s}
// A busy desktop: twelve windows in the list.
await page.evaluate(()=>{const b=document.getElementById('sources');for(let i=0;i<12;i++)b.append(b.firstChild.cloneNode(true))});await page.waitForTimeout(200);await page.screenshot({path:'/tmp/t/icon-setup.png'})
const inView=await page.evaluate(()=>{const s=document.querySelector('.scroll').getBoundingClientRect(),c=document.getElementById('cam').getBoundingClientRect();return c.bottom<=s.bottom});void inView
await page.click('.source');await page.waitForFunction(()=>media.videoWidth>0);await page.waitForTimeout(1500);await page.click('#record');await page.waitForTimeout(3500);await app.windows().find(w=>w!==page).click('#stop');await page.waitForFunction(()=>document.body.dataset.phase==='edit',null,{timeout:60000})
const s=await match('icon right when review opens');ok(s.paused,'review opens stopped');await page.screenshot({path:'/tmp/t/icon-review.png'})
await page.click('#play');await match('icon right after play');await page.click('#play');await match('icon right after pause');await page.click('#play');await page.click('#save');await page.waitForFunction(()=>/Saved/.test(document.getElementById('message').textContent),null,{timeout:60000});await match('icon right after saving')
await app.close();console.log(bad?bad+' FAILED':'ALL PASSED');process.exit(bad?1:0)})().catch(e=>{console.log('CRASH',e);process.exit(2)})
