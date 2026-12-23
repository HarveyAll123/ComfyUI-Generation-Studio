import test from 'node:test';
import assert from 'node:assert/strict';

// Supply just the desktop event bridge. No file, GPU or real notification is used.
const messages=[];
const clicks=[];
globalThis.location=new URL('http://127.0.0.1:8000/?desktop=1');
globalThis.window=new EventTarget();
window.parent=window;
window.focus=()=>{};
window.chrome={webview:{postMessage(message){
  if(message==='studio:ready-support')window.dispatchEvent(new Event('studio-ready-supported'));
  else messages.push(message);
}}};
const noMedia=()=>{throw Error('Unexpected media access')};
globalThis.document={querySelectorAll:()=>[],createElement:noMedia};
const {completionNotices}=await import('../local_generation_studio/web/notifications.mjs');
const notices=completionNotices((record,hidden)=>clicks.push([record.id,hidden]));
const ready=token=>window.dispatchEvent(new CustomEvent('studio-ready-click',{detail:token}));
const secret={id:'private',kind:'video',file:{filename:'private-filename.mp4'},prompt:'do not share'};

test('A covered result sends only a random token and type. A click preserves the cover.',async()=>{
  await notices.complete(secret,new Proxy({},{get:noMedia}),true);
  const msg=messages.at(-1);
  assert.match(msg,/^studio:ready:[a-f0-9-]{36}:video:$/);
  ready('wrong');
  assert.equal(clicks.length,0);
  ready(msg.split(':')[2]);
  ready(msg.split(':')[2]);
  assert.deepEqual(clicks,[['private',true]]);
  assert.equal(messages.at(-1),'studio:clear-ready');
});

test('A stalled preview cannot hold a minimized notification or send a late duplicate',async()=>{
  const start=Date.now,media=Object.assign(new EventTarget(),{tagName:'VIDEO',preload:'metadata',readyState:0,isConnected:true});
  const before=messages.length;
  try{
    const time=start();
    Date.now=()=>time;
    const result=notices.complete(secret,media,false);
    Date.now=()=>time+3000;
    window.dispatchEvent(new Event('studio-background-tick'));
    await result;
    assert.equal(messages.length,before+1);
    assert.match(messages.at(-1),/^studio:ready:[a-f0-9-]{36}:video:$/);
    assert.equal(media.preload,'metadata');
    media.dispatchEvent(new Event('loadeddata'));
    window.dispatchEvent(new Event('studio-background-tick'));
    assert.equal(messages.length,before+1);
  }finally{Date.now=start;notices.clear()}
});
test('Hiding a pending thumbnail cancels it and ignores old notifications',async()=>{
  const before=messages.length, media=new EventTarget();
  media.tagName='VIDEO';
  const task=notices.complete(secret,media,false);
  notices.clear();
  media.dispatchEvent(new Event('loadeddata'));
  await task;
  assert.equal(messages.length,before);
  await notices.complete(secret,null,true);
  const token=messages.at(-1).split(':')[2];
  await notices.complete({id:'new',kind:'image'},null,true);
  ready(token);
  assert.equal(clicks.length,1);
  assert.match(messages.at(-1),/^studio:ready:[a-f0-9-]{36}:image:$/);
  notices.clear();
});
test('Visible completions use only a small JPEG, then clear on privacy change',async()=>{
  const jpeg='/9j/abc';
  let draw=0;
  document.createElement=tag=>{
    assert.equal(tag,'canvas');
    return {getContext:()=>({drawImage(){draw++}}),toDataURL(){return 'data:image/jpeg;base64,'+jpeg}};
  };
  const media=Object.assign(new EventTarget(),{tagName:'IMG',isConnected:true,complete:true,naturalWidth:90,naturalHeight:50});
  await notices.complete({id:'public',kind:'image'},media,false);
  assert.equal(draw,1);
  assert.equal(messages.at(-1).split(':')[4],jpeg);
  notices.clear();
  assert.equal(messages.at(-1),'studio:clear-ready');
});
