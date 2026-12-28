import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {detectIntent} from '../local_generation_studio/web/chat-intent.mjs';
import {renderIntent} from '../local_generation_studio/web/chat-render-intent.mjs';
import {namedModel,planRender,followupBrief,videoComparison} from '../local_generation_studio/web/chat-render-settings.mjs';
import {chatFiles,chatFileLimit,checkChatFiles} from '../local_generation_studio/web/chat-media.mjs';
import {resolvedBrief} from '../local_generation_studio/web/chat-format.mjs';
import {activeHistory} from '../local_generation_studio/web/chat-history.mjs';
import {autoTitle} from '../local_generation_studio/web/chat-titles.mjs';

const video={kind:'video',modes:['text','omni','frames'],first:true,last:true,
  seconds:Array.from({length:11},(_,i)=>i+5),maxRefs:12,audioRefs:true};
const hyperflow={...video,id:'hyperflow',name:'HyperFlow H3 Flash',maxRefs:9,
  videoRefs:false,audioRefs:false,guides:false};
const ming={kind:'image',id:'ming',name:'Ming-Image-0.2-Design',modes:['text','edit'],maxRefs:8};
const mini={...video,id:'h3',name:'MiniMax H3',guides:true};
const models=[mini,{...video,id:'pika',name:'Pika H3 Flex'},hyperflow,{...ming,id:'h3',name:'MiniMax H3 Image'},ming];
const draft=(question,options={})=>planRender({models,question,preferredModel:'h3',kind:'video',...options});
const files=n=>Array.from({length:n},(_,i)=>({file:{name:i+'.png',size:24}}));
const refs=chatFiles(files(9));

test('speed and quality comparisons preserve timing and offer compatible installed video models only',()=>{
  const q='Generate a 15s video using the high quality and fast video model available';
  const {options,seconds}=videoComparison(q,[],models);
  assert.equal(seconds,15);
  assert.deepEqual(options.map(o=>o.id),['hyperflow','pika','h3']);
  assert.ok(options.every(o=>o.description));
  assert.deepEqual(videoComparison(q,[{type:'video'}],models).options.map(o=>o.id),['pika','h3']);
  assert.equal(videoComparison(q,[],[mini]),undefined);
  assert.equal(videoComparison(q+' using Pika H3 Flex',[],models),undefined);
  assert.equal(videoComparison('Generate a 15s video',[],models),undefined);
  const revision='Use the high quality and fast video model available';
  assert.ok(!renderIntent(revision));
  const brief=followupBrief(revision,'Draft a 15s video of waves using Pika H3','video',models);
  assert.equal(videoComparison(brief,[],models).seconds,15);
});

test('unnamed video requests choose a balanced compatible model before the editor default',()=>{
  const question='Generate a 15s video';
  assert.equal(draft(question).model,'hyperflow');
  assert.equal(draft(question,{models:models.slice(0,2)}).model,'pika');
  assert.equal(draft(question,{models:[mini]}).model,'h3');
  assert.equal(draft(question,{modelOverride:'pika'}).model,'pika');
  assert.equal(draft(question+' using MiniMax H3').model,'h3');
  assert.equal(draft(question+' using the highest quality model').model,'h3');
  const fast=draft(question+' using the high quality and fast video model available');
  assert.equal(fast.model,'hyperflow');
  assert.equal(fast.flashSteps,6);
  assert.equal(draft('Generate a 4s video',{models:[...models,{...mini,seconds:[4]}]}).model,'h3');
  assert.equal(draft(question,{models:[mini,{...hyperflow,seconds:[5]}]}).model,'h3');
  assert.equal(draft(question+' in Omni',{items:[{type:'video'}]}).model,'pika');
});

test('saved follow-ups keep timing across edits, ignore scene cues and track the active branch',()=>{
  const history=[];
  const add=(content,brief=content,kind='video')=>history.push({role:'user',content},
    {role:'assistant',mode:'prompt',kind,brief,content:'A bright doorway. The first 5s show the morning light.'});
  const current=()=>{
    const branch=activeHistory(history);
    return draft(resolvedBrief(branch,branch.at(-1),models));
  };
  add('Draft a 15s video of a hallway using Pika H3','Draft a 5s video using Pika H3');
  add('Keep the hallway brighter','Keep the hallway brighter for 5s');
  add('Add a light at 5s');
  assert.deepEqual(current(),{kind:'video',mode:'text',model:'pika',seconds:15});
  add('Make it 8s instead');
  assert.equal(current().seconds,8);
  add('Use HyperFlow H3 Flash instead');
  history.at(-2).contextSkip=2;
  assert.equal(current().seconds,15);
  assert.equal(current().model,'hyperflow');
  add('Generate it now','Generate it for 5s');
  assert.equal(current().seconds,15);
  add('Draft a new video of snow');
  assert.equal(current().seconds,undefined);
  add('Draft a 10 second voiceover','Draft a 10 second voiceover','audio');
  add('Switch to video');
  assert.equal(current().seconds,undefined);
});

