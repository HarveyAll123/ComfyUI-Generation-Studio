import {guideMode} from './graph.mjs?v=b70cf29b3396';
import {legacyDraft} from './legacy-draft.mjs?v=1917d160566f';

const options=['ratio','autoRatio','autoResolution','seconds','autoDuration','steps','flashSteps','pixels','draft','seed','random',
  'editResolution','referenceDetail','areaPosition','editWidth','editHeight','denoise','audio','detail'];
const pick=(from,keys)=>Object.fromEntries(keys.filter(k=>['string','boolean','number'].includes(typeof from?.[k])).map(k=>[k,from[k]]));
export const draftSettings=settings=>pick(settings,options);
function attachment(item){
  if(!item)return null;
  return {...pick(item,['path','type','width','height','duration','sound','index','nickname']),name:item.file?.name};
}
// Snapshot after upload, before the queue loses the original editor state.
// Preserve the user's spelling and tags independently of the compiled prompt.
export function captureDraft(state,seed){
  const {kind,model,mode,prompt}=state;
  return {kind,model,mode,prompt,settings:{...draftSettings(state),seed},
    refs:['edit','omni'].includes(mode)?state.refs.map(attachment):[],
    first:mode==='frames'?attachment(state.first):null,
    last:mode==='frames'&&state.profile?.last!==false?attachment(state.last):null,
    guides:guideMode(state)?state.guides.map(attachment):[]};
}

// The compact recent list is bounded. Keep only the editor recipe, never
// media bytes or an executable workflow, for older items in the full Library.
function archive(record,write){
  return new Promise(resolve=>{
    const request=indexedDB.open('generation-studio-drafts',1);
    const timer=setTimeout(()=>resolve(null),1500);
    const done=value=>{clearTimeout(timer);resolve(value)};
    request.onupgradeneeded=()=>request.result.createObjectStore('results');
    request.onerror=request.onblocked=()=>done(null);
    request.onsuccess=()=>{
      const db=request.result;
      try{
        const tx=db.transaction('results',write?'readwrite':'readonly');
        const store=tx.objectStore('results'),key=record.file.filename;
        const query=write?store.put({recipe:record.recipe,finished:record.finished,id:record.id},key):store.get(key);
        tx.oncomplete=()=>done(query.result);
        tx.onabort=()=>done(null);
      }catch{done(null)}
      finally{db.close()}
    };
  }).catch(()=>null);
}
export function archiveDraft(record){
  if(record.recipe&&record.file.subfolder==='H3_Studio')void archive(record,true);
}
const isJobId=id=>typeof id==='string'&&/^[\w-]{1,128}$/.test(id);
function localRecipe(record,saved){
  const draft=saved?.recipe;
  if(!draft||draft.kind!==record.kind||typeof draft.prompt!=='string'||!draft.settings)return null;
  if(isJobId(record.id)&&saved.id!==record.id)return null;
  if(record.modified>saved.finished+5000)return null;
  if((record.model&&draft.model!==record.model)||(record.mode&&draft.mode!==record.mode))return null;
  return draft;
}
async function read(path,signal){
  if(signal.aborted)return null;
  const controller=new AbortController(),cancel=()=>controller.abort();
  signal.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(cancel,4500);
  try{
    const result=await fetch('/api/'+path,{cache:'no-store',signal:controller.signal});
    if(result.ok)return await result.json();
  }catch{}finally{
    signal.removeEventListener('abort',cancel);
    clearTimeout(timer);
  }
  return null;
}
async function fromHistory(record,id,signal){
  const route=record.worker?'generation-studio/worker/history/':'history/';
  const response=await read(route+encodeURIComponent(id),signal);
  return legacyDraft(response?.[id],{...record,id});
}
export async function resolveDraft(record,signal){
  const {file,kind,id}=record;
  if(signal.aborted||file?.subfolder!=='H3_Studio'||!file.filename||/[\\/]/.test(file.filename))return null;
  const recipe=localRecipe(record,record)||localRecipe(record,await archive(record,false));
  if(recipe)return {recipe,recovered:false};
  if(record.recovered)return {recipe:record.recovered,recovered:true};
  if(!record.historyChecked&&isJobId(id)&&!(record.modified>record.finished+5000)){
    const recovered=await fromHistory(record,id,signal);
    if(recovered)return {recipe:recovered,recovered:true};
  }
  const metadata=await read('generation-studio/library-metadata?filename='+encodeURIComponent(file.filename),signal);
  if(metadata?.graph&&/^\d+$/.test(metadata.saveNodeId)){
    const outputs={[metadata.saveNodeId]:{images:[{...file,type:'output'}]}};
    const recovered=legacyDraft({prompt:[0,null,metadata.graph],outputs},{kind,file});
    if(recovered)return {recipe:recovered,recovered:true};
  }
  if(!isJobId(id)){
    const data=await read('jobs?status=completed&limit=250',signal);
    const job=Array.isArray(data?.jobs)&&data.jobs.find(j=>{
      const f=j?.preview_output;
      return f?.type==='output'&&f.filename===file.filename&&f.subfolder===file.subfolder;
    });
    if(isJobId(job?.id)){
      const recovered=await fromHistory(record,job.id,signal);
      if(recovered)return {recipe:recovered,recovered:true};
    }
  }
  return null;
}
