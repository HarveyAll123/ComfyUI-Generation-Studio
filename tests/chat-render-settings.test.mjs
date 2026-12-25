import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {planRender,namedModel,duration,splitDuration,followupBrief} from '../local_generation_studio/web/chat-render-settings.mjs';

const video={kind:'video',modes:['text','omni','frames'],first:true,last:true,audio:true,audioRefs:true,
  seconds:Array.from({length:11},(_,i)=>i+5),maxRefs:12};
const picture={kind:'image',modes:['text','edit'],maxRefs:10,editRatio:true};
const audio={kind:'audio',modes:['text'],seconds:Array.from({length:150},(_,i)=>i+1)};
const pika={...video,id:'pika',name:'Pika H3 Flex'};
const mini={...video,id:'h3',name:'MiniMax H3',seconds:[4,...video.seconds]};
const qwen={...picture,id:'qwen',name:'Qwen Image 2.1'};
const models=[mini,pika,{...picture,id:'h3',name:'MiniMax H3 Image'},qwen,
  {...picture,id:'qwen-turbo',name:'Qwen Image 2.1 Turbo'},
  {...audio,id:'stable-audio-3',name:'Stable Audio 3 Medium'},
  {...audio,id:'stable-audio-3-base',name:'Stable Audio 3 Medium Base'}];
const images=[{type:'image',name:'full-body.png'},{type:'image',name:'close-up.png'}];
const plan=(question,options={})=>planRender({question,models,kind:'video',...options});

test('explicit model and maximum settings beat the editor selection',()=>{
  const question='generate an image using minimax h3 image, with ratio 16:9 ratio, at max resolution of the model';
  assert.deepEqual(plan(question,{kind:'image',preferredModel:'qwen'}),
    {kind:'image',model:'h3',mode:'text',ratio:'16:9',settings:{pixels:4096}});
  assert.equal(plan(followupBrief('Generate it using Qwen',question,'image',models),{kind:'image'}).settings.pixels,2048);
  assert.equal(plan('Generate an audio clip at maximum duration',{kind:'audio'}).seconds,150);
  assert.deepEqual(plan('Create a video with minimum resolution using Pika H3').settings,{draft:true});
  assert.deepEqual(plan('Create a video with max resolution using MiniMax H3').settings,{draft:false});
});

test('speed and quality preferences use only models that support the requested inputs',()=>{
  const options={kind:'image',items:images,preferredModel:'qwen'};
  const question='edit these images using the best and fastest image model with high quality';
  assert.deepEqual(plan(question,options),{kind:'image',mode:'edit',model:'h3'});
  assert.throws(()=>plan(question,{kind:'image'}),/Attach an image/);
  assert.equal(plan(question,{...options,models:[qwen,{...models[2],maxRefs:1}]}).model,'qwen');
  assert.equal(plan('Edit these photos using the fastest model',{...options,models:[qwen,models[4]]}).model,'qwen-turbo');
  assert.equal(plan('Generate audio using the fastest audio model',{kind:'audio',preferredModel:'stable-audio-3-base'}).model,'stable-audio-3');
  assert.equal(plan('Generate video using the fastest video model',{preferredModel:'h3'}).model,'pika');
  assert.equal(plan('Generate video using the best video model',{preferredModel:'pika'}).model,'h3');
  assert.throws(()=>namedModel('Generate a video using model Unknown',models),/match that model/);
});

test('the reported two-reference request selects Pika Omni at 15s, independent of the open editor',()=>{
  const question='generate a video with this boy 15s using pika h3';
  const expected={kind:'video',model:'pika',mode:'omni',seconds:15};
  assert.deepEqual(plan(question,{items:images,preferredModel:'h3'}),expected);
  assert.deepEqual(plan('Buat video dengan @Image1 dan @image_2, 15 detik pakai Pika H3 Flex',{items:images}),expected);
  assert.throws(()=>plan(question,{items:images,models:[mini]}),/unavailable/);
  assert.throws(()=>plan(question,{items:images,models:[mini,{...pika,modes:['text','frames']}]}),/omni/);
});

