import {bindMedia} from './media-clipboard.mjs?v=9db712bfc336';
import {resolveDraft} from './drafts.mjs?v=09d2d557515c';

import {promptSeconds} from './prompt-time.mjs?v=e80ba8feb02e';

// Native ComfyUI Stable Audio templates, with the optional prompt rewriter off.
// Keep model paths and executable nodes private to this module. Remote callers
// can request a recognized profile, never supply a graph, path, or node name.
const medium={encoder:'t5gemma_b_b_ul2.safetensors',limit:150,sampler:'lcm',scheduler:'simple'};
const profiles=[
  {...medium,id:'stable-audio-3',name:'Stable Audio 3 Medium',checkpoint:'stable_audio_3_medium.safetensors',steps:8,cfg:1},
  {...medium,id:'stable-audio-3-base',name:'Stable Audio 3 Medium Base',checkpoint:'stable_audio_3_medium_base.safetensors',steps:50,cfg:7},
  {id:'stable-audio-open',name:'Stable Audio Open 1.0',checkpoint:'stable-audio-open-1.0.safetensors',
    encoder:'t5-base.safetensors',limit:47,sampler:'dpmpp_3m_sde',scheduler:'exponential',steps:50,cfg:4.98}
];
const maxPrompt=4000,folder='H3_Studio',maxSeed=Number.MAX_SAFE_INTEGER;
const input=(nodes,node,key)=>nodes[node]?.input?.required?.[key]||nodes[node]?.input?.optional?.[key];
function options(nodes,node,key){
  const field=input(nodes,node,key);
  const values=Array.isArray(field?.[0])?field[0]:field?.[1]?.options;
  return Array.isArray(values)?values.map(x=>x?.key??x):[];
}
function matchFile(list,expected){
  return list.find(f=>typeof f==='string'&&!/^([/\\]|[a-z]:)/i.test(f)&&!f.split(/[/\\]/).includes('..')&&
    f.split(/[/\\]/).pop().toLowerCase()===expected);
}
export function audioCatalog(nodes,device=''){
  const required=['CheckpointLoaderSimple','CLIPLoader','CLIPTextEncode','EmptyLatentAudio','KSampler','VAEDecodeAudio'];
  const checkpoints=options(nodes,'CheckpointLoaderSimple','ckpt_name');
  const encoders=options(nodes,'CLIPLoader','clip_name');
  const samplers=options(nodes,'KSampler','sampler_name');
  const advanced=options(nodes,'SaveAudioAdvanced','format').filter(f=>['flac','mp3','opus'].includes(f));
  const formats=[...new Set([...(nodes.SaveAudio?['flac']:[]),...advanced])];
  return profiles.map(p=>{
    const missingNodes=required.filter(n=>!nodes[n]);
    const checkpointPath=matchFile(checkpoints,p.checkpoint),encoderPath=matchFile(encoders,p.encoder);
    const missingFiles=[];
    if(!checkpointPath)missingFiles.push('models/checkpoints/'+p.checkpoint);
    if(!encoderPath)missingFiles.push('models/text_encoders/'+p.encoder);
    if(!formats.length)missingNodes.push('SaveAudio');
    if(nodes.CLIPLoader&&!options(nodes,'CLIPLoader','type').includes('stable_audio'))missingNodes.push('CLIPLoader (stable_audio)');
    const gpuSampler=p.sampler+'_gpu';
    const sampler=samplers.includes(gpuSampler)&&/^(cuda|rocm|hip)$/i.test(device)?gpuSampler:p.sampler;
    if(nodes.KSampler&&!samplers.includes(sampler))missingNodes.push('Sampler '+sampler);
    if(nodes.KSampler&&!options(nodes,'KSampler','scheduler').includes(p.scheduler))missingNodes.push('Scheduler '+p.scheduler);
    const seconds=input(nodes,'EmptyLatentAudio','seconds')?.[1];
    const min=Math.ceil(Math.max(1,seconds?.min??1)),limit=Math.floor(Math.min(p.limit,seconds?.max??p.limit));
    if(!(limit>=min))missingNodes.push('EmptyLatentAudio duration');
    return {...p,checkpointPath,encoderPath,formats,advanced,sampler,min,limit,missingFiles,missingNodes,
      ready:!missingNodes.length&&!missingFiles.length};
  });
}

