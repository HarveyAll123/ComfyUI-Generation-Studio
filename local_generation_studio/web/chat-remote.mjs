import {activeHistory,turnRequest,turnRefs} from './chat-history.mjs?v=9fd537eb3fa5';
import {phoneDraftPlan} from './phone-draft.mjs?v=259d01c598d7';
import {getType} from './reuse-media.mjs?v=83abf05ab2eb';
import {cleanText,displayReply,resolvedBrief} from './chat-format.mjs?v=05583fe5a86e';
import {namedModel,planRender} from './chat-render-settings.mjs?v=b9facbacb95e';

// A projection of one requested folder only. Never serialize a session, model
// descriptor, composer, raw file, user profile or an internal runtime error.
const safeId=id=>typeof id==='string'&&/^[a-zA-Z0-9:_-]{1,96}$/.test(id);
const validTag=tag=>typeof tag==='string'&&/^@(Image|Video|Audio)-\d{1,6}$/.test(tag);
const label=(value,max=100)=>String(value||'').split(/[\\/]/).at(-1).slice(0,max);
const size=data=>new TextEncoder().encode(JSON.stringify(data)).length;
export function remoteError(error){
  const text=String(error?.message||error||'');
  if(!text||text.length>360||/[\\/]|\b(?:token|password|key|localhost|traceback|authorization)\b/i.test(text))
    return 'Studio could not finish this request. Check Chat on the computer.';
  return text;
}

// A turn handle changes on every reply. Bind a validated phone handle to
// the immutable attachment ID instead. Never persist a device, an input
// handle or an original file in chat metadata.
const phoneInputs=new Map();
export function rememberPhoneInputs(items,handles,device){
  if(!device||!Array.isArray(handles)||items.length!==handles.length)return;
  items.forEach(({id,file},index)=>{
    const handle=handles[index];
    if(!id||!file?.size||!/^[0-9a-f]{24}$/.test(handle))return;
    phoneInputs.set(id,{device,handle,size:file.size});
    if(phoneInputs.size>512)phoneInputs.delete(phoneInputs.keys().next().value);
  });
}
// Desktop-only, scoped to one paired device, project, folder and exact
// attachment. Never hold a File here or send its persistent ID to the phone.
export function savedPhoneInputs(){
  const handles=new Map(),keys=new Map();
  function source(project,thread,hidden,device,item){
    const size=item?.file?.size;
    if(!thread?.remoteId||!device||!item?.id||item.deleted||item.missing||!size||size>24*1024*1024)return;
    const record={project,thread:thread.remoteId,hidden,device,id:item.id,tag:item.tag,type:item.type};
    const key=JSON.stringify(record);
    let savedId=keys.get(key);
    if(!savedId){
      savedId=Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,'0')).join('');
      keys.set(key,savedId);
    }
    handles.delete(savedId);
    handles.set(savedId,record);
    if(handles.size>1024){
      const first=handles.keys().next().value;
      keys.delete(JSON.stringify(handles.get(first)));
      handles.delete(first);
    }
    return {savedId,size};
  }
  return {source,lookup:(key,device)=>device&&handles.get(key)?.device===device?handles.get(key):null};
}
function phoneRef(item,device,savedSource){
  const ref={tag:item.tag,name:label(item.name,140)};
  const saved=phoneInputs.get(item.id);
  if(!item.deleted&&!item.missing&&(!saved||saved.device===device)){
    const source=savedSource?.(item);
    if(saved)ref.source={inputId:saved.handle,size:saved.size,...source};
    else if(source)ref.source=source;
  }
  return ref;
}

