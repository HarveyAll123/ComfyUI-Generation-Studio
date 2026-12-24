import {test} from 'node:test';
import {strict as assert} from 'node:assert';
globalThis.document={querySelectorAll:()=>[]};
const {messages,storyboard,preset,readReply,conversationContext}=await import('../local_generation_studio/web/assistant.mjs');
delete globalThis.document;

test('settings import keeps supported fields, without implicit adapters',()=>{
  const p=preset({name:'Director',prediction:{fields:[
    {key:'llm.prediction.temperature',value:.3},
    {key:'llm.prediction.topPSampling',value:.8},
    {key:'llm.prediction.systemPrompt',value:'Keep prompts short.'},
    {key:'llm.prediction.stopStrings',value:['EOS']},
    {key:'llm.load.contextLength',value:8192},
    {key:'unknown',value:5}
  ]}});
  assert.deepEqual(p.settings,{context:8192,temperature:.3,topP:.8,system:'Keep prompts short.',stop:['EOS'],template:''});
  assert.deepEqual(p.adapters,[]);
  assert.equal(p.notices.length,1);
  assert.throws(()=>preset({adapters:['bad.gguf']}));
});
test('storyboard plans are validated and reduced to review fields',()=>{
  const scenes=storyboard('Example\n[{"prompt":"Keep @Image-1","seconds":16,"transition":"continue","render":true,"executable":"no"}]');
  assert.deepEqual(scenes,[{title:'Scene 1',prompt:'Keep @Image-1',seconds:16,transition:'continue',kind:'video'}]);
  assert.deepEqual(storyboard('[{"prompt":{} }]'),[]);
  assert.deepEqual(storyboard('Please provide a brief.'),[]);
});
test('conversation includes brief, continuity and reference labels only',()=>{
  const data=messages({mode:'prompt',kind:'image',useEditor:true},[{role:'user',content:'hi',junk:'skip'}],'preserve @image_1',
    {kind:'image',refs:[{tag:'@Image-1',name:'sample.png'}]}, {brief:'Ocean',continuity:'Dusk'});
  assert.match(data[0].content,/cannot see/);
  assert.deepEqual(data[1],{role:'user',content:'hi'});
  assert.match(data[2].content,/Ocean.*Dusk/);
  assert.match(data[2].content,/sample\.png/);
  assert.match(data[2].content,/@image_1/);
});

test('ordinary turns ignore the editor and unrelated project settings',()=>{
  const editor={kind:'audio',prompt:'Stale soundscape',refs:[]};
  const data=messages({mode:'chat',kind:null,useEditor:false},[],'What are you able to do?',editor,{brief:'A storm'});
  assert.equal(data.at(-1).content,'What are you able to do?');
  assert.doesNotMatch(JSON.stringify(data),/A storm|Stale soundscape|improved generation prompt/);
  const legacy=[{role:'user',content:'hi'},{role:'assistant',mode:'prompt',content:'Stale soundscape'}];
  assert.deepEqual(conversationContext(legacy),[]);
  const fresh=[{role:'user',content:'Describe a still'},{role:'assistant',content:'Image of a harbor'}];
  assert.deepEqual(conversationContext([...legacy,...fresh]),fresh);
});

test('Chat handles a model-inferred medium and preserves questions and stories',()=>{
  const draft=readReply('[[studio:video]] A single slow tracking shot.',{mode:'chat'});
  assert.equal(draft.kind,'video');
  assert.equal(draft.content,'A single slow tracking shot.');
  assert.equal(readReply('Once upon a time.',{mode:'chat'}).mode,'chat');
  assert.equal(readReply('What setting do you prefer?',{mode:'prompt',kind:'audio'}).mode,'chat');
  assert.equal(readReply('What should happen next?',{mode:'plan'}).mode,'chat');
  assert.equal(readReply('[{"prompt":"Sunrise"}]',{mode:'plan'}).mode,'plan');
});

test('formatting leaves usable prompt text, numbered tags and paths intact',async()=>{
  const {cleanText}=await import('../local_generation_studio/web/chat-format.mjs');
  assert.equal(cleanText('**Warm** *light* -- __dawn__ @Image_1 --ar 16:9'),'Warm light — dawn @Image_1 --ar 16:9');
  assert.equal(cleanText('C:\\_shots\\frame_01.png'),'C:\\_shots\\frame_01.png');
  assert.equal(cleanText('\\*\\*Draft a storyboard in Director\\*\\*'),'Draft a storyboard in Director');
  assert.equal(cleanText('**Shot one**\n--\n> Blue hour'),'Shot one\n\nBlue hour');
});
test('formatting and malformed model headers never turn a clarification into a job',()=>{
  const intent={mode:'prompt',kind:'image'};
  for(const body of ['**Which image?**','_Which image?_','[[title:Broken] A city','[[studio:other]] Scene'])
    assert.equal(readReply(body,intent).mode,'chat');
});
