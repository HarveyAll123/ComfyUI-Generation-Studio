import {test} from 'node:test';
import {strict as assert} from 'node:assert';
globalThis.document={querySelectorAll:()=>[]};
const {messages,storyboard,preset,readReply,conversationContext,preferredChatProfile}=await import('../local_generation_studio/web/assistant.mjs');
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

test('response controls stay out of visible text and never override the requested medium',async()=>{
  const {displayReply}=await import('../local_generation_studio/web/chat-format.mjs');
  const raw='Here is the result.\n**[[studio:video]]** [[studio:image]] A blue lighthouse.';
  const intent={mode:'prompt',kind:'image',render:true};
  const reply=readReply(raw,intent);
  assert.equal(reply.content,'A blue lighthouse.');
  assert.equal(reply.kind,'image');
  assert.equal(reply.mode,'prompt');
  const old={role:'assistant',mode:'chat',content:'Ready.\n[[Studio: Image]] A yellow umbrella.'};
  const visible=displayReply(old);
  assert.equal(visible.content,'Ready.\nA yellow umbrella.');
  assert.equal(visible.prompt,'A yellow umbrella.');
  assert.equal(visible.kind,'image');
  assert.equal(displayReply({...old,role:'user'}).content,old.content);
  assert.equal(readReply(raw,intent,true).mode,'chat');
  assert.equal(readReply('[[studio:video]]\n\x60\x60\x60markdown\nA green valley.\n\x60\x60\x60',intent).content,'A green valley.');
  for(const uncertain of ['I cannot do that.\n[[studio:video]] Rain.', '[[studio:image]] What time?',
    '\x60\x60\x60markdown\n**Which one?**\n\x60\x60\x60','\x60\x60\x60js\nexample()\n\x60\x60\x60'])
    assert.equal(readReply(uncertain,intent).mode,'chat');
});

test('legacy drafts recover prior user files but never borrow future or deleted tags',async()=>{
  const {turnRefs}=await import('../local_generation_studio/web/chat-history.mjs');
  const ref={id:'original',tag:'@Image-1',name:'gallery.png',type:'image'};
  const changed={...ref,id:'later'};
  const older={role:'user',refs:[ref],content:'Look at this.'};
  const request={role:'user',content:'Make a draft with @image1.',refs:[],files:[]};
  const answer={role:'assistant',mode:'prompt',kind:'image',content:'@image_1 in a blue field.'};
  const future={role:'user',refs:[changed],content:'Another file.'};
  const t={messages:[older,{role:'assistant',content:'OK'},request,answer,future],savedFiles:[changed],fileHistory:[ref]};
  assert.equal(turnRefs(t,answer)[0].id,ref.id);
  request.content='Draft an image.';
  assert.equal(turnRefs(t,request)[0].id,ref.id);
  older.refs=[{...ref,deleted:true}];
  assert.equal(turnRefs(t,answer)[0].missing,true);
  t.messages.splice(0,2);t.fileHistory=[];
  assert.equal(turnRefs(t,answer)[0].missing,true);
  request.content='Make a draft with @image1.';
  assert.equal(turnRefs(t,answer)[0].missing,true);
});

test('new and historical replies keep bare title metadata out of conversation and draft text',async()=>{
  const {displayReply,replyParts}=await import('../local_generation_studio/web/chat-format.mjs');
  const title='[[Corridor Scene Video]]',prompt='Follow @Image-1 through a sunlit corridor.';
  const intent={mode:'prompt',kind:'video',render:true};
  for(const content of [title+'\n'+prompt,title+'\n[[studio:video]] '+prompt,'[[studio:video]]\n'+title+'\n'+prompt]){
    const msg={role:'assistant',mode:'prompt',kind:'video',content,prompt:title+'\n'+prompt};
    const visible=displayReply(msg);
    assert.equal(visible.content,prompt);
    assert.equal(visible.prompt,prompt);
    assert.equal(msg.content,content);
    assert.equal(replyParts(content).prompt,prompt);
    assert.equal(readReply(content,intent).content,prompt);
    assert.equal(conversationContext([msg])[0].content,prompt);
    assert.equal(displayReply({...msg,role:'user'}).content,content);
  }
  assert.equal(readReply(title,{mode:'chat'}).content,'Corridor Scene Video');
  assert.equal(readReply(title+'\nWhich source image?',intent).mode,'chat');
  assert.equal(displayReply({role:'assistant',mode:'chat',content:title+'\nA short note.'}).mode,'chat');
  assert.equal(readReply(title+'\n[{"prompt":"A sunny day"}]',{mode:'plan'}).scenes[0].prompt,'A sunny day');
});

test('shared local profiles follow each chat model and preserve a Studio override',()=>{
  const qwen={id:'qwen4',defaultProfile:'lm-qwen'};
  const base={id:'base'},saved={id:'lm-qwen',model:'qwen4'},other={id:'lm-gemma',model:'gemma'};
  const mine={id:'mine',model:'qwen4'}, choices=[base,saved,other,mine];
  assert.equal(preferredChatProfile(qwen,choices,{}),saved);
  assert.equal(preferredChatProfile(qwen,choices,{qwen4:'mine'}),mine);
  assert.equal(preferredChatProfile(qwen,choices,{qwen4:'lm-gemma'}),saved);
  assert.equal(preferredChatProfile({id:'unassigned'},[base,{id:'custom'}],{}),null);
  assert.equal(preferredChatProfile({id:'another'},choices,{}),base);
});
