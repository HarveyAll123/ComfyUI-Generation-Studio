import {legacyDraft} from './legacy-draft.mjs?v=aeb59cddc719';
import {captureDraft,archiveDraft} from './drafts.mjs?v=09d2d557515c';
import {bridge} from './library.mjs?v=bc781ce13eb0';
import {largeImage} from './edit-size.mjs?v=a4e79d0a022d';
import {active,issue,createGraph,template,names,steps} from './graph.mjs?v=562bcdb91d61';
import {memory,pressure,parallel} from './capacity.mjs?v=b62927900a19';
import {$,toast,error,el,btn,icon} from './ui.mjs?v=f87a5839c03a';
import {deviceInfo} from './catalog.mjs?v=ec29a01bbffa';
const jsonPost=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const uuid=()=>crypto.randomUUID();
const client=uuid();
export const storage={
  get(name,fallback){try{return JSON.parse(localStorage.getItem('studio1:'+name))??fallback}catch{return fallback}},
  set(name,value){try{localStorage.setItem('studio1:'+name,JSON.stringify(value));return true}catch{return false}}
};
async function request(path,opts={}){
  const res=await fetch('/api/'+path,{cache:'no-store',...opts});
  const data=await res.json().catch(()=>({}));
  if(!res.ok){
    const details=Object.values(data.node_errors||{})[0]?.errors?.[0];
    const err=Error((details?.details||details?.message||data.error?.message||data.message||(res.status===413?'This file exceeds the upload limit.':'ComfyUI returned '+res.status+'.')).slice(0,350));
    err.code=res.status;err.retryLocal=data.retry_local===true;throw err;
  }
  return data;
}
export async function upload(file){
  if(file.path)return file.path;
  const body=new FormData();body.append('type','input');body.append('subfolder','H3_Studio');
  // Own subfolder and simple paths keep nested inputs and non-ASCII filenames portable.
  body.append('image',file.file,file.file.name.replace(/[^\w. -]/g,'_').slice(-115));
  const info=await request('upload/image',{method:'POST',body});
  if(!info.name)throw Error('Could not load the file into ComfyUI.');
  file.path=(info.subfolder?info.subfolder+'/':'')+info.name;return file.path;
}
function mark(text,progress=null){
  $('status').textContent=text;
  $('bar').classList.toggle('auto',progress===null);
  $('bar').style.width=progress===null?'':Math.max(1,Math.min(100,progress))+'%';
}
export function recentFiles(){const a=storage.get('results',[]);return Array.isArray(a)?a.filter(x=>x?.file?.filename):[]}
export function view(file){
  const name=new URLSearchParams({filename:file.filename,subfolder:file.subfolder||'',type:'output'});
  return '/api/view?'+name.toString();
}
const route=j=>j.worker?'generation-studio/worker/':'';
const MAX=32;
const randomSeed=()=>{const [a,b]=crypto.getRandomValues(new Uint32Array(2));return (a%65536)*4294967296+b};
const compact=j=>Object.fromEntries(['id','model','modelName','mode','steps','seed','started','kind','jobKey','sourceId','worker','large','solo','recipe'].map(k=>[k,j[k]]));
export function queue(getState,show,onFailure){
  const queued=[],running=[],preparing=[],tasks=$('taskView'),generate=$('generate'),copies=$('copies');
  let stats,paused=false,dispatching=false,prepping=false,ws,lastPoll=0,block='',issueText='',lastWorkerCheck=0;
  let owner=false,lockPending=false,nextTime=0;
  const outcomes=new Map();
  const key=j=>j.jobKey||j.id;
  let assistantBusy=false,sequenceBusy=false,onOutcome;
  window.addEventListener('studio-assistant-busy',event=>{assistantBusy=!!event.detail;watchWork();if(!assistantBusy)dispatch()});
  function ended(j,status,file){
    const first=!outcomes.has(key(j));
    outcomes.set(key(j),{id:key(j),sourceId:j.sourceId,kind:j.kind,status,progress:file?100:0,file,seed:j.seed});
    if(outcomes.size>250)outcomes.delete(outcomes.keys().next().value);
    if(first&&(status==='completed'||status==='failed'))onOutcome?.(j.kind,status,j.sourceId);
  }
  const size=()=>running.length+queued.length+preparing.length;
  let watching=false,notifying=0;
  function watch(needed){
    if(watching===needed)return;
    try{
      bridge(needed?'watch-ready':'unwatch-ready');
      watching=needed;
    }catch{} // An embedded page still has its normal polling timer.
  }
  function watchWork(){
    watch(assistantBusy||sequenceBusy||owner&&!!(running.length||notifying||!paused&&(queued.length||preparing.length)));
  }
  function persist(){
    try{
      const tracked=running.map(compact),waiting=[];
      for(const j of queued){
        if(j.sending)tracked.push({...compact(j),worker:j.sending==='worker',started:Date.now()});
        else waiting.push(j);
      }
      localStorage.setItem('studio1:work',JSON.stringify({running:tracked,queued:waiting}));
      localStorage.removeItem('studio1:pending');
      return true;
    }catch{toast('Storage full. Keep Studio open until the queue finishes.');return false}
  }
  function sync(){
    const s=getState(),n=Number(copies.value);
    $('quantityText').textContent=String(n);
    if(!s?.profile?.modes?.length)return;
    generate.disabled=false;
    const what=s.mode==='edit'?'edit':s.kind;
    const verb=size()||paused?'Queue':'Generate';
    generate.querySelector('span').textContent=verb+' '+(n>1?n+' '+what+'s':what);
    generate.title='Ctrl or Command + Enter. Each output uses a separate seed.';
    $('submitRow').querySelector('.quantity').title=s.random?'Each output gets a random seed.':'Each output adds one to the starting seed.';
  }
  function dashboard(){
    $('unload').hidden=running.length>0||!queued.length||!/^Low (V?RAM)/.test(block);
    $('memory').textContent=memory(stats);
    $('taskHint').textContent=running.length+' running · '+(queued.length+preparing.length)+' waiting';
    $('capacity').textContent=issueText||block||(running.some(x=>x.worker)?'Two dedicated GPUs are rendering.':'One job at a time. Parallel rendering needs a separate verified GPU worker with enough free memory.');
    $('capacity').classList.toggle('warning',!!issueText||/^(Low|Review|Reconnecting)/.test(block));
    const list=$('taskList');
    const old=new Map([...list.children].map(x=>[x.dataset.id,x]));
    const items=[...running,...queued,...preparing];
    if(!items.length){
      const empty=el('div','empty');
      empty.append(icon('list'),el('strong','',owner?'No jobs waiting':'Queue open in another window'),el('p','sub',owner?'Choose Outputs, then generate. You can add another prompt at any time.':'Use the first Studio window to manage this queue.'));
      list.replaceChildren(empty);
    }else{
      for(const [i,j] of items.entries()){
        const live=running.includes(j),prep=preparing.includes(j);
        const row=old.get(j.id)||el('div','taskItem');
        old.delete(j.id);row.dataset.id=j.id;row.classList.toggle('live',live);
        if(!row.firstChild){
          const description=el('div');
          description.append(el('strong','',j.modelName+' · '+({text:'Text',edit:'Edit',frames:'Frames',omni:'Omni'}[j.mode]||j.mode)),el('div','fine'));
          row.append(icon(j.kind),description,btn('',()=>{}));
        }
        const status=live?(j.worker?'GPU 2 · ':'')+(j.status||'Working'):prep?'Preparing inputs':j.sending?'Sending':paused?'Paused':'Waiting';
        row.querySelector('.fine').textContent=status+' · Seed '+j.seed;
        const button=row.querySelector('button');
        button.onclick=()=>cancel(j);
        button.disabled=!!(j.sending||j.stopping);
        button.textContent=j.stopping?'Stopping…':live?'Cancel':'Remove';
        if(row!==list.children[i])list.insertBefore(row,list.children[i]||null);
      }
      for(const row of old.values())row.remove();
    }
    $('taskSummary').textContent=paused?'Active jobs may finish.':items.length?'Keep Studio open for waiting jobs.':'Choose 1–8 outputs at a time.';
    $('pauseTasks').textContent=paused?'Resume queue':'Pause queue';
    $('pauseTasks').disabled=!owner||(!items.length&&!paused);
  }
  function display(){
    const badge=$('workspaceCount');
    if(badge){badge.textContent=size()||'';badge.hidden=!size()}
    watchWork();
    const count=size(),j=running[0];
    const chip=$('tasks').querySelector('span');chip.hidden=count===0;chip.textContent=String(count);
    $('tasks').title='Generation queue · '+running.length+' running · '+(count-running.length)+' waiting';
    $('progress').hidden=!count;
    $('cancel').hidden=!j;$('cancel').disabled=!!j?.stopping;$('cancel').textContent=j?.stopping?'Stopping…':'Cancel';
    if(count){
      const waiting=queued.length+preparing.length;
      const text=j?j.status||'Generating':paused?'Queue paused':block||preparing[0]?.status||'Checking available memory…';
      mark(text,j?.progress??null);
      $('elapsed').textContent=[j?Math.max(0,Math.floor((Date.now()-j.started)/1000))+'s':'',running.length>1?'2 running':j?.modelName||'',waiting?waiting+' waiting':'',paused&&j?'Paused':''].filter(Boolean).join(' · ');
    }
    if(tasks.open)dashboard();
    sync();
  }
  function failure(message){
    issueText=message;paused=true;error(message);toast(message.slice(0,115));onFailure?.();
  }
  async function health(){
    try{
      const result=await request('system_stats',{signal:AbortSignal.timeout(5500)});
      const device=deviceInfo(result);stats=result;
      $('gpu').textContent=device.badge+' · Local';
      $('gpu').title=device.hardware+' · '+memory(stats);$('gpu').classList.remove('offline');
      return result;
    }catch{$('gpu').textContent='Offline';$('gpu').classList.add('offline');stats=null;return null}
  }
  function socket(){
    if(ws&&ws.readyState<2)return;
    const target=new URL('/ws',location.href);
    target.protocol=target.protocol==='https:'?'wss:':'ws:';target.searchParams.set('clientId',client);
    try{ws=new WebSocket(target)}catch{return}
    ws.onmessage=e=>{
      if(typeof e.data!=='string')return;
      const {type,data}=JSON.parse(e.data),j=running.find(x=>!x.worker&&x.id===data?.prompt_id);
      if(!j)return;
      if(type==='progress'&&data.max){
        j.status='Generating · '+data.value+' / '+data.max;j.progress=100*data.value/data.max;j.last=Date.now();display();
      }else if(type==='executing'&&data.node){
        j.status=({'92':'Saving video','9':'Saving image','461':'Saving image','121':'Decoding audio','122':'Decoding video','42':'Decoding image','457':'Decoding image','136':'Reading the prompt','32':'Reading the prompt','474':'Reading the prompt','452':'Reading the prompt'})[data.node]||'Generating';
        j.progress=null;j.last=Date.now();display();
      }else if(['execution_success','execution_error','execution_interrupted'].includes(type)||
        (type==='executing'&&data.node===null)){
        // The socket event can arrive before ComfyUI has saved the history row.
        poll(j);
        setTimeout(()=>poll(j),350);
      }
    };
    ws.onclose=()=>{if(running.length)setTimeout(socket,3000)};
  }
  function remove(list,j){const i=list.indexOf(j);if(i>=0)list.splice(i,1)}
  function finish(j,file,reason,historyEntry){
    remove(running,j);
    ended(j,file?'completed':j.stopping?'canceled':'failed',file);
    if(reason&&!j.stopping)failure(reason);
    if(file){
      const record={...compact(j),finished:Date.now(),file:{filename:file.filename,subfolder:file.subfolder||''}};
      archiveDraft(record);
      const recent=[record,...recentFiles().filter(x=>x.id!==j.id)].slice(0,250);
      // Limit the duplicate cache so lengthy drafts leave room for queued work.
      let remaining=500000;
      for(const item of recent){
        if(item.recipe&&(remaining-=JSON.stringify(item.recipe).length)<0&&item!==record)delete item.recipe;
      }
      if(!storage.set('results',recent))storage.set('results',recent.map(({recipe,...item})=>item));
      // Keep the desktop wake-up active until a preview or its fallback is sent.
      const part=/^chat:[^:]+:(\d+):(\d+)$/.exec(record.sourceId);
      const more=part&&Number(part[1])+1<Number(part[2]);
      notifying++;
      // A job resumed from an older Studio version has no editor snapshot.
      // Use the history response we already have, without polling a second time.
      const visible=record.recipe?record:{...record,historyChecked:true,recovered:legacyDraft(historyEntry,record)};
      Promise.resolve().then(()=>show(visible,!!more)).catch(()=>toast('Saved to Library. Preview unavailable.'))
        .finally(()=>{notifying--;watchWork()});
    }else if(j.stopping)toast('Generation stopped');
    persist();
    nextTime=Date.now()+(queued.length||j.sourceId?.startsWith('director-')||/^chat:[^:]+:\d+:\d+$/.test(j.sourceId)?(j.kind==='video'?4000:900):0);
    block=queued.length?'Checking memory before the next job…':'';
    display();
  }
  async function poll(j){
    if(!running.includes(j)||j.polling)return;
    j.polling=true;
    try{
      const record=(await request(route(j)+'history/'+encodeURIComponent(j.id),{signal:AbortSignal.timeout(10500)}))[j.id];
      if(!running.includes(j))return;
      if(record){
        const err=record.status?.messages?.find(([t])=>['execution_error','execution_interrupted'].includes(t));
        if(err||record.status?.status_str==='error'){
          if(err?.[0]==='execution_interrupted')j.stopping=true;
          return finish(j,null,(err?.[1]?.exception_message||'Generation failed. Check the ComfyUI log before resuming.').slice(0,320));
        }
        const file=Object.values(record.outputs||{}).flatMap(o=>j.kind==='audio'?[...(o.audio||[]),...(o.audios||[])]:[...(o.images||[]),...(o.videos||[]),...(o.gifs||[])]).find(f=>f.type==='output'&&f.filename);
        if(file)return finish(j,file,null,record);
        if(record.status?.completed)return finish(j,null,'ComfyUI finished without a saved preview. Check the output folder.');
      }else if(!j.worker){
        const q=await request('queue',{signal:AbortSignal.timeout(6000)});
        if(!running.includes(j))return;
        const i=q.queue_pending.findIndex(x=>x[1]===j.id);
        if(i>=0){j.status='Queued · position '+(i+1);j.gone=0}
        else if(q.queue_running.some(x=>x[1]===j.id)){j.gone=0;if(Date.now()-(j.last||0)>30000)j.status='Generating'}
        else if((j.gone=(j.gone||0)+1)>=4)return finish(j,null,'Job no longer in ComfyUI. Check Library before resuming.');
      }else{j.status='Generating on GPU 2'}
      j.offline=false;
    }catch(e){
      if(!running.includes(j))return;
      if(j.worker&&e.code===404)return finish(j,null,'GPU 2 job unavailable. Check the worker before resuming.');
      j.status='Reconnecting to ComfyUI…';j.offline=true;
    }finally{j.polling=false;display()}
  }
  async function cancel(j){
    if(!j||j.sending||j.stopping)return;
    if(!running.includes(j)){
      ended(j,'canceled');remove(preparing,j);remove(queued,j);
      persist();display();return;
    }
    j.stopping=true;display();
    try{
      const result=await request(route(j)+'jobs/'+encodeURIComponent(j.id)+'/cancel',{method:'POST',signal:AbortSignal.timeout(10000)});
      if(result.cancelled){j.status='Stopping this generation';j.gone=2}
      else j.stopping=false;
    }catch{toast('Could not cancel. Check the ComfyUI queue.');j.stopping=false}
    display();poll(j);
  }
  async function dispatch(){
    if(!owner||dispatching||paused||!queued.length||running.length>=2||Date.now()<nextTime||running.some(j=>j.offline||j.stopping))return;
    if(assistantBusy){block='Waiting for the local assistant to unload';return}
    dispatching=true;
    const j=queued[0];
    let worker=false,posted=false;
    try{
      const primary=running.find(x=>!x.worker);
      const workerJob=running.find(x=>x.worker);
      if(workerJob&&!primary){block='Waiting for the second GPU to finish';return}
      if(primary&&(primary.solo||j.solo)){block='This job runs on its own due to its resolution, duration or references.';return}
      if(primary&&Date.now()-lastWorkerCheck<7000)return;
      if(primary)lastWorkerCheck=Date.now();
      const now=await health();
      if(!now){block='Waiting for ComfyUI';nextTime=Date.now()+5000;return}
      if(primary){
        const info=await request('generation-studio/worker-status',{signal:AbortSignal.timeout(5500)}).catch(()=>null);
        if(!info?.enabled||!parallel(now,info.stats,primary,j)||!running.includes(primary)){
          block='Waiting for the active job. Parallel mode needs two dedicated GPUs and free memory.';return;
        }
        worker=true;
      }else{
        block=pressure(now,j);
        if(block){nextTime=Date.now()+5000;return}
        const q=await request('queue',{signal:AbortSignal.timeout(5500)});
        if(!Array.isArray(q.queue_running)||!Array.isArray(q.queue_pending)||q.queue_running.length||q.queue_pending.length){
          block='Waiting for the ComfyUI queue';nextTime=Date.now()+3000;return;
        }
      }
      if(queued[0]!==j||paused||!owner||assistantBusy)return;
      block='Sending to ComfyUI…';j.sending=worker?'worker':'primary';display();socket();
      // A lost HTTP response can mean the server already accepted the job.
      // Remove the waiting copy before dispatch. Never automatically replay it.
      persist();
      posted=true;
      const accepted=await request(worker?'generation-studio/worker/prompt':'prompt',{...jsonPost({prompt:j.graph,prompt_id:j.id,client_id:client}),signal:AbortSignal.timeout(30000)});
      if(!accepted.prompt_id)throw Error('No job ID returned. Check the ComfyUI queue.');
      remove(queued,j);
      const job={...compact(j),worker,id:accepted.prompt_id,started:Date.now(),status:worker?'Generating on GPU 2':'Queued'};
      running.push(job);persist();
      block='';issueText='';lastWorkerCheck=0;poll(job);
    }catch(e){
      if(!posted){block='Waiting for ComfyUI';nextTime=Date.now()+5000}
      else if(worker&&e.retryLocal){j.solo=true;block='Waiting for the primary GPU'}
      else{
        remove(queued,j);
        ended(j,'failed');
        failure(e.code&&e.code<500?e.message:'Could not confirm submission. Check ComfyUI history before trying again.');
      }
    }finally{
      delete j.sending;
      persist();dispatching=false;display();
    }
  }
  async function prepare(){
    if(prepping)return;
    prepping=true;
    try{
      while(preparing.length){
        const j=preparing[0],{state:s,original}=j;
        try{
          let base;
          if(!s.profile.build){
            const r=await fetch('./graphs/'+template(s)+'.json',{cache:'no-store'});
            if(!r.ok)throw Error('Missing local workflow template. Reopen Studio.');
            base=await r.json();
          }
          const files=active(s);
          for(const [i,f] of files.entries()){
            if(!preparing.includes(j))break;
            j.status='Preparing reference '+(i+1)+' of '+files.length;display();
            await upload(f);
            const source=active(original).find(x=>x.file===f.file);if(source)source.path=f.path;
          }
          if(!preparing.includes(j))continue;
          const graph=createGraph(base,s,j.seed);
          remove(preparing,j);
          queued.push({...compact(j),graph,recipe:captureDraft(s,j.seed)});persist();
        }catch(e){
          if(preparing.includes(j)){
            remove(preparing,j);
            ended(j,'failed');
            failure(e.message||'Could not prepare this workflow.');
          }
        }
        display();dispatch();
      }
    }finally{prepping=false}
  }
  function run(){
    const s=getState();
    if(!s?.profile?.modes?.length||document.querySelector('dialog[open]')||generate.disabled)return;
    if(!owner){claim();toast('This queue is active in another Studio window. Close it or use that window.');return}
    error();
    const msg=issue(s);
    if(msg){error(msg);if(!s.prompt.trim())$('prompt').focus();return}
    const count=Number(copies.value);
    if(!Number.isInteger(count)||count<1||count>8)return;
    if(size()+count>MAX){error('The queue holds up to '+MAX+' outputs. Wait or remove a job.');return}
    if(!s.random&&Number(s.seed)+count>1e15){error('Choose a smaller starting seed for these variations.');return}
    const first=size()===0;
    const state={...s,refs:s.refs.map(f=>({...f})),guides:s.guides.map(f=>({...f})),first:s.first&&{...s.first},last:s.last&&{...s.last}};
    const large=s.kind==='video'||s.pixels>1536||s.mode==='edit'||s.model==='h3'||s.model==='ming'||s.model.startsWith('qwen');
    const solo=s.kind==='video'&&(s.seconds>=10||s.detail||s.mode==='omni'&&s.refs.length>3)||largeImage(s)||active(s).length>4;
    for(let i=0;i<count;i++)preparing.push({state,original:s,id:uuid(),kind:s.kind,model:s.model,modelName:s.profile.name,mode:s.mode,steps:steps(s),seed:s.random?randomSeed():Number(s.seed)+i,large,solo});
    if(!first||count>1||paused)toast(count+' '+(count===1?'output':'outputs')+' added'+(paused?' · Queue paused':' to the queue'));
    display();prepare();
  }
  function restore(){
    owner=true;
    const work=storage.get('work',null),legacy=storage.get('pending',null);
    const list=work?.running||(legacy?[legacy]:[]);
    if(Array.isArray(list))for(const item of list.slice(0,2))if(typeof item?.id==='string')running.push({...compact(item),status:'Checking queue'});
    if(Array.isArray(work?.queued)){
      queued.push(...work.queued.filter(j=>j?.graph&&j.id).slice(0,MAX));
      if(queued.length){paused=true;block='Review the restored queue, then choose Resume queue.';toast('Waiting jobs restored. Open the queue to resume.')}
    }
    display();running.forEach(poll);
  }
  function claim(){
    if(owner||lockPending)return;
    if(!navigator.locks){restore();return}
    lockPending=true;
    navigator.locks.request('studio-render-queue',{ifAvailable:true},lock=>{
      lockPending=false;
      if(!lock)return;
      restore();
      return new Promise(()=>{});
    }).catch(()=>{lockPending=false});
  }
  $('unload').onclick=async()=>{
    if(!owner||running.length||dispatching||!queued.length)return;
    dispatching=true;$('unload').disabled=true;
    try{
      const q=await request('queue',{signal:AbortSignal.timeout(5000)});
      if(q.queue_running.length||q.queue_pending.length){block='Waiting for the ComfyUI queue';return}
      await request('free',{...jsonPost({unload_models:true,free_memory:true}),signal:AbortSignal.timeout(5000)});
      block='Rechecking memory after releasing idle models…';nextTime=Date.now()+3500;
    }catch{block='Could not release idle models. Check ComfyUI.'}
    finally{dispatching=false;$('unload').disabled=false;display()}
  };
  $('cancel').onclick=()=>cancel(running[0]);
  $('tasks').onclick=()=>{claim();tasks.showModal();dashboard();health().then(dashboard)};
  $('closeTasks').onclick=()=>tasks.close();
  $('pauseTasks').onclick=()=>{
    paused=!paused;if(!paused){block='';issueText='';nextTime=0;error();dispatch()}
    display();
  };
  copies.onchange=sync;
  generate.addEventListener('sync-label',sync);
  generate.onclick=run;
  document.addEventListener('keydown',e=>{
    if($('creator')?.hidden)return;
    if(e.key==='Enter'&&!e.repeat&&(e.ctrlKey||e.metaKey)&&!document.querySelector('dialog[open]')){e.preventDefault();run()}
  });
  claim();health();setInterval(()=>{if(!running.length&&!queued.length)health()},30000);
  function tick(){
    if(!owner){if(!document.hidden)claim();return}
    if(Date.now()-lastPoll>1900){lastPoll=Date.now();running.forEach(poll)}
    if(size()){display();dispatch()}
  }
  setInterval(tick,1000);
  window.addEventListener('studio-background-tick',tick);
  window.addEventListener('pagehide',()=>watch(false));
  window.addEventListener('pageshow',()=>{watchWork();tick()});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()});
  return {
    onOutcome(listener){onOutcome=listener},
    watchSequence(active){sequenceBusy=active;watchWork()},
    busy:()=>!owner||!!size()||dispatching,
    enqueue(spec,sourceId){
      if(!owner){claim();throw Error('Use the Studio window managing this queue.')}
      if(size()>=MAX)throw Error('Queue full. Wait for an output or remove a job.');
      if(!spec?.graph||!spec.recipe||!['image','video','audio'].includes(spec.kind))throw Error('Incomplete workflow.');
      const id=uuid(),j={...spec,id,jobKey:id,sourceId,large:true,solo:true};
      queued.push(j);
      if(!persist()){remove(queued,j);throw Error('No space to save the job. Free up local storage first.')}
      display();dispatch();return id;
    },
    async cancel(id){
      const job=[...running,...queued].find(item=>key(item)===id);
      if(!job||job.sending)return false;
      await cancel(job);
      return !!job.stopping||outcomes.get(id)?.status==='canceled';
    },
    jobs(){
      const list=[...running,...queued,...preparing].map(j=>({id:key(j),sourceId:j.sourceId,kind:j.kind,
        status:running.includes(j)?'running':'queued',progress:j.progress||0}));
      const seen=new Set([...outcomes.keys(),...list.map(x=>x.id)]);
      return [...list,...outcomes.values(),...recentFiles().filter(j=>!seen.has(key(j))).map(j=>({
        id:key(j),sourceId:j.sourceId,kind:j.kind,status:'completed',progress:100,file:j.file,seed:j.seed}))];
    }
  };
}