test('explicit follow-up settings override only the requested fields',()=>{
  const user={role:'user',content:'Draft a video of waves using Pika H3 for 15s in 16:9'};
  const answer={role:'assistant',mode:'prompt',kind:'video',content:'The surf rolls in.'};
  const history=[user,answer];
  for(const q of ['Generate it. 8s','Generate it (8s)','Generate it again for 8s','Make it eight seconds',
    'Generate the video with HyperFlow H3 Flash','Generate the video from this draft']){
    assert.deepEqual(renderIntent(q,{history}),{kind:'video',reuse:false,followup:true},q);
    const result=draft(followupBrief(q,user.content,'video',models));
    assert.equal(result.seconds,/8s|eight/.test(q)?8:15,q);
    assert.equal(result.model,q.includes('HyperFlow')?'hyperflow':'pika',q);
    assert.equal(result.ratio,'16:9');
  }
  for(const q of ['15s please','duration: 15s','Keep the hallway brighter','It should be 15s']){
    assert.equal(renderIntent(q,{history}),null,q);
    assert.equal(detectIntent(q,{history}).kind,'video',q);
  }
  for(const q of ['Generate it for 15s but wait for approval','Draft a 15s prompt','Make it 15s but do not generate'])
    assert.equal(renderIntent(q,{history}),null,q);
});

test('HyperFlow and Ming aliases override the open editor and H3 fallback',()=>{
  for(const [model,aliases] of [
    [hyperflow,['HyperFlow H3 Flash','HyperFlow-H3-Flash','hyper_flow_h3_flash','HyperflowH3Flash','H3 Flash',
      'Hyper Flow H-3 Flash','HyperFlow','HyperFlow Flash']],
    [ming,['Ming-Image-0.2-Design','MING_IMAGE_0.2_DESIGN','ming_image_0_2_design','Ming Image 0.2',
      'MingImage','Ming Design','Ming 0.2','Ming']]
  ]){
    for(const name of aliases){
      const q='Make a draft for '+name;
      assert.equal(namedModel(q),model.id,q);
      assert.equal(detectIntent(q).kind,model.kind,q);
      assert.equal(renderIntent(q),null,q);
      assert.equal(draft(q,{kind:model.kind}).model,model.id,q);
      assert.throws(()=>draft(q,{kind:model.kind,models:models.filter(p=>p!==model)}),/unavailable/);
    }
  }
  assert.equal(namedModel('Make a video using H3'),'h3');
  assert.equal(namedModel('Make a video using Pika H3 Flex'),'pika');
  assert.equal(namedModel('Draw a Ming dynasty vase under a camera flash',models),undefined);
  assert.equal(namedModel('Draw a portrait of Ming',models),undefined);
  assert.throws(()=>namedModel('Pika H3 and HyperFlow H3 Flash'),/one generation model/);
  for(const name of ['HyperFlow H4 Flash','HyperFlow H3.1','Ming-Image-0.3-Design','Ming Image 0.2 Turbo'])
    assert.throws(()=>namedModel(name),/match that model/,name);
});

test('direct commands, revisions and discussion requests stay distinct with named models',()=>{
  for(const [kind,examples] of [
    ['video',['HyperFlow H3 Flash: make a 10s scene','Could you make a HyperFlow H3 Flash video?',
      'Generate 10s with HyperFlow using the attached image','Buat video 10 detik pakai H3 Flash',
      'Using HyperFlow H3 Flash, make a 30s video in two scenes']],
    ['image',['Ming-Image-0.2-Design: make a poster','Create a badge using Ming Image 0.2 Design',
      'Edit @Image-2 with Ming-Image-0.2-Design','Buat gambar pakai Ming']]
  ])for(const q of examples)assert.deepEqual(renderIntent(q),{kind,reuse:false},q);
  for(const q of ['Ming-Image-0.2-Design','Can you use HyperFlow H3 Flash?',
    'Compare Ming Image and Qwen Image','Draft a prompt for HyperFlow from this photo',
    'Make a 15s H3 Flash video, wait for my approval','Generate an image prompt with Ming'])
    assert.equal(renderIntent(q),null,q);
  assert.equal(detectIntent('Draft a prompt for HyperFlow from this photo').kind,'video');
  assert.equal(detectIntent('Ming-Image-0.2-Design is slow').mode,'chat');
  const title=content=>autoTitle({messages:[{role:'user',content}]});
  assert.equal(title('Make a video of a train using HyperFlow H3 Flash'),'Train · Video');
  assert.equal(title('Ming-Image-0.2-Design: draw an image of a train'),'Train · Image');
});

