// A projection of visible chat turns only. Never serialize a session, model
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

export function remoteChatState({visible,selected,titleOf,summary,jobId,settings,items,models,model,error,busy}){
  const id=selected?.remoteId||'';
  const list=visible.slice(0,60);
  if(selected&&!list.includes(selected))list.push(selected);
  const saved=(selected?.savedFiles||[]).map(r=>r.tag).filter(validTag);
  const reserved=[...saved,...(selected?.fileHistory||[]).map(r=>r.tag),...items.map(r=>r.tag)];
  const available=(models||[]).filter(m=>!m.adapter&&safeId(m.id)&&m.locations?.length);
  const current=available.find(m=>m.id===model);
  const page={
    threads:list.map(t=>({id:t.remoteId,title:label(titleOf(t),90)||'New chat'})),
    thread:id,messages:[],busy:!!busy,model:current?.id||'',modelName:label(current?.name),
    models:available.slice(0,48).map(m=>({id:m.id,name:label(m.name)})),
    tags:saved.slice(-256),reservedTags:[...new Set(reserved.filter(validTag))].slice(0,512),
    ...settings
  };
  if(current&&!page.models.some(m=>m.id===model))page.models.push({id:model,name:page.modelName});
  if(error)page.error=remoteError(error);
  let remaining=96000-size(page);
  for(const msg of [...(selected?.messages||[])].reverse()){
    if(!['assistant','user'].includes(msg.role))continue;
    const text=summary(msg);
    const record={role:msg.role,text:[text,msg.notice, msg.held&&remoteError(msg.held)].filter(Boolean).join('\n\n').slice(0,12000)};
    if(msg.files?.length)record.files=msg.files.slice(0,9).map(v=>label(v,140));
    if(msg.job)record.jobIds=(msg.job.parts||[msg.job]).map(jobId).filter(safeId).slice(0,64);
    const cost=size(record)+1;
    if(cost>remaining){
      if(!page.messages.length){
        while(record.text.length&&size(record)>remaining)record.text=record.text.slice(0,Math.floor(record.text.length*.75));
        if(size(record)<=remaining)page.messages.push(record);
      }
      break;
    }
    remaining-=cost;page.messages.unshift(record);
  }
  return page;
}

// The server resolves the phone's opaque upload IDs. Only accept the exact
// generated input names, and never use a remote URL or caller-supplied path.
export async function phoneFiles(refs){
  if(!Array.isArray(refs)||refs.length>9||refs.length>8&&refs.some(r=>r?.type!=='image'))
    throw Error('Attach up to nine images or eight mixed files per message.');
  const files=[];
  for(const ref of refs){
    const match=/^phone-[0-9a-f]{32}\.(png|jpg|webp|mp4|wav)$/.exec(ref?.name);
    const type=match&&({mp4:'video',wav:'audio'})[match[1]]||'image';
    if(!match||ref.path!=='H3_Studio/'+ref.name||ref.type!==type)throw Error('Choose a Studio upload.');
    const query=new URLSearchParams({filename:ref.name,subfolder:'H3_Studio',type:'input'});
    const response=await fetch('/api/view?'+query,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(!response.ok||Number(response.headers.get('Content-Length'))>24*1024*1024)throw Error('Upload unavailable. Attach the file again.');
    const blob=await response.blob();
    if(!blob.size||blob.size>24*1024*1024)throw Error('Check the size of your reference.');
    files.push(new File([blob],ref.name,{type:blob.type}));
  }
  return files;
}