function number(value,min,max,label){
  if(typeof value==='string'&&/^\d+$/.test(value))value=Number(value);
  if(!Number.isSafeInteger(value)||value<min||value>max)throw Error(label+' must be a whole number from '+min+' to '+max+'.');
  return value;
}
function freshSeed(){
  const [a,b]=crypto.getRandomValues(new Uint32Array(2));
  return (a&0x1fffff)*0x100000000+b;
}
function autoAudioDuration(prompt,p){
  return Math.min(p.limit,Math.max(p.min,Math.round(promptSeconds(prompt,p.min,p.limit)??10)));
}
export function prepareAudio(catalog,request){
  const p=catalog.find(item=>item.id===request?.model&&item.ready);
  if(!p)throw Error('Choose an installed audio model. Check setup and scan again.');
  if((request.mode&&request.mode!=='text')||(request.kind&&request.kind!=='audio')||request.refs?.length||
      request.guides?.length||request.first||request.last)throw Error('This audio model accepts text only.');
  const prompt=request.prompt;
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>maxPrompt)throw Error('Describe the sound in 1–'+maxPrompt+' characters.');
  const settings=request.settings||{};
  const length=request.seconds??settings.seconds??10;
  const seconds=length==='auto'?autoAudioDuration(prompt,p):number(length,p.min,p.limit,'Duration');
  const format=request.format??settings.format??p.formats[0];
  if(!p.formats.includes(format))throw Error('Choose an available audio format.');
  const inputSeed=request.seed??settings.seed;
  const random=request.random??settings.random??(inputSeed==null);
  if(typeof random!=='boolean')throw Error('Choose a fixed seed or a new seed each time.');
  const seed=random?freshSeed():number(inputSeed,0,maxSeed,'Seed');
  const node=(class_type,inputs)=>({class_type,inputs});
  const save={audio:['7',0],filename_prefix:folder+'/audio-'+p.id};
  const advanced=p.advanced.includes(format);
  if(advanced)save.format=format;
  if(format!=='flac')save['format.quality']=format==='mp3'?'V0':'128k';
  const graph={
    '1':node('CheckpointLoaderSimple',{ckpt_name:p.checkpointPath}),
    '2':node('CLIPLoader',{clip_name:p.encoderPath,type:'stable_audio',device:'default'}),
    '3':node('CLIPTextEncode',{clip:['2',0],text:prompt}),
    '4':node('CLIPTextEncode',{clip:['2',0],text:''}),
    '5':node('EmptyLatentAudio',{seconds,batch_size:1}),
    '6':node('KSampler',{model:['1',0],positive:['3',0],negative:['4',0],latent_image:['5',0],
      seed,steps:p.steps,cfg:p.cfg,sampler_name:p.sampler,scheduler:p.scheduler,denoise:1}),
    '7':node('VAEDecodeAudio',{samples:['6',0],vae:['1',2]}),
    '8':node(advanced?'SaveAudioAdvanced':'SaveAudio',save)
  };
  const recipe={kind:'audio',model:p.id,mode:'text',prompt,settings:{seconds,format,random,seed,steps:p.steps},
    refs:[],guides:[],first:null,last:null};
  return {kind:'audio',model:p.id,modelName:p.name,mode:'text',seed,steps:p.steps,graph,recipe};
}

const validFile=f=>f?.subfolder===folder&&typeof f.filename==='string'&&!/[\\/\0]/.test(f.filename)&&
  /\.(flac|wav|opus|ogg|mp3|m4a|aac)$/i.test(f.filename);