// Derive only from a sent turn. Unsent desktop proposals stay on the PC.
// Never let a model-written prompt select a workflow or override its settings.
function draftFor(msg,request,models,text){
  const kind=msg.kind;
  const question=msg.brief||request?.content||'Draft';
  const items=msg.refs||request?.refs||[];
  const prompt=cleanText(msg.prompt||msg.content);
  const draft={kind};
  if(prompt!==text)draft.prompt=prompt;
  try{
    const preferredModel=models.find(m=>m.kind===kind&&(m.name===msg.job?.name||m.id===msg.job?.model))?.id;
    const plan=planRender({question,kind,items,models,preferredModel,describedAudio:true});
    draft.mode=plan.mode;
    if(safeId(plan.model))draft.model=plan.model;
    if(plan.parts)draft.parts=plan.parts.length;
    draft.settings={...plan.settings,ratio:plan.ratio,seconds:plan.totalSeconds||plan.seconds,audio:plan.audio,flashSteps:plan.flashSteps};
  }catch{
    draft.mode=phoneDraftPlan(question,items,models,{kind}).mode;
    // Keep the text usable when a model has since been removed. Require a
    // deliberate model choice instead of silently switching to another model.
    try{
      const model=namedModel(question,models);
      if(safeId(model))draft.model=model;
    }catch{draft.chooseModel=true}
  }
  return draft;
}
export function remoteChatState({device,threads,hidden,selected,titleOf,summary,jobId,settings,items,savedItems,savedSource,pending,revisionIndex,turns,models,model,error,busy,stage,mediaModels=[]}){
  if(selected&&!threads.includes(selected))throw Error('Chat unavailable. Choose another conversation.');
  const id=selected?.remoteId||'';
  const list=threads.slice(0,60);
  if(selected&&!list.includes(selected))list.push(selected);
  const saved=(savedItems||selected?.savedFiles||[]).filter(r=>!r.missing&&validTag(r.tag)).slice(-256);
  const reserved=[...(selected?.savedFiles||[]),...(selected?.fileHistory||[]),...items].map(r=>r.tag);
  const references=saved.map(r=>phoneRef(r,device,savedSource));
  const available=(models||[]).filter(m=>!m.adapter&&safeId(m.id)&&m.locations?.length);
  const current=available.find(m=>m.id===model);
  const modelChoice=m=>({id:m.id,name:label(m.name),vision:!!m.vision,audio:!!m.audio,
    size:Number.isSafeInteger(m.size)&&m.size>0?m.size:0});
  const page={
    hidden:!!hidden,
    threads:list.map(t=>({id:t.remoteId,title:label(titleOf(t),90)||'New chat',custom:!!t.title})),
    thread:id,messages:[],busy:!!busy,model:current?.id||'',modelName:label(current?.name),
    models:available.slice(0,48).map(modelChoice),
    tags:saved.map(r=>r.tag),reservedTags:[...new Set(reserved.filter(validTag))].slice(0,512),
    references,
    ...settings
  };
  if(current&&!page.models.some(m=>m.id===model))page.models.push(modelChoice(current));
  if(error)page.error=remoteError(error);
  if(busy&&pending&&revisionIndex!=null){
    page.revising=true;
    page.stage='Generating reply…';
  }else if(busy&&stage)page.stage=remoteError(stage);
  // Protect room for job status and output labels under the relay's 235 kB
  // envelope. Prefer complete recent turns over silently cutting an answer.
  if(size(references)>48000)page.references=references.slice(-64);
  let remaining=195000-size(page);
  const messages=(selected?.messages||[]).slice(0,page.revising?revisionIndex:undefined);
  const context=activeHistory(messages),active=new Set(context);
  if(pending)messages.push(pending);
  for(const msg of messages.reverse()){
    if(!['assistant','user'].includes(msg.role))continue;
    const request=turns?.get(msg)?.request||turnRequest(selected,msg);
    const display=displayReply(msg,request);
    const text=summary(display);
    const record={role:msg.role,text:[text,msg.notice, msg.held&&remoteError(msg.held)].filter(Boolean).join('\n\n')};
    if(msg.incomplete)record.incomplete=true;
    if(msg!==pending&&!active.has(msg))record.earlier=true;
    else if(['edit','regenerate'].includes(msg.revisionKind))record.revisionKind=msg.revisionKind;
    if(msg.role==='assistant'&&['director','phone','queue','library'].includes(msg.target)){
      record.target=msg.target;
      if(msg.target==='director'&&['project','selected','preview','export'].includes(msg.review))record.review=msg.review;
    }
    const turn=turns?.get(msg)?.turn;
    if(turn)record.turn=turn;
    if(msg.files?.length)record.files=msg.files.slice(0,9).map(v=>label(v,140));
    if(msg.job)record.jobIds=(msg.job.parts||[msg.job]).map(jobId).filter(safeId).slice(0,64);
    if(msg.role==='assistant'&&display.mode==='prompt'&&!msg.incomplete&&['image','video','audio'].includes(display.kind)){
      const inputs=turnRefs(selected,msg).filter(r=>validTag(r.tag)).slice(0,9);
      const branch=active.has(msg)?context:activeHistory(selected.messages,selected.messages.indexOf(msg));
      const brief=resolvedBrief(branch,msg,mediaModels);
      record.draft=draftFor({...display,brief,refs:inputs.map(({tag,type})=>({tag,type}))},request,mediaModels,record.text);
      if(inputs.length)record.draft.inputs=inputs.map(item=>phoneRef(item,device,savedSource));
      if(size(record)+1>remaining)delete record.draft;
    }
    const cost=size(record)+1;
    if(cost>remaining){
      if(!page.messages.length){
        page.messages.push({role:msg.role,text:'This message is too large for the phone. Open this conversation on your computer to read the full text.'});
      }
      break;
    }
    remaining-=cost;page.messages.unshift(record);
  }
  // An assistant answer at the history boundary may lack its user message.
  // Do not offer an action the phone cannot accurately describe or edit.
  if(page.messages[0]?.role==='assistant')delete page.messages[0].turn;
  return page;
}

