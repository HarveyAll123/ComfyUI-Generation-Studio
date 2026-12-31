import {prepareAssistantMemory} from './chat-capacity.mjs?v=f8ea1290f418';
import {installClipboard} from './media-clipboard.mjs?v=9db712bfc336';
import {planRender} from './chat-render-settings.mjs?v=b9facbacb95e';
import {editCapabilities,editPresets} from './edit-size.mjs?v=a4e79d0a022d';
import {mountAudio} from './audio.mjs?v=80fedc352199';
import {mountAssistant} from './assistant.mjs?v=764c81c73a55';
import {mountRemote} from './remote.mjs?v=0536d742eddb';
import {mountDirector} from './director.mjs?v=97fcfe9edde4';
import {active,createGraph,displayTags,issue,mapMentions,ratios,resolveAuto,steps,template} from './graph.mjs?v=671692c1ecb6';
import {restoreMedia,inspect} from './reuse-media.mjs?v=83abf05ab2eb';
import {captureDraft,draftSettings,resolveDraft} from './drafts.mjs?v=cdc08b3468e5';
import {upload,recentFiles,view} from './queue.mjs?v=6657fce4c1e3';
import {$,toast,icon} from './ui.mjs?v=f87a5839c03a';

// Only the local editor/compiler constructs graphs. Chat and paired devices
// can propose values in a small schema, never a workflow or an endpoint.
export function mountSuite(editor){
  const {jobs}=editor;
  let current='creator',last='creator',audio,chat,director,remote,assistantBusy=false;
  const panels=['audio','assistant','director','remote'];
  const tabs=[...document.querySelectorAll('body>header nav button')];
  function open(name){
    if(current!==name){
      for(const media of $(current==='creator'?'creator':current+'Panel').querySelectorAll('video,audio'))media.pause();
      if(current==='director')director?.cover();
      if(current==='assistant')chat?.cover();
    }
    current=name;
    if(name==='creator'||name==='audio')last=name;
    $('creator').hidden=name!=='creator';$('workspaceQueue').hidden=name==='creator';
    for(const id of panels)$(id+'Panel').hidden=id!==name;
    for(const tab of tabs){
      const selected=tab.dataset.space?tab.dataset.space===name:name==='creator'&&tab.dataset.kind===editor.get()?.kind;
      tab.classList.toggle('active',selected);tab.setAttribute('aria-pressed',String(selected));
    }
    if(name==='audio')window.dispatchEvent(new Event('studio-open-audio'));
    if(name==='assistant')chat?.refresh();
    if(name==='director')director?.refresh();
    if(name==='remote'){remote?.refresh?.();audio?.refresh().catch(e=>toast(e.message))}
    if(name==='director')Promise.resolve(audio?.refresh()).then(()=>{
      if(current==='director')director?.modelUpdate?.();
    }).catch(e=>toast(e.message));
  }
  function draft(){
    if(last==='audio'&&audio)return audio.getDraft();
    const s=editor.get();
    if(!s)return {kind:'image',mode:'text',model:'',prompt:'',refs:[]};
    const tags=displayTags(s);
    return {kind:s.kind,mode:s.mode,model:s.model,prompt:s.prompt,seconds:s.seconds,settings:draftSettings(s),
      refs:active(s).flatMap((file,i)=>(tags.get(file)?.length?tags.get(file):['Frame '+(i+1)]).map(tag=>({
        tag,type:tag.startsWith('@Audio')?'audio':file.type,name:file.file?.name||file.name,description:file.nickname||''})))};
  }
  // Chat tags are permanent within a conversation. The local generator only
  // sees the requested subset and uses compact numbering for those inputs.
  function workflowPrompt(text,items,mode){
    const numbers={image:0,video:0,audio:0},aliases=new Map();
    for(const item of items){
      const index=++numbers[item.type];
      const name=item.type[0].toUpperCase()+item.type.slice(1);
      aliases.set(item.tag,mode==='frames'?(index===1?'the first frame':'the last frame'):'@'+name+'-'+index);
    }
    return mapMentions(text,tag=>{
      if(!aliases.has(tag))throw Error('Add '+tag+' to the draft or remove its tag.');
      return aliases.get(tag);
    });
  }
  async function applyMedia(text,target,items,options={}){
    const kind=target==='audio'?'audio':target.startsWith('video')?'video':'image';
    const mode=target==='audio'||target.endsWith('-text')?'text':target==='video-frames'?'frames':kind==='image'?'edit':'omni';
    const wanted=mode==='text'?[]:items.filter(x=>mode==='omni'||x.type==='image');
    const question=options.brief||text;
    if(kind==='audio'&&!audio.models().length)await audio.refresh();
    const plan=planRender({question,kind,items:wanted,models:models(),modeOverride:mode,
      preferredModel:draft().kind===kind?draft().model:undefined,modelOverride:options.model});
    if(plan.parts){
      await renderChat(plan,text,wanted,question,crypto.randomUUID(),()=>{
        if(current!=='assistant')throw Error('Chat closed before the draft was ready.');
      },false);
      open('director');toast('Sequence ready in Director. Review the clips before generating.');return;
    }
    if(kind==='audio'){
      if(await audio.restore({...plan,prompt:text,random:true}))open('audio');
      return;
    }
    const p=editor.profiles().find(x=>x.kind===kind&&x.id===plan.model);
    const refs=[];
    let handedOff=false;
    try{
      await readChatFiles(wanted,p,refs);
      const prompt=mode==='text'?text:workflowPrompt(text,wanted,mode);
      const settings={...plan.settings};
      if(settings.pixels!=null||settings.draft!=null)settings.autoResolution=false;
      if(plan.seconds)Object.assign(settings,{seconds:plan.seconds,autoDuration:false});
      if(plan.ratio)Object.assign(settings,{ratio:plan.ratio,autoRatio:false});
      if(plan.audio!=null)settings.audio=plan.audio;
      if(plan.flashSteps!=null)settings.flashSteps=plan.flashSteps;
      const state={...editor.blank(kind,mode,p.id),profile:p,prompt,audio:!!p.audio,...settings};
      if(mode==='frames'){state.first=refs[0];state.last=refs[1]||null}
      else state.refs=refs;
      const problem=issue({...state,...resolveAuto(state)},false);
      if(problem)throw Error(problem);
      if(current!=='assistant')throw Error('Chat closed before the draft was ready.');
      handedOff=await editor.chatDraft({kind,model:p.id,mode,prompt,settings},refs);
      if(handedOff){open('creator');toast('Draft ready. Review the prompt and references, then click Generate.')}
    }finally{if(!handedOff)for(const ref of refs)URL.revokeObjectURL(ref.url)}
  }
  async function readChatFiles(items,p,refs,check=()=>{}){
    for(const {file,type,description} of items){
      check();
      const url=URL.createObjectURL(file);
      const item={url};refs.push(item);
      Object.assign(item,await inspect(file,type,url),{nickname:String(description||'').slice(0,52)});
      // Keep standalone audio tags stable when a reference video also has sound.
      if(type==='video'&&(p.audioRefs===false||items.some(x=>x.type==='audio')))item.sound=false;
    }
  }
  async function attach(files){
    if(last==='audio')throw Error('Select Edit, Frames or Omni in the main editor first.');
    const s=editor.get();
    if(!s||!['edit','frames','omni'].includes(s.mode))throw Error('Select Edit, Frames or Omni in the main editor first.');
    const slot=s.mode!=='frames'?'refs':!s.first?'first':s.profile.last!==false&&!s.last?'last':null;
    if(!slot)throw Error('Replace existing frames in the editor.');
    if(slot!=='refs'&&files.length>1)throw Error('Choose a single image for this frame.');
    await editor.attach(s,slot,files);
    chat?.refresh();
  }
  async function capture(){
    if(last==='audio')return audio.getDraft();
    const s=editor.get();
    if(!s)throw Error('Open Models and finish setup first.');
    const snapshot={...s,refs:s.refs.slice(),guides:s.guides.slice()};
    for(const file of active(snapshot)){
      if(file.missing)throw Error('Replace missing references in the editor first.');
      await upload(file);
    }
    return captureDraft(snapshot,s.seed);
  }
  async function prepare(request,local){
    const {kind,model,mode='text',prompt}=request;
    if(kind==='audio')return audio.prepare(request);
    const p=editor.profiles().find(x=>x.kind===kind&&x.id===model&&x.modes.includes(mode));
    if(!p)throw Error('This model or mode is unavailable. Scan Models and review the scene.');
    const s={...editor.blank(kind,mode,model),audio:!!p.audio,...draftSettings(request.settings),profile:p,prompt};
    s.autoResolution=request.settings?.autoResolution??(request.settings?.pixels==null&&request.settings?.draft==null);
    if(p.id==='hyperflow'&&request.flashSteps!=null)s.flashSteps=request.flashSteps;
    if(request.guides?.length&&!p.guides)throw Error('This model cannot use the saved timeline guides.');
    if(request.last&&p.last===false)throw Error('This model cannot use a last frame.');
    if(kind==='image')s.pixels=Math.min(s.pixels,p.maxPixels||2048);
    if(request.ratio&&request.ratio!=='auto'){
      if(!ratios.includes(request.ratio))throw Error('Unsupported aspect ratio.');
      if(mode!=='edit'||editCapabilities(s).ratio){s.ratio=request.ratio;s.autoRatio=false}
    }
    if(kind==='video'){
      if(request.seconds&&request.seconds!=='auto'){s.seconds=Number(request.seconds);s.autoDuration=false}
      if(typeof request.audio==='boolean')s.audio=request.audio;
      if(s.audio===true&&!p.audio)throw Error('This model cannot output sound.');
    }
    const refs=request.refs||[],frames=mode==='frames';
    if(mode==='text'&&refs.length||frames&&(refs.length>2||refs.some(x=>x.type!=='image')||p.last===false&&refs.length>1))
      throw Error('Review the references for this input mode.');
    if(local){
      if(frames){s.first=refs[0];s.last=refs[1]||null}
      else s.refs=refs;
    }else Object.assign(s,await restoreMedia({...request,refs:frames?[]:refs,
      first:frames?(request.first||refs[0]):null,last:frames?(request.last||refs[1]):null}));
    // A model's invented shot timings must not change the requested duration.
    if(local)s.autoPrompt=local.question;
    Object.assign(s,resolveAuto(local?{...s,prompt:local.question}:s));
    const problem=issue(s);if(problem)throw Error(problem);
    if(local)for(const file of active(s)){local.check();await upload(file)}
    let base;
    if(!p.build){
      const response=await fetch('./graphs/'+template(s)+'.json',{cache:'no-store'});
      if(!response.ok)throw Error('Missing local workflow template.');
      base=await response.json();
    }
    const [a,b]=crypto.getRandomValues(new Uint32Array(2));
    const seed=s.random?(a%65536)*4294967296+b:Number(s.seed);
    return {graph:createGraph(base,s,seed),kind,model,mode,modelName:p.name,steps:steps(s),seed,recipe:captureDraft(s,seed)};
  }
  const models=()=>[...editor.profiles(),...(audio?.models()||[])].map(p=>{
    const {id,name,kind,modes,seconds,maxRefs,audio,first,last,guides,audioRefs,videoRefs,requiresFirst}=p;
    const sizes=kind!=='image'?[]:p.maxPixels===512?[512]:
      (id==='h3'?[1024,2048,3072,4096]:[1024,1536,2048]).filter(n=>n<=(p.maxPixels||2048));
    const editSizes=kind==='image'&&editCapabilities({model:id,profile:p}).resolution?editPresets({model:id,profile:p}):[];
    return {id,name,kind,stepCount:p.stepCount||p.steps,modes,seconds,maxRefs,audio,first,last,guides,audioRefs,videoRefs,requiresFirst,ratios,sizes,editSizes,formats:p.formats,
      editRatio:kind==='image'&&editCapabilities({model:id,profile:p}).ratio};
  });
  async function planChat(question,kind,items,describedAudio){
    if(kind==='audio'){
      if(!audio)throw Error('Open Audio and check the local audio setup.');
      if(!audio.models().length)await audio.refresh();
    }
    const preferred=kind==='audio'?audio.getDraft():editor.get();
    return planRender({question,kind,items,models:models(),describedAudio,
      preferredModel:preferred?.kind===kind?preferred.model:undefined});
  }
  async function renderChat(plan,prompt,items,question,id,check,run=true){
    const refs=[];
    try{
      check();
      if(plan.kind!=='audio'){
        const p=editor.profiles().find(x=>x.id===plan.model&&x.kind===plan.kind&&x.modes.includes(plan.mode));
        if(!p)throw Error('The selected model is no longer available. Rescan Models.');
        await readChatFiles(items,p,refs,check);
      }
      if(plan.kind==='audio')mapMentions(prompt,()=>{throw Error('Describe the sound in words for this text-only audio model.')});
      else prompt=workflowPrompt(prompt,items,plan.mode);
      const paragraphs=prompt.split(/\n\s*\n/).map(line=>line.trim()).filter(Boolean);
      const parts=plan.parts&&paragraphs.length===plan.parts.length?paragraphs:null;
      const spec=await prepare({...plan,prompt:parts?.[0]||prompt,refs},{question,check});
      await check.authorize?.();
      check();
      if(plan.parts){
        const {note}=director.addSequence({...spec.recipe,prompt},plan,parts,id,run);
        return {name:spec.modelName,group:id,note,parts:plan.parts.map((seconds,index)=>({
          group:id,index,kind:plan.kind,mode:spec.mode,name:spec.modelName,seconds,status:'waiting'
        }))};
      }
      const jobId=jobs.enqueue(spec,'chat:'+id);
      return {id:jobId,status:'queued',name:spec.modelName,mode:spec.mode,
        seconds:spec.kind==='image'?null:spec.recipe.settings.seconds};
    }finally{for(const ref of refs)URL.revokeObjectURL(ref.url)}
  }
  function openChatResult(id){
    const result=recentFiles().find(r=>(r.jobKey||r.id)===id);
    if(!result)return toast('Open Library to find older results.');
    editor.openResult(result);
  }
  function navigate(target){
    switch(target){
      case 'phone':open('remote');break;
      case 'director':open('director');break;
      case 'audio':open('audio');break;
      case 'image':case 'video':tabs.find(b=>b.dataset.kind===target)?.click();break;
      case 'language':chat.openModels();break;
      case 'models':$('library').click();break;
      case 'queue':$('tasks').click();break;
      case 'library':open('creator');$('recent').click();break;
      case 'workflow':chat.cover();$('back').click();break;
    }
  }
  async function runDirector(action,scenes,priorIds){
    if(!director)throw Error('Director is unavailable. Check setup in Models.');
    const project=director.project().id;
    if(['append','create'].includes(action)&&scenes?.some(s=>s.kind==='audio')&&!audio?.models().length)
      await audio?.refresh();
    if(project!==director.project().id)throw Error('Return to the original project before adding scenes.');
    return director.runChat(action,scenes,priorIds);
  }
  const shared={icon,toast,recentFiles,view,models,openQueue:()=>$('tasks').click(),openEditor:()=>open(last),
    remoteOutcome:(kind,status)=>remote?.outcome?.(kind,status),
    openDirector:()=>open('director'),busy:()=>jobs.busy()||!!director?.busy(),getDraft:draft,
    applyPrompt(text){open(last);try{if(last==='audio')audio.applyPrompt(text);else editor.prompt(text)}catch(e){toast(e.message)}},
    project:()=>director?.project(),revise(text){director?.revise(text);open('director')},plan(scenes){const added=director?.plan(scenes);if(added)open('director');return added}};
  function mount(fn,name,api){
    try{return fn($(name+'Panel'),{...shared,...api})}
    catch(error){$(name+'Panel').textContent='Could not start this workspace. '+error.message;console.error(error)}
  }
  window.addEventListener('studio-assistant-busy',e=>{assistantBusy=!!e.detail});
  $('workspaceQueue').onclick=shared.openQueue;
  for(const tab of tabs){
    tab.title=tab.textContent.trim();tab.setAttribute('aria-label',tab.title);
    tab.addEventListener('click',()=>open(tab.dataset.space||'creator'));
  }
  $('languageModels').onclick=()=>{$('modelsDialog').close();open('assistant');chat?.openModels()};
  $('audioModels').onclick=()=>{$('modelsDialog').close();open('audio')};
  function sendToChat(record){
    if(!chat)return toast('Chat is unavailable. Check setup and reopen Studio.');
    chat.chooseConversation(record,()=>open('assistant'));
  }
  audio=mount(mountAudio,'audio',{enqueue:jobs.enqueue,sendToChat});
  director=mount(mountDirector,'director',{capture,prepare,watchSequence:jobs.watchSequence,
    sequenceFailure:()=>editor.notices?.failed(()=>open('director')),enqueue:jobs.enqueue,jobs:jobs.jobs,cancel:jobs.cancel,
    protected:editor.protected,assistantBusy:()=>assistantBusy,
    restore(recipe){if(recipe.kind==='audio'){open('audio');return audio.restore(recipe)}
      open('creator');return editor.restore(recipe)}});
  chat=mount(mountAssistant,'assistant',{attach,applyMedia,planChat,renderChat,navigate,runDirector,
    loadAudio:()=>audio?.refresh(),sequenceStatus:(...args)=>director?.sequenceStatus(...args),privacy:editor.privacy,jobs:jobs.jobs,openResult:openChatResult,
    notifyChat(failed,select){
      shared.remoteOutcome('chat',failed?'failed':'completed');
      const jump=()=>{
        for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
        open('assistant');select();
      };
      if(failed)editor.notices?.failed(jump,true);
      else editor.notices?.reply(jump);
    },
    async attachOutput(r){
    const response=await fetch(view(r.file),{redirect:'error'});
    if(!response.ok)throw Error('Original file unavailable.');
    const blob=await response.blob();
    await attach([new File([blob],r.file.filename,{type:blob.type})]);
  },checkMemory:prepareAssistantMemory});
  async function phoneCommand(task,req,check,device){
    await check();
    if(task==='attachSaved')return {type:chat.lookupPhoneInput(req.id,device).type};
    if(task==='chat'&&chat?.remoteCommand){
      const state=await chat.remoteCommand(req,check,device);
      if(req.action==='preview'||state.videoChoice)return state;
      const byId=new Map(jobs.jobs().map(j=>[j.id,j]));
      // Resolve only results linked to turns in this visible conversation.
      let remaining=24;
      for(const turn of [...state.messages].reverse()){
        if(!turn.jobIds?.length)continue;
        turn.outputs=[];
        for(const id of turn.jobIds){
          if(!remaining)break;
          const job=byId.get(id);
          if(!job)continue;
          remaining--;
          const {kind,status,file}=job;
          turn.outputs.push({kind,status,filename:file?.subfolder==='H3_Studio'?file.filename:undefined});
        }
      }
      return state;
    }
    if(task==='director'&&director?.remoteCommand)return director.remoteCommand(req,check,device);
    if(task==='queue'){
      return {jobs:jobs.jobs().filter(j=>['running','queued'].includes(j.status)).slice(0,60)
        .map(j=>({kind:j.kind,status:j.status,progress:j.progress||0,source:j.sourceId?.startsWith('chat:')?'Chat':
          j.sourceId?.startsWith('phone:')?'Phone':j.sourceId?.startsWith('director:')?'Director':'Studio'}))};
    }
    if(task==='recipe'){
      const {file,modified,kind}=req;
      const saved=recentFiles().find(r=>r.file.subfolder===file.subfolder&&r.file.filename===file.filename&&
        r.kind===kind&&r.finished>=modified-5000);
      const result=await resolveDraft({...saved,file,modified,kind},AbortSignal.timeout(9000));
      if(!result?.recipe)throw Error('No prompt was saved for this file.');
      const {model,mode,prompt,settings={}}=result.recipe;
      return {model,mode,kind,prompt:String(prompt||'').slice(0,12000),settings:{
        ...draftSettings(settings),format:settings.format},references:!!(result.recipe.refs?.length||result.recipe.first)};
    }
    throw Error('This workspace is unavailable. Check Studio on the computer.');
  }
  remote=mount(mountRemote,'remote',{bridge:editor.bridge,phoneCommand,loadAudioModels:()=>audio?.loadModels(),busy:()=>assistantBusy||shared.busy(),jobs:jobs.jobs,cancel:jobs.cancel,submit:async(req,sourceId,verify,device)=>{
    if(!['video','image','audio'].includes(req.kind))throw Error('Choose a supported model.');
    const {kind,model,mode,prompt,refs,seconds,ratio,audio}=req;
    const {seed,pixels,steps,draft,format}=req.options||{};
    const settings={random:seed==null,seed,draft,format,
      ...(mode==='edit'?{editResolution:pixels}:{pixels}),...(model==='hyperflow'?{flashSteps:steps}:{steps})};
    const request={kind,model,mode,prompt,refs,seconds,ratio,audio,settings};
    if(!refs?.some(r=>r.savedId)){
      const spec=await prepare(request);
      await verify?.();return jobs.enqueue(spec,sourceId);
    }
    // Resolve historical Chat files on this PC only at submission. Preserve
    // ordering when other slots contain new uploads or Library selections.
    await verify();
    const sources=refs.map(ref=>ref.savedId?chat.lookupPhoneInput(ref.savedId,device):null);
    const check=()=>{
      refs.forEach((ref,i)=>{
        if(ref.savedId&&(chat.lookupPhoneInput(ref.savedId,device)!==sources[i]||ref.type!==sources[i].type))
          throw Error('Review the changed attachments in Chat.');
      });
    };
    const checked=[];
    try{
      const profile=editor.profiles().find(p=>p.kind===kind&&p.id===model&&p.modes.includes(mode));
      if(!profile||mode==='text')throw Error('Review the selected model and inputs.');
      await readChatFiles(sources.filter(Boolean),profile,checked,check);
      const uploaded=await restoreMedia({refs:refs.filter(r=>!r.savedId)});
      let oldIndex=0,newIndex=0;
      request.refs=refs.map(ref=>{
        if(!ref.savedId)return uploaded.refs[newIndex++];
        const file=checked[oldIndex++];
        if(file.type==='video')file.sound=false;
        return file;
      });
      await verify();check();
      const spec=await prepare(request,{question:prompt,check});
      await verify();check();
      return jobs.enqueue(spec,sourceId);
    }finally{for(const item of checked)URL.revokeObjectURL(item.url)}
  }});
  if(remote?.outcome)jobs.onOutcome?.(remote.outcome);
  installClipboard({toast,
    destination:()=>current==='creator'?editor.get():current==='assistant'?chat?.destination():current,
    paste(files){
      if(document.querySelector('dialog[open]'))throw Error('Close the dialog before pasting media.');
      if(current==='creator')return editor.paste(files);
      if(current==='audio'||current==='director'){
        open('assistant');
        toast('Use the attachment in Chat to develop a prompt or storyboard.');
      }
      if(current==='assistant')return chat.addFiles(files);
      throw Error('Open Chat, Image or Video to paste media.');
    }
  });
  return {open,sendToChat,audioResult:(record,choose)=>audio?.result(record,choose),active:()=>current};
}
