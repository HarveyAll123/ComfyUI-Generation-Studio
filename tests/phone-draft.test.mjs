import test from 'node:test';
import assert from 'node:assert/strict';
import {remoteChatState} from '../local_generation_studio/web/chat-remote.mjs';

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