const stamp=r=>r.modified||r.finished||0;
export function audioRecords(recent,items){
  const local=new Map(recent.filter(r=>r?.kind==='audio'&&validFile(r.file)).reverse().map(r=>[r.file.filename,r]));
  if(!items)return [...local.values()].sort((a,b)=>stamp(b)-stamp(a));
  const all=new Map();
  for(const f of items){
    if(f.kind!=='audio'||!validFile(f))continue;
    const r=local.get(f.filename);
    const match=r&&!(f.modified>r.finished+5000)&&(!f.jobId||r.id===f.jobId)?r:null;
    all.set(f.filename,{...match,kind:'audio',file:{filename:f.filename,subfolder:folder},
      id:match?.id||f.jobId||folder+'/'+f.filename,modified:f.modified});
  }
  return [...all.values()].sort((a,b)=>stamp(b)-stamp(a));
}

async function read(path){
  const response=await fetch('/api/'+path,{cache:'no-store',signal:AbortSignal.timeout(16000)});
  if(!response.ok)throw Error('ComfyUI returned '+response.status+'.');
  return response.json();
}

function clock(seconds){
  if(!Number.isFinite(seconds))return '–:––';
  return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
}

// Decode only a selected, bounded local output for its visual peaks. Nothing
// is connected to an audio destination. Native playback always requires Play.
async function waveform(url,signal){
  const response=await fetch(url,{signal});
  const maxBytes=40*1024*1024;
  const size=Number(response.headers.get('Content-Length'));
  if(!response.ok||!size||size>maxBytes||!globalThis.OfflineAudioContext)throw Error();
  const data=await response.arrayBuffer();
  if(signal.aborted||data.byteLength>maxBytes)throw Error();
  const audio=await new OfflineAudioContext(1,1,22050).decodeAudioData(data);
  const peaks=new Float32Array(512);
  for(let ch=0;ch<audio.numberOfChannels;ch++){
    const values=audio.getChannelData(ch);
    for(let i=0;i<values.length;i++){
      const bucket=Math.floor(i*peaks.length/values.length);
      peaks[bucket]=Math.max(peaks[bucket],Math.abs(values[i]));
    }
  }
  return peaks;
}

function audioPlayer(root){
  const player=root.querySelector('audio'),canvas=root.querySelector('canvas');
  const status=root.querySelector('.au-play-info'),time=root.querySelector('.au-time');
  let peaks=null,loading;
  function draw(){
    const width=Math.floor(canvas.clientWidth),height=Math.floor(canvas.clientHeight);
    if(!width||!height)return;
    const density=Math.min(2,window.devicePixelRatio||1);
    canvas.width=width*density;canvas.height=height*density;
    const ctx=canvas.getContext('2d');
    ctx.scale(density,density);
    const progress=player.currentTime/player.duration;
    const count=Math.max(1,Math.floor(width/5)),max=peaks?Math.max(.001,...peaks):1;
    for(let i=0;i<count;i++){
      const x=i/count;
      let level=.018;
      // The landing artwork is decorative and never stands in for a file.
      if(!player.hasAttribute('src'))level=.12+.78*Math.sin(x*Math.PI)**2*(.24+.76*Math.sin(x*11+.7)**2)*(.42+.58*Math.sin(x*159)**2);
      else if(peaks)level=Math.max(.018,peaks[Math.floor(x*peaks.length)]/max*.91);
      ctx.fillStyle=peaks?(x<progress?'#d0fa65':'#859384'):'rgba(196,232,124,'+(.24+.62*level)+')';
      ctx.fillRect(x*width,(1-level)*height/2,3,height*level);
    }
  }
  new ResizeObserver(draw).observe(canvas);
  player.ontimeupdate=draw;
  player.onloadedmetadata=()=>{
    time.textContent=clock(player.duration);
    const signal=loading?.signal;
    if(!signal||signal.aborted||!(player.duration>0&&player.duration<=155))return;
    status.textContent='Reading waveform…';
    waveform(player.src,signal).then(values=>{
      if(signal.aborted)return;
      peaks=values;status.textContent='Click the waveform to seek';draw();
    }).catch(()=>{if(!signal.aborted)status.textContent='Waveform unavailable. Use the player below.'});
  };
  player.onerror=()=>{
    if(!player.hasAttribute('src'))return;
    loading?.abort();
    status.textContent='Preview unavailable. Download the file to listen in another player.';
  };
  canvas.onclick=e=>{
    if(Number.isFinite(player.duration))player.currentTime=Math.max(0,Math.min(1,e.offsetX/canvas.clientWidth))*player.duration;
  };
  function choose(file){
    player.pause();loading?.abort();peaks=null;time.textContent='';status.textContent='';
    player.hidden=!file;
    const link=root.querySelector('.au-download');
    if(file){
      const url='/api/view?'+new URLSearchParams({filename:file.filename,type:'output',subfolder:folder});
      link.href=url;link.download=file.filename;
      bindMedia(player,{url,name:file.filename});
      loading=new AbortController();
      player.src=url;
    }else{
      player.removeAttribute('src');player.load();
    }
    link.hidden=!file;draw();
  }
  new MutationObserver(()=>{if(root.hidden)player.pause()}).observe(root,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)player.pause()});
  choose(null);
  return {choose,player};
}