// The server resolves the phone's opaque upload IDs. Only accept the exact
// generated input names, and never use a remote URL or caller-supplied path.
export async function phoneFiles(refs,labels=[]){
  if(!Array.isArray(refs)||refs.length>9||refs.length>8&&refs.some(r=>r?.type!=='image'))
    throw Error('Attach up to nine images or eight mixed files per message.');
  const files=[];
  for(const ref of refs){
    if(ref?.library===true){
      if(!/^[\w-]{1,201}\.[a-z0-9]{2,5}$/i.test(ref.name)||!ref.type||getType(ref)!==ref.type||
          !Number.isSafeInteger(ref.size)||ref.size<1||ref.size>96*1024*1024)throw Error('Choose a supported Library file up to 96 MB.');
      const response=await fetch('/api/generation-studio/chat-output',{method:'POST',redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json','X-Studio-Remote':'1'},body:JSON.stringify(ref),signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw Error('Library file changed. Refresh Library and attach it again.');
      const blob=await response.blob();
      if(blob.size!==ref.size)throw Error('Incomplete Library file. Attach it again.');
      const ext=ref.name.split('.').pop().toLowerCase();
      const type=ref.type+'/'+({jpg:'jpeg',mov:'quicktime',mp3:'mpeg',opus:'ogg'}[ext]||ext);
      files.push(new File([blob],ref.name,{type}));
      continue;
    }
    const match=/^phone-[0-9a-f]{32}\.(png|jpg|webp|mp4|wav)$/.exec(ref?.name);
    const type=match&&({mp4:'video',wav:'audio'})[match[1]]||'image';
    if(!match||ref.path!=='H3_Studio/'+ref.name||ref.type!==type)throw Error('Choose a Studio upload.');
    const query=new URLSearchParams({filename:ref.name,subfolder:'H3_Studio',type:'input'});
    const response=await fetch('/api/view?'+query,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(!response.ok||Number(response.headers.get('Content-Length'))>24*1024*1024)throw Error('Upload unavailable. Attach the file again.');
    const blob=await response.blob();
    if(!blob.size||blob.size>24*1024*1024)throw Error('Check the size of your reference.');
    const display=label(labels[files.length],140).replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').trim();
    const extension=display.split('.').pop().toLowerCase().replace(/^jpeg$/,'jpg');
    files.push(new File([blob],display.includes('.')&&extension===match[1]?display:ref.name,{type:blob.type}));
  }
  return files;
}
