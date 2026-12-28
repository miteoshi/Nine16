// Stands in for Meta and GIPHY.
const http=require('http'),fs=require('fs')
module.exports=(gif)=>new Promise(done=>{
  const log=[],state={fail:0,polls:0,code190:false};let base
  const s=http.createServer((q,r)=>{const chunks=[];q.on('data',c=>chunks.push(c));q.on('end',()=>{const u=new URL(q.url,'http://x'),body=Buffer.concat(chunks)
    const json=(o,c=200)=>{r.writeHead(c,{'content-type':'application/json'});r.end(JSON.stringify(o))}
    const form=()=>Object.fromEntries(new URLSearchParams(body.toString()))
    log.push({m:q.method,p:u.pathname,q:Object.fromEntries(u.searchParams),h:q.headers,len:body.length,form:body.length<5000?form():null})
    if(u.pathname.startsWith('/v1/gifs/'))return u.searchParams.get('api_key').startsWith('bad')?json({},401):json({data:[{id:'1',title:'Party',images:{fixed_width:{url:'data:image/gif;base64,'+fs.readFileSync(gif).toString('base64')},original:{url:base+'/g.gif'}}}]})
    if(u.pathname==='/g.gif'){r.writeHead(200);return r.end(fs.readFileSync(gif))}
    if(u.pathname.endsWith('/dialog/oauth'))return json({})
    if(u.pathname.endsWith('/oauth/access_token'))return json({access_token:u.searchParams.get('grant_type')?'LONG':'SHORT',expires_in:1})
    if(u.pathname.endsWith('/me/accounts'))return json({data:[{name:'No IG',access_token:'x'},{name:'P',access_token:'PAGE',instagram_business_account:{id:'178',username:'prod.yush'}}]})
    if(state.code190)return json({error:{code:190,message:'expired'}},400)
    if(u.pathname.endsWith('/178/media'))return json({id:'C1',uri:'x'})
    if(u.pathname.includes('/ig-api-upload/')){if(state.fail-->0){return json({debug_info:{retriable:true,type:'x',message:'blip'}},500)}state.file=body;return json({success:true})}
    if(u.pathname.endsWith('/C1')){if((u.searchParams.get('fields')||'').includes('video_status'))return json({video_status:{uploading_phase:{status:'in_progress',bytes_transferred:0}}});return json({status_code:++state.polls<3?'IN_PROGRESS':'FINISHED'})}
    if(u.pathname.endsWith('/178/media_publish'))return json({id:'M1'})
    if(u.pathname.endsWith('/M1'))return json({permalink:'https://www.instagram.com/reel/abc/'})
    json({},404)})})
  s.listen(0,'127.0.0.1',()=>{base='http://127.0.0.1:'+s.address().port;done({base,log,state,close:()=>s.close()})})
})