const layout=`
  <form class="au-editor" aria-label="Audio generation controls">
    <div class="au-fields">
      <div class="row"><label for="au-model">Model</label><button type="button" class="quiet" id="au-scan" data-symbol="sync">Rescan</button></div>
      <div class="select au-profile" data-symbol="audio"><strong id="au-name">Checking models…</strong><span class="smallTag" id="au-steps"></span><select id="au-model"></select><span data-symbol="down"></span></div>
      <p id="au-state" class="sub" role="status">Looking for a local audio model…</p>
      <details id="au-setup" hidden>
        <summary data-symbol="layers">Set up this model<span data-symbol="down"></span></summary>
        <div id="au-help" class="sub"></div>
      </details>
      <div class="row"><label for="au-prompt">Sound description</label><button type="button" id="au-clear" class="quiet" data-symbol="erase">Clear</button></div>
      <textarea id="au-prompt" rows="6" maxlength="4000" placeholder="Describe what you want to hear, where it happens and how it changes…" required></textarea>
      <div id="au-presets" aria-label="Prompt starters">
        <button type="button" data-idea="Light rain falling on a canvas roof, distant traffic behind it">Ambience</button>
        <button type="button" data-idea="A rusty gate swings open with a short creak, then latches shut">Sound effect</button>
        <button type="button" data-idea="Boots crossing fresh snow, close and crisp in the still air">Foley</button>
      </div>
      <div class="au-grid">
        <label>Duration (s)<input id="au-duration" type="number" step="1" min="1" value="10" required></label>
        <div><label for="au-format">Export</label><div class="select"><span id="au-codec">—</span><select id="au-format"></select><span data-symbol="down"></span></div></div>
      </div>
      <label class="check"><input id="au-auto-duration" type="checkbox" checked>Auto duration from prompt</label>
      <div class="fine" id="au-limit"></div>
      <label class="check"><input id="au-random" type="checkbox" checked>New seed each time</label>
      <label id="au-fixed" hidden>Seed<input id="au-seed" type="number" min="0" step="1" value="0" required disabled></label>
    </div>
    <div class="au-footer">
      <div id="au-error" role="alert" hidden></div>
      <div class="row"><button type="submit" class="primary" id="au-submit" data-symbol="spark" disabled>Generate audio</button>
        <button type="button" id="au-queue" data-symbol="list" title="Open queue" aria-label="Open queue"></button></div>
    </div>
  </form>
  <div class="au-workspace">
    <section class="au-result" aria-label="Audio result">
      <div class="row"><span class="au-kicker" data-symbol="audio">Audio player</span><span class="au-time"></span></div>
      <h2 id="au-title">Listen here</h2>
      <p class="sub" id="au-info">Choose a clip from your Library or generate one. Playback starts when you press Play.</p>
      <canvas aria-hidden="true"></canvas>
      <div class="au-play-info sub" role="status"></div>
      <audio controls preload="metadata" aria-label="Selected audio" hidden></audio>
      <div id="au-prompt-saved" hidden>
        <div class="au-kicker">Saved prompt</div>
        <p id="au-text" tabindex="0"></p>
      </div>
      <div class="au-actions">
        <button type="button" id="au-copy" data-symbol="copy" hidden>Copy prompt</button>
        <button type="button" id="au-reuse" data-symbol="history" hidden>Reuse</button>
        <button type="button" id="au-use-seed" data-symbol="sliders" hidden>Use seed</button>
        <button type="button" id="au-chat" data-symbol="chat" hidden>Send to Chat</button>
        <a class="au-download" data-symbol="download" hidden>Download</a>
      </div>
    </section>
    <section class="au-library" aria-label="Audio library">
      <div class="row"><h3 data-symbol="history">Audio library <span id="au-count" class="smallTag">0</span></h3>
        <button id="au-reload" type="button" class="quiet" data-symbol="sync">Refresh</button></div>
      <div id="au-hint" class="sub" role="status"></div>
      <div id="au-list"></div>
      <button type="button" class="quiet" id="au-more" hidden>Show more</button>
    </section>
  </div>`;

