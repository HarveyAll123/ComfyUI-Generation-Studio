import test from 'node:test';
import assert from 'node:assert/strict';
import {phoneDraftPlan} from '../local_generation_studio/web/phone-draft.mjs';
import {remoteChatState,rememberPhoneInputs} from '../local_generation_studio/web/chat-remote.mjs';

const mediaModels=[
  {id:'h3',kind:'video',name:'MiniMax H3',modes:['text','frames','omni'],seconds:[5,10,15]},
  {id:'pika',kind:'video',name:'Pika H3 Flex',modes:['text','frames','omni'],seconds:[5,10,15]},
  {id:'still',kind:'image',name:'Still',modes:['text','edit']},
  {id:'sound',kind:'audio',name:'Sound',modes:['text'],seconds:[5,15]}
];
function page(question,reply,settings={}){
  const request={role:'user',content:question};
  const answer={role:'assistant',mode:'prompt',content:'**An alpine train**',...reply};
  const selected={remoteId:'test',messages:[request,answer],proposal:'Private proposal',input:'Private composer'};
  const pair={request,turn:'turn-original'};
  const data=remoteChatState({mediaModels,selected,threads:[selected],items:[],summary:m=>m.content,
    titleOf:()=>'',turns:new Map([[request,pair],[answer,pair]]),...settings});
  assert.doesNotMatch(JSON.stringify(data),/Private/);
  return data;
}

test('phone draft uses only requested settings and excludes notices and PC drafts',()=>{
  const data=page('Draft a 15s 9:16 Pika H3 video with @Image-2 as the first frame',{
    kind:'video',refs:[{tag:'@Image-2',type:'image',description:'Private reference note'}],
    content:'**@Image-2** A 5s 16:9 train scene using MiniMax H3',notice:'Notice'
  },{busy:true,stage:'Writing the video prompt…'});
  assert.equal(data.stage,'Writing the video prompt…');
  const {draft,text}=data.messages.at(-1);
  assert.match(text,/Notice/);
  assert.equal(draft.prompt,'@Image-2 A 5s 16:9 train scene using MiniMax H3');
  assert.equal(draft.model,'pika');
  assert.equal(draft.mode,'frames');
  assert.equal(draft.settings.seconds,15);
  assert.equal(draft.settings.ratio,'9:16');
});

test('phone review handles image edits, audio, sequences and unavailable models',()=>{
  const draft=(question,kind,data={})=>page(question,{kind,...data}).messages.at(-1).draft;
  assert.equal(draft('Edit @Image-2','image',{refs:[{tag:'@Image-2',type:'image'}]}).mode,'edit');
  assert.equal(draft('Draft 15s of quiet rain','audio').settings.seconds,15);
  const series=draft('Write a 30s video prompt','video');
  assert.equal(series.parts,2);
  assert.equal(series.settings.seconds,30);
  assert.equal(draft('Use Pika H4','video').chooseModel,true);
  assert.equal(draft('Hello','image',{mode:'chat'}),undefined);
  assert.equal(draft('Write a prompt','image',{incomplete:true}),undefined);
});

const models=[
  {kind:'image',id:'qwen',modes:['text','edit'],sizes:[1024,2048],editSizes:[512,2048]},
  {kind:'image',id:'h3',modes:['text','edit'],sizes:[1024,2048,4096],editSizes:[512,4096]},
  {kind:'video',id:'pika',modes:['text','frames','omni'],seconds:[5,10,15]},
  {kind:'audio',id:'stable-audio-3',modes:['text'],seconds:[20,40]}
];
const refs=[{kind:'Image',tag:'@Image-1'},{type:'image/png',tag:'@Image-3'}];

test('phone composer and saved phone draft ignore the Library source model',()=>{
  const file={type:'image',tag:'@Image-1',name:'qwen-edit_00002_.png'};
  const text='Generate a 10s video using Pika H3 with @Image-1 (qwen-edit_00002_.png)';
  for(const draft of [phoneDraftPlan(text,[file],models),page(text,{kind:'video',refs:[file]}).messages.at(-1).draft]){
    assert.equal(draft.model,'pika');
    assert.equal(draft.mode,'omni');
    assert.equal(draft.settings.seconds,10);
    assert.equal(draft.chooseModel,undefined);
  }
});

test('mobile composer draft uses the same settings and media routing as PC Chat',()=>{
  const draft=phoneDraftPlan('Generate an image using MiniMax H3 Image in 16:9 at max resolution',[],models);
  assert.equal(draft.model,'h3');
  assert.equal(draft.settings.ratio,'16:9');
  assert.equal(draft.settings.pixels,4096);
  const edit=phoneDraftPlan('Edit these images with the best and fastest model',refs,models);
  assert.equal(edit.mode,'edit');
  assert.equal(edit.model,'h3');
  const clip=phoneDraftPlan('Make a 15s Pika H3 video from @Image-1 as first frame and @Image-3 as last frame',refs,models);
  assert.equal(clip.mode,'frames');
  assert.equal(clip.settings.seconds,15);
  assert.equal(phoneDraftPlan('Draft a 40s audio prompt for Stable Audio 3',[],models).settings.seconds,40);
  assert.equal(phoneDraftPlan('Generate an image using model Unknown',[],models).chooseModel,true);
  assert.deepEqual(phoneDraftPlan('Hi',[],models),{});
});

test('short mobile briefs route by output, including saved tags and missing frame slots',()=>{
  const saved=[{tag:'@Image-3',name:'phone.jpg'}];
  for(const [text,expected] of [
    ['Pika H3 15s','video:omni'],['@Image-3 animate it','video:omni'],
    ['Slow push-in for 10s','video:omni'],['from this frame make 15s','video:frames'],
    ['Audio 20s ambient sound','audio:text'],['Edit @Image3','image:edit']
  ]){
    const result=phoneDraftPlan(text,saved,models);
    assert.equal(result.kind+':'+result.mode,expected,text);
  }
  assert.equal(phoneDraftPlan('From this frame @Image-3 15s',saved,models).mode,'frames');
  assert.equal(phoneDraftPlan('Pan the camera over @Image-3 for 15s',saved,models).mode,'omni');
  assert.equal(phoneDraftPlan('Generate a video from this frame',[],models).mode,'frames');
  assert.equal(phoneDraftPlan('Edit this image',[],models).mode,'edit');
});

test('phone draft handles follow attachment identity and only the sending phone',()=>{
  const source={tag:'@Image-1',type:'image',id:'private-file',name:'phone.png'};
  const handle='f'.repeat(24);
  rememberPhoneInputs([{...source,file:{size:41}}],[handle],'my-phone');
  const savedItems=[source];
  const read=(device,ref=source)=>page('Use the same file',{kind:'image',refs:[ref]},{device,savedItems});
  const own=read('my-phone'),other=read('another-phone');
  const draft=data=>data.messages.at(-1).draft.inputs[0];
  assert.deepEqual(draft(own).source,{inputId:handle,size:41});
  assert.deepEqual(own.references[0],draft(own));
  assert.equal(draft(other).source,undefined);
  assert.equal(other.references[0].source,undefined);
  assert.equal(draft(read('my-phone',{...source,deleted:true})).source,undefined);
  assert.equal(draft(read('my-phone',{...source,id:'new-file'})).source,undefined);
  assert.doesNotMatch(JSON.stringify(own),/private-file/);
});
