const assert=require('node:assert/strict');
const origin='https://192.168.1.22:8643';
const parts=[];
let click,saved;
global.location={origin,href:origin+'/'};
global.document={addEventListener(type,fn){if(type==='click')click=fn}};
global.window={fetch(){throw Error('Unmocked network')},StudioAndroid:{
  save(url){saved=url},
  chunk(id,data){parts.push(Buffer.from(data,'base64'));return true},
  submit(id,path,mime,body){
    window.__studioReply(id,200,JSON.stringify({id,path,mime,body}));
  }
}};
require('../assets/bridge.js');
(async()=>{
  const send=(path,mime,body)=>window.fetch(path,{method:'POST',headers:{'Content-Type':mime},body});
  const data=Buffer.alloc(408003,219);
  const up=await send('/upload','image/png',new Blob([data]));
  assert.equal((await up.json()).path,'/upload');
  assert.deepEqual(Buffer.concat(parts),data);
  for(const mime of ['video/mp4','audio/wav','audio/x-wav','audio/wave','audio/vnd.wave']){
    parts.length=0;
    const response=await send('/upload',mime,new Blob([data]));
    assert.equal((await response.json()).mime,mime.startsWith('audio/')?'audio/wav':mime);
    assert.deepEqual(Buffer.concat(parts),data);
  }
  await assert.rejects(send('/upload','image/png',new Blob([])));
  const msg=JSON.stringify({op:'state'});
  assert.equal((await (await send('/phone','application/json',msg)).json()).body,msg);
  await assert.rejects(send('/unexpected','application/json',msg));
  await assert.rejects(send('https://other.invalid/phone','application/json',msg));
  for(const suffix of ['small','download']){
    const href=origin+'/result/abcdef1234567890abcdef12?'+suffix+'=1';
    click({target:{closest(){return {href}}},preventDefault(){}});
    assert.equal(saved,href);
  }
  console.log('Native bridge tests passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