test('explicit video duration, aspect and sound are honored and capabilities checked',()=>{
  assert.deepEqual(plan('Render a vertical ten-second video with audio using MiniMax H3'),{
    kind:'video',model:'h3',mode:'text',ratio:'9:16',seconds:10,audio:true});
  assert.deepEqual(plan('Generate a 4s video of a runway, 16:9 without sound',{preferredModel:'pika'}),{
    kind:'video',model:'h3',mode:'text',ratio:'16:9',seconds:4,audio:false});
  assert.deepEqual(plan('Make a 16s video using Pika'),{
    kind:'video',model:'pika',mode:'text',seconds:11,totalSeconds:16,parts:[11,5]});
  assert.throws(()=>plan('Make a 4s video using Pika'),/cannot render 4s/);
  assert.throws(()=>plan('Make a 0 second video'),/whole seconds/);
  assert.throws(()=>plan('Make a 6.5 second video'),/whole seconds/);
  assert.throws(()=>plan('Make a 4:5 video'),/aspect ratio/);
  assert.equal(plan('Make a 9:16 video of a train at 9:30 in the morning').ratio,'9:16');
  assert.throws(()=>plan('Make a video with sound',{models:[{...pika,audio:false}]}),/output sound/);
  assert.deepEqual(plan('Make a video of the harbor',{preferredModel:'pika'}),{kind:'video',model:'pika',mode:'text'});
});

test('image edits and text requests pick the requested build without falling back across media',()=>{
  const settings={items:images,kind:'image'};
  assert.deepEqual(plan('Make a square image of the boy with Qwen Image 2.1',settings),{
    kind:'image',model:'qwen',mode:'edit',ratio:'1:1'});
  assert.equal(plan('Make a picture using Qwen Image 2.1 Turbo',settings).model,'qwen-turbo');
  assert.deepEqual(plan('Generate a picture using MiniMax H3',{kind:'image'}),{kind:'image',model:'h3',mode:'text'});
  assert.throws(()=>plan('Generate a picture using Pika H3',settings),/unavailable/);
  assert.throws(()=>plan('Generate a picture using Qwen Image 2.1 Turbo',{...settings,models:[qwen]}),/unavailable/);
  assert.throws(()=>plan('Generate a 16:9 picture using Qwen',{...settings,models:[{...qwen,editRatio:false}]}),/aspect ratio/);
  assert.throws(()=>plan('Generate a picture using Qwen',{...settings,models:[{...qwen,maxRefs:1}]}),/up to 1/);
});

test('never discard references, request absent tags or silently switch Omni to frames',()=>{
  const clip={type:'video'},sound={type:'audio'};
  assert.throws(()=>plan('Generate a video with @Image3',{items:images}),/@Image-3/);
  assert.throws(()=>plan('Generate an image using @Video-1',{items:[clip],kind:'image'}),/image files/);
  assert.throws(()=>plan('Make a video',{items:[sound]}),/image or video/);
  assert.throws(()=>plan('Make a video',{items:[clip,sound],models:[{...pika,audioRefs:false}]}),/audio references/);
  assert.throws(()=>plan('Make a video',{items:Array(4).fill(clip)}),/up to 3 video/);
  assert.throws(()=>plan('Make a video in Omni'),/image or video/);
  assert.equal(plan('Make a video based on @Video-1 and @Audio1',{items:[clip,sound]}).mode,'omni');
  assert.equal(plan('Make a video using these first and last frames',{items:images}).mode,'frames');
  assert.throws(()=>plan('Make a video using these first and last frames',{items:images,models:[{...pika,last:false}]}),/frame slots/);
  assert.throws(()=>plan('Make a video using the last frame',{items:[images[0]]}),/first frame/);
  assert.throws(()=>plan('Make a video using @Image2 as first frame and @Image1 as last frame',{items:images}),/first frame as @Image-1/);
});

