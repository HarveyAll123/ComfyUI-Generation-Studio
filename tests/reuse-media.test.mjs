import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreMedia} from '../local_generation_studio/web/reuse-media.mjs';
import {displayTags} from '../local_generation_studio/web/graph.mjs';

const image={name:'Sunset 🌄.PNG',path:'H3_Studio/Sunset __ (2).PNG',type:'image',width:960,height:640};
const clip={path:'H3_Studio/clip.mp4',type:'video',width:1280,height:720,duration:3.5,sound:true};
const audio={path:'H3_Studio/tune.wav',type:'audio',duration:5};
function mockMedia(t,respond){
  const old=globalThis.document;
  globalThis.document={createElement(tag){
    return {
      set src(value){queueMicrotask(()=>respond(this,tag,value))},
      removeAttribute(){},load(){}
    };
  }};
  t.after(()=>{if(old===undefined)delete globalThis.document;else globalThis.document=old});
}

test('Stored metadata uses one local HEAD per input with distinct objects for repeated slots',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    calls.push({url,opts});return new Response(null,{status:200});
  });
  const draft={refs:[{...image,nickname:'sunset'},clip,audio],first:image,last:image,
    guides:[{...image,index:32},{...image,index:96}]};
  const old=structuredClone(draft);
  const result=await restoreMedia(draft);
  assert.deepEqual(old,draft);
  assert.equal(calls.length,3);
  for(const {url,opts} of calls){
    assert.equal(opts.method,'HEAD');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.cache,'no-store');
    assert.match(url,/^\/api\/view\?/);
    const params=new URLSearchParams(url.split('?')[1]);
    assert.equal(params.get('type'),'input');
    assert.equal(params.get('subfolder'),'H3_Studio');
  }
  const [source,video,sound]=result.refs;
  assert.equal(source.file.name,image.name);
  assert.equal(source.nickname,'sunset');
  assert.equal(video.file.name,'clip.mp4');
  assert.equal(video.sound,true);
  assert.equal(sound.duration,5);
  assert.deepEqual(result.refs.map(f=>f.path),draft.refs.map(f=>f.path));
  assert.equal(result.first.url,source.url);
  assert.notEqual(result.first,result.last);
  assert.notEqual(result.first.file,result.guides[0].file);
  assert.deepEqual(result.guides.map(f=>f.index),[32,96]);
});

test('If HEAD is unavailable, request just one byte and cancel the stream',async t=>{
  let cancelled=false;
  const methods=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    methods.push(opts.method||'GET');
    if(opts.method==='HEAD')return new Response(null,{status:405});
    assert.equal(opts.headers.Range,'bytes=0-0');
    return {ok:true,body:{cancel(){cancelled=true}}};
  });
  const {first}=await restoreMedia({first:image});
  assert.equal(first.path,image.path);
  assert.deepEqual(methods,['HEAD','GET']);
  assert(cancelled);
});

test('Missing media keeps numbering, names, clip sound and guide positions until replacement',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.includes('clip.mp4'))throw Error('Offline');
    return new Response(null,{status:url.includes('live.png')?200:404});
  });
  const draft={refs:[image,{...image,path:'H3_Studio/live.png'},clip,audio],
    first:image,guides:[{...image,index:42}]};
  const result=await restoreMedia(draft);
  assert.deepEqual([...displayTags({...result,model:'h3'}).values()],
    [['@Image-1'],['@Image-2'],['@Video-1','@Audio-1'],['@Audio-2']]);
  assert.equal(result.refs[1].path,'H3_Studio/live.png');
  for(const item of [result.refs[0],...result.refs.slice(2),result.first,...result.guides]){
    assert(item.missing);
    assert(!item.path&&!item.url);
  }
  assert.equal(result.first.file.name,image.name);
  assert.equal(result.guides[0].index,42);
  assert.equal(result.last,null);
});

test('Only flat Studio input names of the right media type may be probed',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected fetch')});
  const paths=['https://example.org/input.jpg','other/input.jpg','H3_Studio/sub/file.png','H3_Studio/../x.jpg',
    'H3_Studio/..\\x.png','H3_Studio/%2fprivate.jpg','H3_Studio/x.png?type=output',
    'H3_Studio/a.jpg [output]','H3_Studio/clip.mp4','H3_Studio/png','H3_Studio/a.svg'];
  const {refs}=await restoreMedia({refs:paths.map(path=>({...image,path}))});
  assert.equal(fetch.mock.callCount(),0);
  assert(refs.every(f=>f.missing&&!f.path&&!f.url));
});

test('Legacy inputs use detached metadata readers only when explicitly restored',async t=>{
  const reads=[];
  mockMedia(t,(element,tag,url)=>{
    reads.push(tag);
    if(url.includes('gone.png'))return element.onerror();
    if(tag==='img'){
      element.naturalWidth=800;element.naturalHeight=600;
      return element.onload();
    }
    assert.equal(element.preload,'metadata');
    element.duration=4.2;
    if(tag==='video'){element.videoWidth=640;element.videoHeight=480}
    element.onloadedmetadata();
  });
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected probe')});
  const {refs,first,last}=await restoreMedia({refs:[{type:'video',path:clip.path,sound:true},
    {type:'audio',path:audio.path}],first:{type:'image',path:image.path},last:{type:'image',path:'H3_Studio/gone.png'}});
  assert.deepEqual(reads,['video','audio','img','img']);
  assert.deepEqual([first.width,first.height],[800,600]);
  assert.deepEqual([refs[0].width,refs[0].height,refs[0].duration,refs[0].sound],[640,480,4.2,true]);
  assert.equal(refs[1].duration,4.2);
  assert.equal(last.missing,true);
  assert.equal(fetch.mock.callCount(),0);
});
