// No access to an OS clipboard, app or local files. Exercise the actual event handlers.
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {bindMedia,installClipboard} from '../local_generation_studio/web/media-clipboard.mjs';
import {File} from 'node:buffer';
import {webcrypto} from 'node:crypto';

class Card extends EventTarget{
  tabIndex=-1;
  dataset={};
  setAttribute(){}
  closest(){return null}
  focus(){document.activeElement=this}
}
class Clipboard{
  data=new Map();
  files=[];
  items=[];
  setData(k,v){this.data.set(k,v)}
  getData(k){return this.data.get(k)||''}
}
function fire(type,data){
  const event=new Event(type,{cancelable:true});
  event.clipboardData=data;
  document.dispatchEvent(event);
  return event.defaultPrevented;
}
function setup(t){
  const doc=new EventTarget(),pasted=[],messages=[];
  doc.getSelection=()=>({isCollapsed:true});
  const globals={document:doc,location:{origin:'https://studio.invalid'},File,crypto:webcrypto,
    fetch:async()=>{throw Error('Unexpected fetch')}};
  let dispose;
  t.after(()=>dispose?.());
  for(const [k,v] of Object.entries(globals)){
    const previous=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{value:v,writable:true,configurable:true});
    t.after(()=>previous?Object.defineProperty(globalThis,k,previous):delete globalThis[k]);
  }
  dispose=installClipboard({paste:files=>pasted.push(files),toast:text=>messages.push(text)});

  return {pasted,messages};
}
const file=(name,type)=>new File(['bytes'],name,{type});
const nextTick=()=>new Promise(resolve=>setImmediate(resolve));

test('card focus, in-app copy and cut use the current marker only',async t=>{
  const {pasted}=setup(t),clip=new Clipboard();
  const original=file('private.mov','video/quicktime');
  let removed=0;
  const card=bindMedia(new Card(),{file:original},()=>removed++);
  assert.equal(card.tabIndex,0);
  assert.equal(fire('copy',clip),false);
  card.dispatchEvent(new Event('click'));
  assert.equal(fire('copy',clip),true);
  assert.equal(removed,0);
  assert.ok(!clip.getData('text/plain').includes(original.name));
  assert.equal(fire('paste',clip),true);
  await nextTick();
  assert.deepEqual(pasted,[[original]]);
  clip.setData('text/plain','Text from another app');
  assert.equal(fire('paste',clip),false);
  assert.equal(fire('cut',clip),true);
  assert.equal(removed,1);
  assert.equal(fire('paste',clip),true);
  await nextTick();
  assert.deepEqual(pasted,[[original],[original]]);
  bindMedia(card,{file:original});
  assert.equal(fire('cut',clip),false);
  assert.equal(removed,1);
  document.getSelection=()=>({isCollapsed:false});
  assert.equal(fire('copy',clip),false);
});

test('operating system screenshots, videos and sound files retain data and receive valid names',async t=>{
  const {pasted,messages}=setup(t),clip=new Clipboard();
  clip.files=[file('','image/png'),file('clip','video/webm'),file('take.wav','')];
  assert.equal(fire('paste',clip),true);
  assert.deepEqual(pasted[0].map(f=>f.name),['Pasted media.png','clip.webm','take.wav']);
  assert.equal(await pasted[0][0].text(),'bytes');
  clip.files=[];
  clip.items=[{kind:'file',getAsFile:()=>file('','audio/mpeg')}];
  assert.equal(fire('paste',clip),true);
  assert.equal(pasted[1][0].name,'Pasted media.mp3');
  clip.files=[file('notes.pdf','application/pdf')];
  fire('paste',clip);
  assert.match(messages.at(-1),/supported/);
  assert.equal(pasted.length,2);
});

test('restored input/output media are resolved only during explicit paste and only via local view',async t=>{
  const {pasted,messages}=setup(t),clip=new Clipboard(),requests=[];
  const card=bindMedia(new Card(),{url:'/api/view?filename=rain.flac&type=output',name:'rain.flac'});
  card.focus();
  globalThis.fetch=async (url,options)=>{
    requests.push([url,options.redirect]);
    return {ok:true,blob:async()=>file('','audio/flac')};
  };
  assert.equal(fire('copy',clip),true);
  assert.equal(requests.length,0);
  assert.equal(fire('paste',clip),true);
  await nextTick();
  assert.deepEqual(requests,[['/api/view?filename=rain.flac&type=output','error']]);
  assert.equal(pasted[0][0].name,'rain.flac');
  bindMedia(card,{url:'https://example.invalid/api/view?filename=photo.png&type=input'});
  assert.equal(fire('copy',clip),false);
  assert.match(messages.at(-1),/unavailable/);
  assert.equal(requests.length,1);
});

test('failed clipboard writes do not remove attachments, and files cannot be supplied by text',t=>{
  const {pasted}=setup(t),clip=new Clipboard();
  let removed=false;
  bindMedia(new Card(),{file:file('x.jpg','image/jpeg')},()=>{removed=true}).focus();
  for(const value of ['normal text','/api/view?filename=photo.png&type=input','https://example.invalid/a.png']){
    clip.setData('text/plain',value);
    assert.equal(fire('paste',clip),false);
  }
  assert.equal(pasted.length,0);
  clip.setData=()=>{throw Error('blocked')};
  assert.equal(fire('cut',clip),false);
  assert.equal(removed,false);
});
