import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {chatFiles,excerpt,analyze} from '../local_generation_studio/web/chat-media.mjs';
const file=name=>({file:{name,size:1024}});

test('chat tags follow attachment type and retain notes through renumbering',()=>{
  const items=chatFiles([file('a.png'),file('b.webm'),file('x.mp3'),{...file('d.jpg'),description:'blue sky'}]);
  assert.deepEqual(items.map(f=>f.tag),['@Image-1','@Video-1','@Audio-1','@Image-2']);
  assert.equal(chatFiles(items.slice(1))[2].description,'blue sky');
  assert.equal(chatFiles(items.slice(1))[2].tag,'@Image-1');
  assert.throws(()=>chatFiles(new Array(9).fill(file('a.wav'))));
  assert.throws(()=>chatFiles([file('other.bin')]));
});
test('labels-only leaves file bodies untouched even with a compatible model',async()=>{
  const files=chatFiles([file('a.png'),file('b.webm'),file('x.mp3')]);
  const data=await analyze(files,{vision:true,audio:true},{visual:false,sound:'off',videoAudio:true});
  assert.deepEqual(data.attachments,[]);
  assert.ok(!data.transcribe&&!data.classify);
  assert.ok(!data.refs.some(r=>r.file));
  assert.equal(data.refs[2].tag,'@Audio-1');
});
test('silent excerpt is bounded, mono 16k PCM, with explicit start and no signal',()=>{
  const silent={length:80000,sampleRate:16000,numberOfChannels:1,duration:5,getChannelData:()=>new Float32Array(80000)};
  const {audio,analysis}=excerpt(silent,2,30);
  const wav=Buffer.from(audio.split(',')[1],'base64');
  assert.equal(wav.length,44+3*32000);
  assert.equal(wav.toString('ascii',0,4),'RIFF');
  assert.equal(wav.readUInt32LE(24),16000);
  assert.equal(wav.readUInt16LE(22),1);
  assert.deepEqual(analysis.levelsDbfsPerSecond,[-96,-96,-96]);
  assert.equal(analysis.startSeconds,2);
  assert.throws(()=>excerpt(silent,6,30));
});
