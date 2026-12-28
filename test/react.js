// Measures how much each look changes because of the sound, not just because time passes.
const {app,BrowserWindow}=require('electron'),fs=require('fs')
app.whenReady().then(async()=>{const win=new BrowserWindow({show:false});await win.loadFile(__dirname+'/looks.html');const b=fs.readFileSync('/tmp/t/beat.f32').toString('base64')
try{const r=await win.webContents.executeJavaScript(`(async()=>{const {analyse,at}=await import('../src/renderer/analysis.js');const {Painter,LOOKS,fontsReady}=await import('../src/renderer/visuals.js');await fontsReady()
const raw=Uint8Array.from(atob(${JSON.stringify(b)}),c=>c.charCodeAt(0));const samples=new Float32Array(raw.buffer);const f=await analyse(samples)
const p=new Painter(108,192,{readable:true});const sc={features:f,samples,start:0,end:14.8,caption:''}
const grab=(l,t)=>{p.draw(l,sc,t,{text:false});return p.ctx.getImageData(0,0,108,192).data.slice()}
const diff=(a,b)=>{let s=0;for(let i=0;i<a.length;i++)if(i%4!==3)s+=Math.abs(a[i]-b[i]);return s/(a.length*.75)}
const out=[];for(const l of LOOKS){const d=[],k=[];let prev=grab(l,0);for(let i=1;i<200;i++){const g=grab(l,i/30);d.push(diff(prev,g));k.push(Math.max(0,f.kick[i]-f.kick[i-1])+Math.max(0,f.level[i]-f.level[i-1])*.5);prev=g}
const hit=d.filter((_,i)=>k[i]>.5),calm=d.filter((_,i)=>k[i]<.02);const m=a=>a.reduce((x,y)=>x+y,0)/Math.max(1,a.length);out.push(l.name.padEnd(11)+' on beat '+m(hit).toFixed(2)+'  between '+m(calm).toFixed(2)+'  x'+(m(hit)/m(calm)).toFixed(1))}
out.push('hits '+[...f.kick].map((v,i)=>v>.6&&f.kick[i-1]<v?(i/30).toFixed(2):0).filter(Boolean).slice(0,16).join(' '));return out.join('\\n')})()`);console.log(r)}catch(e){console.log('ERR',e)};app.quit()})