test('audio uses text with explicit, bounded duration and only accepts analyzed descriptions',()=>{
  const opts={kind:'audio'};
  assert.deepEqual(plan('Create 30s of wind using stable audio 3',opts),{
    kind:'audio',model:'stable-audio-3',mode:'text',seconds:30});
  assert.deepEqual(plan('Generate 2 minutes of rain using Stable Audio 3 Medium Base',opts),{
    kind:'audio',model:'stable-audio-3-base',mode:'text',seconds:120});
  assert.deepEqual(plan('Create 151s of rain',opts),{
    kind:'audio',model:'stable-audio-3',mode:'text',seconds:150,totalSeconds:151,parts:[150,1]});
  assert.throws(()=>plan('Create sound with Stable Audio 2',opts),/match that model/);
  assert.equal(plan('Create a sound using Stable Audio 2 minutes',opts).seconds,120);
  assert.throws(()=>plan('Create sound for @Image-1',{...opts,items:images}),/text only/);
  assert.deepEqual(plan('Create sound for @Image-1',{...opts,items:images,describedAudio:true}),
    {kind:'audio',model:'stable-audio-3',mode:'text'});
  assert.throws(()=>plan('Create sound for @Video-1',{...opts,items:images,describedAudio:true}),/@Video-1/);
});

test('Library names and source credits cannot select a generation model or change output settings',()=>{
  const items=[{type:'image',tag:'@Image-1',name:'qwen-edit_00002_.png'}];
  for(const question of [
    'Generate a video using Pika H3 with @Image-1 (qwen-edit_00002_.png)',
    'Create a video with @Image-1 from MiniMax H3 Image using Pika H3',
    'Generate a video from the image created with MiniMax H3, using Pika H3',
    'Generate a video using Pika H3 with @Image-1 (Qwen Image 2.1)',
    'Generate a video using Pika H3 from "MiniMax H3 vertical 8s.png"',
    'Generate a video from @Image-1 using Pika H3',
    'Generate a video using MiniMax H3 Flex',
    'Generate a video using Pika H3 qwen-edit_00002_.png',
    'Generate a video using Pika MiniMax H3',
    'Use this Qwen image to make a video with Pika H3',
    'Use MiniMax H3 Image to make a video with Pika H3',
    'Generate a video with Pika H3 using the Qwen Image 2.1 image',
    'Generate a video using Pika H3 reference to video',
    'Generate a video from the image from Qwen using Pika H3',
    'Generate a video using Pika H3, use MiniMax H3 image as a reference'
  ])assert.deepEqual(plan(question,{items}),{kind:'video',mode:'omni',model:'pika'},question);
  assert.equal(namedModel('Generate a video using MiniMax H3 with pika-omni_00002_.mp4'),'h3');
  assert.equal(namedModel('Use Qwen to edit h3-text_00001_.png'),'qwen');
  assert.equal(namedModel('Use Pika H3 with stable-audio-3_00002_.flac'),'pika');
  assert.equal(namedModel('Generate a video from @Image-1 (qwen-edit_00002_.png)'),undefined);
  assert.equal(namedModel('Generate a video using Pika H3 from @Image-1 made using Qwen Image 2.0'),'pika');
  assert.equal(plan(followupBrief('Make it with Pika H3 from qwen-edit_00002_.png',
    'Draft a 10s MiniMax H3 video','video',models),{items}).model,'pika');
  assert.throws(()=>plan('Make a video with @Image-2 (qwen-edit_00002_.png) using Pika H3',{items}),/Attach @Image-2/);
  assert.throws(()=>plan('Use @Image-1 to generate a video with Pika H3 and MiniMax H3',{items}),/one generation model/);
  assert.throws(()=>plan('Make a video from qwen-edit_00002_.png with Pika H4',{items}),/match that model/);
});

test('model alternatives work across media, including follow-ups and manual overrides',()=>{
  const question='Edit @Image-1 using Qwen Image 2.1 or MiniMax H3 Image';
  assert.equal(plan(question,{kind:'image',items:images,preferredModel:'h3'}).model,'qwen');
  assert.equal(plan(question,{kind:'image',items:images,modelOverride:'h3'}).model,'h3');
  assert.equal(plan('Generate audio with Stable Audio 3 Base or Stable Audio 3',{kind:'audio'}).model,'stable-audio-3-base');
  const next=followupBrief('Generate it for 4s','Draft a 10s video using Pika or MiniMax H3','video',models);
  assert.equal(plan(next).model,'h3');
});