test('a choice of models submits one compatible plan in brief order, with the selected Library frame',()=>{
  const question='make a video from this frame @Image-3 using pika or hyperflow at 16:9 and 15s duration of this scene';
  const items=[refs[2]];
  assert.deepEqual(renderIntent(question,{items}),{kind:'video',reuse:false});
  assert.equal(renderIntent('Could you '+question+'?',{items}).kind,'video');
  assert.equal(renderIntent(question+', just draft it',{items}),null);
  assert.equal(renderIntent('Can you make a video or an image?',{items}),null);
  assert.equal(namedModel(question,models),'pika');
  assert.deepEqual(draft(question,{items,preferredModel:'hyperflow'}),{
    kind:'video',mode:'frames',model:'pika',seconds:15,ratio:'16:9'});
  assert.equal(draft(question,{items,models:[mini,hyperflow]}).model,'hyperflow');
  assert.throws(()=>draft(question,{items,models:[mini]}),/unavailable/);
  assert.equal(draft('Generate a video with HyperFlow H3 Flash or Pika H3 Flex',{items}).model,'hyperflow');
  assert.equal(draft('Generate a video with HyperFlow or Pika',{items:[{type:'video'}]}).model,'pika');
  assert.equal(draft('Generate a video with Pika or MiniMax H3 for 4s',{
    models:[...models,{...mini,seconds:[4]}]}).model,'h3');
  assert.equal(draft('Make a video with Pika, HyperFlow or MiniMax H3',{items}).model,'pika');
  assert.equal(draft('Buat video pakai Pika atau HyperFlow',{items}).model,'pika');
  assert.equal(draft('Make a video with Pika / HyperFlow',{items}).model,'pika');
  assert.throws(()=>draft('Generate a video with Pika H3 and MiniMax H3 of red or blue water'),/one generation model/);
  assert.throws(()=>draft('Make a video using Pika H3 or HyperFlow H4'),/match that model/);
});

test('HyperFlow uses images for Omni and requires a first frame in frames mode',()=>{
  const q='Generate a video with HyperFlow H3 Flash';
  assert.equal(draft(q).mode,'text');
  assert.deepEqual(draft(q+' for 30 seconds from @Image-9',{items:refs}),{
    kind:'video',model:'hyperflow',mode:'omni',seconds:15,totalSeconds:30,parts:[15,15]});
  for(const n of [1,2])assert.equal(draft(q+' in frames mode',{items:refs.slice(0,n)}).mode,'frames');
  assert.throws(()=>draft(q+' with a last frame',{items:refs.slice(0,1)}),/first frame/);
  assert.throws(()=>draft(q+' with guide frames',{items:refs}),/guide frames/);
  assert.throws(()=>draft(q+' in Omni'),/at least one image/);
  for(const type of ['audio','video']){
    const items=[{type}];
    assert.throws(()=>draft(q,{items}),/HyperFlow H3 Flash accepts image references only/);
    assert.throws(()=>draft('Generate video with Pika H3',{items,modelOverride:'hyperflow'}),/image references only/);
    assert.equal(draft('Generate a video',{items:[refs[0],...items],preferredModel:'hyperflow'}).model,'pika');
  }
  assert.throws(()=>draft(q,{items:[...refs,refs[0]]}),/up to 9/);
});

test('Ming supports eight image edits and Chat admits nine image attachments for HyperFlow',()=>{
  const image=items=>draft('Generate an image with Ming Image 0.2 Design',{kind:'image',items});
  assert.deepEqual(image([]),{kind:'image',model:'ming',mode:'text'});
  assert.deepEqual(image(refs.slice(0,8)),{kind:'image',model:'ming',mode:'edit'});
  assert.throws(()=>image(refs),/up to 8/);
  assert.throws(()=>image([{type:'video'}]),/image files/);
  assert.equal(chatFileLimit(refs),9);
  assert.equal(refs[8].tag,'@Image-9');
  assert.throws(()=>chatFiles(files(10)),/nine images/);
  const mixed=[...refs.slice(0,8),{type:'audio'}];
  assert.equal(chatFileLimit(mixed),8);
  assert.throws(()=>checkChatFiles(mixed),/eight mixed/);
});