export function mountAudio(root,api){
  root.classList.add('au-studio');
  root.innerHTML=layout;
  for(const x of root.querySelectorAll('[data-symbol]'))x.prepend(api.icon(x.dataset.symbol));
  const q=name=>root.querySelector('#au-'+name);
  const model=q('model'),format=q('format'),prompt=q('prompt'),duration=q('duration'),random=q('random'),seed=q('seed');
  const {choose,player}=audioPlayer(root);
  const profile=()=>catalog.find(item=>item.id===model.value);
  let catalog=[],scanning,refreshing,records=[],selected,controller,limit=20,revision=0,submitting=false;

  function updateSettings(){
    const p=profile();
    q('submit').disabled=submitting||scanning!=null||!p?.ready;
    q('codec').textContent=format.value.toUpperCase()||'—';
    seed.disabled=random.checked;q('fixed').hidden=random.checked;
    duration.disabled=format.disabled=random.disabled=!p?.ready;
    seed.disabled||=!p?.ready;
  }
  const autoDuration=q('auto-duration');
  function suggestDuration(){
    const p=profile();
    if(autoDuration.checked&&p?.ready)duration.value=autoAudioDuration(prompt.value,p);
  }
  function showModel(){
    const p=profile();
    q('steps').hidden=!p;
    q('name').textContent=p?.name||'Audio unavailable';
    q('setup').hidden=!p||p.ready;
    q('help').replaceChildren();
    if(!p){updateSettings();return}
    q('steps').textContent=p.steps+' steps';
    q('state').textContent=p.ready?'Ready on this computer · Text to audio':'Setup required · Text to audio';
    q('state').classList.toggle('au-ready',p.ready);
    if(!p.ready){
      const help=q('help');
      q('setup').open=true;
      if(p.missingNodes.length)help.append('Update ComfyUI after your queue finishes. Missing support for '+p.missingNodes.join(', ')+'. ');
      if(p.missingFiles.length){
        help.append('Open ComfyUI Templates and search for '+p.name+'. Put the missing files in these model folders.');
        for(const path of p.missingFiles){
          const code=document.createElement('code');code.textContent=path;help.append(code);
        }
      }
      help.append('Then select Rescan. Studio uses the original prompt, so you can skip the optional Qwen rewriter.');
    }
    const previous=format.value;
    format.replaceChildren(...p.formats.map(f=>new Option(f.toUpperCase(),f)));
    if(p.formats.includes(previous))format.value=previous;
    duration.min=p.min;duration.max=p.limit;
    autoDuration.disabled=!p.ready;
    suggestDuration();
    if(duration.valueAsNumber>p.limit)duration.value=p.limit;
    q('limit').textContent=p.ready?p.min+'–'+p.limit+' seconds · Actual length may vary slightly.':'';
    updateSettings();
  }
  async function scan(){
    if(scanning)return scanning;
    q('scan').disabled=true;
    q('submit').disabled=true;
    q('state').textContent='Checking local nodes and model files…';
    scanning=Promise.all([read('object_info'),read('system_stats').catch(()=>({}))]).then(([nodes,stats])=>{
      catalog=audioCatalog(nodes,stats.devices?.[0]?.type);
      const previous=model.value;
      model.replaceChildren(...catalog.map(p=>new Option(p.name+(p.ready?'':' · Setup'),p.id)));
      model.value=(catalog.find(p=>p.id===previous&&p.ready)||catalog.find(p=>p.ready)||catalog.find(p=>p.id===previous)||catalog[0]).id;
      showModel();
    }).catch(()=>{
      catalog=[];model.replaceChildren();format.replaceChildren();showModel();
      q('state').classList.remove('au-ready');
      q('state').textContent='Unable to read ComfyUI. Check the connection and select Rescan.';
    }).finally(()=>{scanning=null;q('scan').disabled=false;updateSettings()});
    return scanning;
  }
  function models(){
    return catalog.filter(p=>p.ready).map(p=>({kind:'audio',id:p.id,name:p.name,stepCount:p.steps,modes:['text'],maxRefs:0,audio:true,
      seconds:Array.from({length:p.limit-p.min+1},(_,i)=>i+p.min),formats:[...p.formats]}));
  }
  function getDraft(){
    const settings={seconds:duration.valueAsNumber,random:random.checked,seed:random.checked?null:seed.valueAsNumber,format:format.value};
    return {kind:'audio',mode:'text',model:model.value,prompt:prompt.value,settings,...settings,refs:[]};
  }
  async function prepare(request){
    if(!catalog.length||scanning)await scan();
    return prepareAudio(catalog,request);
  }
  function applyPrompt(text){
    if(typeof text!=='string'||text.length>maxPrompt)throw Error('Audio prompts can contain up to '+maxPrompt+' characters.');
    prompt.value=text;suggestDuration();prompt.focus();
  }
  function useSeed(value){
    random.checked=false;seed.value=value;updateSettings();
  }
  async function restore(recipe){
    if(!catalog.length||scanning)await scan();
    const p=catalog.find(m=>m.id===recipe.model&&m.ready);
    if(!p){api.toast('This model needs setup. You can still copy its prompt.');return false}
    const saved={...recipe.settings,...recipe};
    if(typeof recipe.prompt!=='string'||recipe.prompt.length>maxPrompt){
      api.toast('Review the saved prompt before using it.');return false;
    }
    model.value=p.id;showModel();
    autoDuration.checked=saved.seconds==null||saved.seconds==='auto'||saved.autoDuration===true;
    duration.value=autoDuration.checked?10:saved.seconds;
    if(p.formats.includes(saved.format))format.value=saved.format;
    seed.value=saved.seed??0;random.checked=saved.random??(saved.seed==null);updateSettings();
    applyPrompt(recipe.prompt);
    api.toast(!saved.format||p.formats.includes(saved.format)?'Draft restored. Review it before generating.':'Draft restored with an available export format.');
    return true;
  }
  function message(value=''){
    q('error').textContent=value;q('error').hidden=!value;
  }
  async function submit(e){
    e.preventDefault();
    if(submitting||!profile()?.ready)return;
    submitting=true;updateSettings();message();
    try{
      const spec=await prepare(getDraft());
      await api.enqueue(spec);
      api.toast('Audio added to the Studio queue.');
    }catch(error){message(error.message||'Unable to queue audio.')}
    finally{submitting=false;updateSettings()}
  }
  function renderLibrary(){
    q('count').textContent=records.length;
    q('more').hidden=records.length<=limit;
    q('list').replaceChildren();
    const none='Your finished audio will appear here.';
    q('list').hidden=!records.length;
    if(!records.length&&!q('hint').textContent)q('hint').textContent=none;
    else if(records.length&&q('hint').textContent===none)q('hint').textContent='';
    for(const r of records.slice(0,limit)){
      const b=document.createElement('button'),title=document.createElement('strong'),info=document.createElement('span');
      const date=stamp(r)?new Date(stamp(r)).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
      b.type='button';b.title=r.file.filename;
      bindMedia(b,{url:api.view(r.file),name:r.file.filename});
      b.setAttribute('aria-pressed',String(selected?.file.filename===r.file.filename));
      title.textContent=r.recipe?.prompt||r.file.filename;
      info.textContent=[r.modelName||'',r.file.filename.split('.').pop().toUpperCase(),date].filter(Boolean).join(' · ');
      b.append(api.icon('audio'),title,info);
      b.onclick=()=>select(r);
      q('list').append(b);
    }
  }
  async function select(record){
    controller?.abort();
    controller=new AbortController();
    const {signal}=controller;
    selected=record;
    choose(record?.file);
    q('title').textContent=record?.modelName||record?.file.filename||'Listen here';
    q('info').textContent=record?(record.modelName?record.file.filename:'Local audio file'):'Choose a clip from your Library or generate one. Playback starts when you press Play.';
    q('copy').hidden=q('reuse').hidden=q('use-seed').hidden=true;
    q('chat').hidden=!record||!api.sendToChat;
    q('chat').onclick=record?()=>api.sendToChat(record):null;
    q('prompt-saved').hidden=!record;
    q('text').textContent=record?'Looking for the saved prompt…':'';
    renderLibrary();
    if(!record)return;
    const saved=record.recipe||((await resolveDraft(record,signal).catch(()=>null))?.recipe);
    if(signal.aborted)return;
    if(saved?.kind!=='audio'||typeof saved.prompt!=='string'||!saved.settings){
      q('text').textContent='No saved prompt for this clip on this device.';
      return;
    }
    q('text').textContent=saved.prompt;
    q('copy').hidden=q('reuse').hidden=false;
    q('copy').onclick=async()=>{
      try{await navigator.clipboard.writeText(saved.prompt);api.toast('Prompt copied.')}
      catch{
        if(signal.aborted)return;
        const range=document.createRange();range.selectNodeContents(q('text'));
        const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
        api.toast('Prompt selected. Use your keyboard to copy.');
      }
    };
    q('reuse').onclick=()=>restore(saved);
    if(Number.isSafeInteger(saved.settings.seed)){
      q('use-seed').hidden=false;
      q('use-seed').onclick=()=>{useSeed(saved.settings.seed);api.toast('Seed applied to your draft.')};
    }
  }
  async function library(){
    const version=++revision;
    q('reload').disabled=true;
    let items;
    try{
      const data=await read('generation-studio/creations?all=1');
      if(Array.isArray(data.items))items=data.items;
    }catch{}
    if(version!==revision)return;
    q('reload').disabled=false;
    q('hint').textContent=items?'':'Showing recent files only. Refresh when ComfyUI reconnects.';
    records=audioRecords(api.recentFiles(),items);
    const current=records.find(r=>selected?.file.filename===r.file.filename);
    if(selected&&items&&(!current||current.id!==selected.id||current.modified>stamp(selected)+5000))select(null);
    else renderLibrary();
  }
  function result(record,open=false){
    if(record?.kind!=='audio'||!validFile(record.file))return;
    ++revision;q('reload').disabled=false;
    records=[record,...records.filter(r=>r.file.filename!==record.file.filename)];
    if(!open&&(root.hidden||!player.paused))renderLibrary();
    else select(record);
  }
  function loadModels(){return catalog.length?null:scan()}
  function refresh(){
    if(!refreshing)refreshing=Promise.all([loadModels(),library()])
      .then(models).finally(()=>{refreshing=null});
    return refreshing;
  }
  seed.max=maxSeed;
  model.onchange=showModel;format.onchange=random.onchange=updateSettings;
  autoDuration.onchange=suggestDuration;
  prompt.oninput=suggestDuration;
  duration.oninput=()=>{autoDuration.checked=false};
  q('scan').onclick=scan;q('reload').onclick=library;
  q('more').onclick=()=>{limit+=20;renderLibrary()};
  q('queue').onclick=()=>api.openQueue();
  q('clear').onclick=()=>applyPrompt('');
  for(const button of root.querySelectorAll('[data-idea]'))button.onclick=()=>{
    const previous=prompt.value.trim();
    const next=(previous?previous+'\n':'')+button.dataset.idea;
    if(next.length>maxPrompt){api.toast('No room for another idea.');return}
    applyPrompt(next);
  };
  root.querySelector('form').onsubmit=submit;
  prompt.onkeydown=e=>{
    if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){
      e.preventDefault();e.stopPropagation();if(!q('submit').disabled)prompt.form.requestSubmit();
    }
  };
  window.addEventListener('studio-open-audio',refresh);
  return {getDraft,applyPrompt,result,models,prepare,restore,refresh,loadModels};
}