test('respect installed model names and report unsupported explicit selections',()=>{
  const extra={...video,id:'wan22-i2v-14b',name:'Wan 2.2 I2V 14B',modes:['frames']};
  assert.equal(plan('Generate a video using Wan 2.2 I2V 14B with these first and last frames',
    {items:images,models:[mini,extra]}).model,extra.id);
  for(const name of ['Veo 3','Kling','the StarMaker model','model Unknown','Pika H4']){
    assert.throws(()=>plan('Generate a video using '+name),/match that model/);
  }
  assert.throws(()=>plan('Generate a video with Pika H3 and MiniMax H3'),/one generation model/);
});

test('draft model selection reads the original user brief before any editor preference',()=>{
  for(const name of ['Pika H3','Pika-H3 Flex','PikaH3','Pika H-3 Flex','Pika_H3_Flex','H3 Flex','Pika']){
    const question='Draft a 31 second video prompt for '+name;
    assert.equal(namedModel(question),'pika');
    assert.equal(plan(question,{preferredModel:'h3'}).model,'pika');
    assert.throws(()=>plan(question,{models:[mini],preferredModel:'h3'}),/unavailable/);
  }
  assert.equal(namedModel('MiniMaxH3 image'),'h3');
  assert.equal(namedModel('Qwen Image 2.1 Turbo'),'qwen-turbo');
  assert.equal(namedModel('stable-audio-3-base'),'stable-audio-3-base');
  assert.equal(namedModel('Use Stable Audio Open 1.0'),'stable-audio-open');
  assert.equal(namedModel('a video of the pika'),undefined);
  assert.equal(namedModel('a 14s video'),undefined);
  for(const name of ['Pika H4','Pika H3.5','MiniMax H30','Qwen Image 2.0','Stable Audio 2'])
    assert.throws(()=>namedModel('Make a draft for '+name),/match that model/);
});
test('an explicit manual draft override supersedes the original choices without bypassing capability checks',()=>{
  const question='Draft a 9:16 video prompt for Pika H3 in Omni, use @Image-2 and @Image-1 for 32 seconds';
  assert.deepEqual(plan(question,{modelOverride:'h3',modeOverride:'text'}),{
    kind:'video',model:'h3',mode:'text',seconds:15,totalSeconds:32,parts:[15,13,4],ratio:'9:16'});
  assert.deepEqual(plan(question,{items:images,modeOverride:'frames'}),{
    kind:'video',model:'pika',mode:'frames',seconds:15,totalSeconds:32,parts:[15,12,5],ratio:'9:16'});
  assert.throws(()=>plan(question,{items:images,modelOverride:'qwen',modeOverride:'frames'}),/unavailable/);
  assert.throws(()=>plan(question,{items:[images[0]],modeOverride:'omni'}),/Image-2/);
  assert.throws(()=>plan(question,{modeOverride:'edit'}),/draft mode/);
  assert.throws(()=>plan('Use Qwen',{kind:'image',modeOverride:'edit'}),/Attach an image/);
});
test('persistent reference ids survive sparse selections and preserve first and last frame order',()=>{
  const items=[{type:'image',tag:'@Image-3'},{type:'image',tag:'@Image-5'}];
  assert.equal(plan('Generate video with @image_3',{items:items.slice(0,1)}).mode,'omni');
  assert.throws(()=>plan('Generate video with @image1',{items}),/Image-1/);
  assert.equal(plan('Make a video with @Image-3 as first frame, @Image-5 as last frame',{items}).mode,'frames');
  assert.throws(()=>plan('Make a video with @Image-5 as first frame',{items}),/first frame as @Image-3/);
  assert.equal(plan('Make a video with @Video-1 and @Image-3',{items:[...items,{type:'video'}]}).mode,'omni');
});
test('long video and audio plans obey the selected model duration list, including its minimum',()=>{
  assert.deepEqual(plan('Make a 33s vertical Omni video with sound using Pika H3',{items:images}),{
    kind:'video',model:'pika',mode:'omni',audio:true,seconds:15,parts:[15,13,5],totalSeconds:33,ratio:'9:16'});
  assert.deepEqual(plan('Make a 30s MiniMax H3 video').parts,[15,15]);
  const open={...audio,id:'stable-audio-open',name:'Stable Audio Open 1.0',seconds:audio.seconds.slice(2,47)};
  assert.deepEqual(plan('Generate 95 seconds of rain with Stable Audio Open 1.0',{kind:'audio',models:[...models,open]}),{
    kind:'audio',model:'stable-audio-open',mode:'text',seconds:47,totalSeconds:95,parts:[47,45,3]});
  assert.deepEqual(plan('Create audio of sea spray for 5 minutes using Stable Audio 3',{kind:'audio'}).parts,[150,150]);
  assert.equal(plan('Create 2.5 min of rain',{kind:'audio'}).parts,undefined);
  assert.deepEqual(splitDuration(12,[4,8,10]),[8,4]);
  assert.deepEqual(splitDuration(30,[15,5,5,10]),[15,15]);
  for(const n of [0,NaN,-1,2.5,Infinity,4,15*120+1])assert.throws(()=>splitDuration(n,pika.seconds));
  assert.throws(()=>splitDuration(17,[10,15]),/exactly/);
  assert.throws(()=>splitDuration(15,[]),/whole seconds/);
  for(const n of [16,17,18,19,20,30,31,46,99,127,600,15*120]){
    const parts=splitDuration(n,pika.seconds);
    assert.equal(parts.reduce((n,s)=>n+s,0),n);
    assert.equal(parts.length,Math.ceil(n/15));
    assert(parts.every(part=>pika.seconds.includes(part)));
  }
});
test('duration reads combined units and avoids shot ranges, shutter speed, distances and model versions',()=>{
  for(const s of ['151s','151 seconds','one hundred fifty-one seconds','2 minutes and 31 seconds','two minutes, thirty-one seconds','2m31s','2 min 31 sec','2 menit dan 31 detik'])
    assert.equal(duration('Generate '+s+' of rain'),151,s);
  assert.equal(duration('a 21-second video'),21);
  assert.equal(duration('Make a 1.5-minute clip'),90);
  assert.equal(duration('Make a one-minute clip'),60);
  assert.equal(duration('Make a 30s Pika H3 clip. 0–10s arrival, 10 – 30s zoom. 1/60s shutter.'),30);
  assert.equal(duration('using Stable Audio 3 Medium Base'),undefined);
  assert.equal(duration('16:9 shot of a tree 3m tall'),undefined);
  assert.throws(()=>duration('7 seconds or 8 seconds'),/one total/);
});

