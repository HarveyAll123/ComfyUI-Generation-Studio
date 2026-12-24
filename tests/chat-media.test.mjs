import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {chatFiles,excerpt,analyze,automaticAnalysis,videoFrameCounts} from '../local_generation_studio/web/chat-media.mjs';
const file=name=>({file:{name,size:1024}});

test('chat tags follow attachment type and retain notes through renumbering',()=>{
  const items=chatFiles([file('a.png'),file('b.webm'),file('x.mp3'),{...file('d.jpg'),description:'blue sky'}]);
  assert.deepEqual(items.map(f=>f.tag),['@Image-1','@Video-1','@Audio-1','@Image-2']);
  assert.equal(chatFiles(items.slice(1))[2].description,'blue sky');
  assert.equal(chatFiles(items.slice(1))[2].tag,'@Image-1');
  assert.throws(()=>chatFiles(new Array(9).fill(file('a.wav'))));
  assert.throws(()=>chatFiles([file('other.bin')]));
});
test('automatic analysis chooses local native audio, both tools, single tools or level fallback per turn',()=>{
  const models={vision:true,audio:true},catalog={transcription:true,classification:true,soloVoice:true};
  const video=chatFiles([file('b.webm')]),audio=chatFiles([file('a.wav')]);
  assert.deepEqual(automaticAnalysis([],models,catalog),{visual:false,sound:'off',videoAudio:false,soloVoice:false,offset:0});
  assert.equal(automaticAnalysis(chatFiles([file('a.png')]),models,catalog).sound,'off');
  assert.deepEqual(automaticAnalysis(video,models,catalog),{visual:true,sound:'native',videoAudio:true,soloVoice:false,offset:0});
  assert.deepEqual(automaticAnalysis(video,{vision:true},catalog,5),{visual:true,sound:'both',videoAudio:true,soloVoice:true,offset:5});
  assert.equal(automaticAnalysis(audio,models,catalog).visual,false);
  for(const [caps,expected] of [[{transcription:true},'speech'],[{classification:true},'sounds'],[{},'levels']])
    assert.equal(automaticAnalysis(audio,{},caps).sound,expected);
});
test('multiple videos divide the 12 frame budget without losing a file',()=>{
  const videos=Array(8).fill({type:'video'});
  assert.deepEqual(videoFrameCounts(videos),[2,2,2,2,1,1,1,1]);
  assert.deepEqual(videoFrameCounts([{type:'image'},...videos.slice(0,5)]),[3,2,2,2,2]);
  assert.deepEqual(videoFrameCounts(videos.slice(0,2)),[3,3]);
});
test('text-only image fallback reports limitations and omits raw files',async()=>{
  const files=chatFiles([file('a.png')]);
  const data=await analyze(files,{},automaticAnalysis(files,{},{}));
  assert.deepEqual(data.attachments,[]);
  assert.ok(!data.transcribe&&!data.classify);
  assert.ok(!data.refs.some(r=>r.file));
  assert.match(data.notes.join(' '),/vision model/);
  assert.equal(data.refs[0].tag,'@Image-1');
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