test('explicit scene lengths keep their boundaries and agree with a stated total',()=>{
  assert.deepEqual(plan('Make a Pika H3 video in two 10-second scenes').parts,[10,10]);
  assert.deepEqual(plan('Make a video with 2 scenes of fifteen seconds each').parts,[15,15]);
  assert.deepEqual(plan('Make a 30s video — 2 scenes, 15s each').parts,[15,15]);
  assert.deepEqual(plan('Make a MiniMax video with two 20-second scenes').parts,[15,5,15,5]);
  assert.deepEqual(plan('Make a video with two 5s scenes using Pika').parts,[5,5]);
  assert.throws(()=>plan('Make a 20s video with two 15s scenes'),/one total/);
  assert.throws(()=>plan('Generate 121 scenes of 15 seconds each'),/120/);
  assert.equal(duration('Stable Audio 3 150 second clip'),150);
});

test('explicit follow-ups carry settings from the user and allow individual overrides',()=>{
  const original='Draft a 12s vertical video using Pika H3 from the first frame without sound';
  const files=images.slice(0,1);
  const change=(next)=>plan(followupBrief(next,original,'video',models),{items:files});
  assert.deepEqual(change('Generate it using MiniMax H3'),{
    model:'h3',kind:'video',seconds:12,ratio:'9:16',mode:'frames',audio:false});
  assert.deepEqual(change('Make it with audio in 16:9 for 8s'),{
    model:'pika',kind:'video',seconds:8,ratio:'16:9',mode:'frames',audio:true});
  assert.equal(change('Generate it with Omni').mode,'omni');
  assert.equal(plan(followupBrief('Make it using Pika H3','Draft two 10 second scenes','video',models)).parts.length,2);
  assert.throws(()=>change('Generate it using unlisted model'),/match that model/);
  assert.equal(plan(followupBrief('Make it using Stable Audio 3','Draft 80s of audio','audio',models),{kind:'audio'}).seconds,80);
  assert.equal(plan(followupBrief('Generate it with a square crop','Draft an image using Qwen Image 2.1','image',models),{kind:'image'}).model,'qwen');
});
