import {models,names,modes,frameCount,dimensions,steps,issue,guideMode,active,soundOut} from './graph.mjs';
import {library,bridge} from './library.mjs';
import {el,btn,$,icon,check,error,toast,select,badge,ideas} from './ui.mjs';
import {mediaTools} from './media.mjs';
import {historyPanel,label} from './history.mjs';
import {queue,view} from './queue.mjs';

const embedded=window.parent!==window;
const states=new Map(), lastMode={image:'text',video:'text'}, lastModel={image:'h3',video:'h3'};
let s,idea=0,preview,previewKind,inventory={ready:[],entries:[],hw:{}},audioPref=true;
const media=mediaTools(()=>s,refresh,insert,zoom);
const supported=(kind,mode)=>inventory.ready.filter(p=>p.kind===kind&&(!mode||p.modes.includes(mode)));
const entry=(kind,id)=>supported(kind).find(p=>p.id===id);
function adopt(data,initial){
  inventory=data;
  for(const kind of ['image','video']){
    const available=supported(kind);
    models[kind]=available.map(p=>p.id);
    for(const p of available)names[kind][p.id]=p.name;
    const t=document.querySelector('button[data-kind="'+kind+'"]');
    t.disabled=!available.length;t.title=t.disabled?'Open Models to finish setup.':'';
  }
  if(!data.ready.length){
    s=null;$('modelName').textContent='Open Models to finish setup';$('modelTag').textContent='';$('model').disabled=true;
    $('generate').disabled=true;$('generate').querySelector('span').textContent='Setup needed';
    $('controls').inert=true;
    return;
  }
  $('controls').inert=false;$('model').disabled=false;
  $('generate').disabled=false;
  const kind=s&&supported(s.kind).length?s.kind:(supported('image').length?'image':'video');
  choose(kind,lastMode[kind],lastModel[kind]);
}
function choose(kind,mode,model){
  const p=entry(kind,model)||supported(kind,mode)[0]||supported(kind)[0];
  if(!p){catalog.open();return}
  model=p.id;
  if(!p.modes.includes(mode))mode=p.modes[0];
  const key=kind+'-'+mode;
  if(!states.has(key)){
    const hw=inventory.hw,compact=hw.device==='cpu'||!!hw.vram&&hw.vram<16*1073741824;
    states.set(key,{kind,mode,model,ratio:kind==='video'?'16:9':'1:1',seconds:5,draft:compact,
      steps:mode==='omni'?25:50,pixels:compact?1024:2048,editResolution:0,random:true,seed:1,
      refs:[],guides:[],first:null,last:null,detail:false,prompt:'',denoise:0.65});
  }
  const old=s;s=states.get(key);
  if(s.model!==model){
    if(s.guides.length&&!p.guides)toast('Timeline guides stay in MiniMax. This model will skip them.');
    if(s.kind==='image'){
      s.prompt=s.prompt.replace(/<(?:Picture |image)(\d+)>/g,(_,i)=>p.tag==='qwen'?'<image'+i+'>':p.tag==='image'?'image'+i:p.tag==='source'?'the source':'<Picture '+i+'>');
    }
    s.model=model;
  }
  s.profile=p;s.audio=audioPref;
  if(kind==='image'){
    s.pixels=Math.min(s.pixels,p.maxPixels);
    if(s.pixels<1024&&p.maxPixels>=1024)s.pixels=1024;
    if(s.pixels===1536&&model==='h3')s.pixels=2048;
  }else if(!p.seconds.includes(s.seconds))s.seconds=p.seconds.includes(5)?5:p.seconds[0];
  lastMode[kind]=mode;lastModel[kind]=model;
  $('prompt').value=s.prompt;
  if(old!==s){$('advanced').open=false;$('controls').scrollTop=0}
  refresh();error(issue(s,false));
}
for(const button of document.querySelectorAll('button[data-kind]')){
  const k=button.dataset.kind;button.onclick=()=>choose(k,lastMode[k],lastModel[k]);
}
function press(button,yes){button.classList.toggle('active',yes);button.setAttribute('aria-pressed',String(yes))}
const titles={text:'Text',edit:'Edit image',frames:'Frames',omni:'Omni'};
function refresh(){
  if(!s)return;
  error();
  const video=s.kind==='video',h3=s.model==='h3',edit=s.mode==='edit';
  for(const b of document.querySelectorAll('button[data-kind]'))press(b,b.dataset.kind===s.kind);
  $('model').replaceChildren(...supported(s.kind).map(p=>new Option(p.name+'  ·  '+(p.stepCount?p.stepCount+' steps':'Quality'),p.id)));
  $('model').value=s.model;
  $('modelName').textContent=names[s.kind][s.model];badge(s.model);
  $('modelTag').textContent=s.profile.build?(video?'Video':'Image'):steps(s)<=8?'Fast':'Quality';
  $('stepHint').textContent=steps(s)+' steps';
  $('modes').replaceChildren(...modes[s.kind].map(mode=>{
    const button=btn(mode==='text'?(video?'Text':'Create'):titles[mode],()=>choose(s.kind,mode,s.model));
    button.dataset.mode=mode;press(button,s.mode===mode);
    button.disabled=!s.profile.modes.includes(mode);
    button.title=button.disabled?(s.profile.blocked[mode]?.join(' · ')||'Unavailable for this model'):'';
    return button;
  }));
  const ar=$('audioRow');ar.hidden=!video;ar.replaceChildren();
  if(video){
    const toggle=check('Video sound',soundOut(s),enabled=>{s.audio=audioPref=enabled;refresh()});
    const box=toggle.querySelector('input');box.id='audioEnabled';box.disabled=!s.profile.audio;
    toggle.prepend(icon('audio'));ar.append(toggle,el('span','sub',s.profile.audio?(s.audio?'On':'Silent'):'Unavailable'));
    ar.title=s.profile.audio?'Include a soundtrack in the exported video. Reference sound is separate.':s.profile.audioIssue?'Missing '+s.profile.audioIssue:'This workflow has no audio output.';
  }
  $('promptLabel').textContent=edit?'Edit instructions':'Prompt';
  $('prompt').placeholder=edit?'Describe what should change and what should stay the same…':s.mode==='omni'?'Describe the scene using the reference tags below…':video?(soundOut(s)?'Describe the scene, movement, camera angle and sounds…':'Describe the scene, movement and camera angle…'):'Describe your image, including the subject, lighting and style…';
  $('generate').dataset.kind=edit?'edit':s.kind;
  $('generate').dispatchEvent(new Event('sync-label'));
  media.show(s);settings();count();
  $('random').checked=s.random;$('seed').hidden=s.random;$('seed').value=s.seed;
}
function settings(){
  const area=$('settings'),advanced=$('extras'),video=s.kind==='video',h3=s.model==='h3';
  area.replaceChildren();advanced.replaceChildren();
  function setting(name,id,opts,value,change,symbol,wide=false){
    area.append(select(name,id,opts,value,v=>{change(v);refresh();error(issue(s,false))},symbol,wide));
  }
  if(s.mode!=='edit'){
    const ratios=['1:1','16:9','9:16','4:3','3:4','3:2','2:3','21:9'];
    setting('Aspect ratio','ratio',ratios.map(r=>[r,r]),s.ratio,v=>s.ratio=v,'aspect');
    if(video){
      setting('Duration','duration',s.profile.seconds.map(n=>[n,n+' second'+(n===1?'':'s')]),s.seconds,v=>s.seconds=+v,'clock');
      setting('Resolution','res',[[0,'Native'],[1,'Draft']],+s.draft,v=>s.draft=!!+v,'image',!h3);
      if(h3)setting('Quality','quality',[[16,'Quick · 16'],[25,'Balanced · 25'],[50,'Fine · 50']],s.steps,v=>s.steps=+v,'layers');
    }else{
      const sizes=s.profile.maxPixels===512?[512]:(h3?[1024,2048,3072,4096]:[1024,1536,2048]).filter(n=>n<=s.profile.maxPixels);
      setting('Resolution','res',sizes.map(n=>[n,n===512?'512 px':n===1536?'1.5K':n/1024+'K']),s.pixels,v=>s.pixels=+v,'image');
    }
    const foot=el('div','formfoot');
    foot.append(el('span','',dimensions(s).join(' × ')),el('span','',video?frameCount(s)+' frames · '+s.profile.fps+' fps':'PNG'));area.append(foot);
  }else if(s.profile.tag==='source')setting('Edit strength','denoise',[[0.35,'Subtle'],[0.65,'Balanced'],[0.85,'Strong']],s.denoise,v=>s.denoise=+v,'sliders',true);
  else if(s.profile.tag==='image')area.append(el('div','sub wide','The first picture sets the aspect ratio. Klein uses an approximately 1 MP canvas.'));
  else if(!h3)setting('Edit resolution','editRes',[[0,'Match source'],[1024,'1K · Reduced memory'],[2048,'2K · Detailed']],s.editResolution,v=>s.editResolution=+v,'image',true);
  else area.append(el('div','sub wide','The edit follows the source aspect ratio. The short edge is sized to 1024–2048 px.'));
  if(s.mode==='omni'){
    advanced.append(check('Maximize picture detail',s.detail,v=>{s.detail=v;updateWarning()}),el('div','fine','Preserves up to 2048 px on the short edge. Uses more memory and can take much longer.'));
  }
  if(video){
    advanced.append(el('div','fine','Actual duration is '+(frameCount(s)/s.profile.fps).toFixed(2)+' s. '+(soundOut(s)?'Video includes generated sound.':s.profile.audio?'Export is silent. H3 still samples audio internally.':'This selection exports silent video.')));
  }
  updateWarning();
}
function updateWarning(){
  const high=s.kind==='video'&&(s.seconds>=10||s.mode==='omni'&&s.detail)||s.kind==='image'&&s.mode==='text'&&s.pixels>2048||active(s).length>4;
  const long=s.mode==='omni'&&s.refs.some(f=>f.type==='video'&&f.duration>frameCount(s)/24);
  $('note').textContent=(long?'Longer reference videos are trimmed to the output length. ':'')+(high?'High memory use. Start with a shorter clip, fewer references or a smaller canvas if needed.':s.profile.warnings[0]||'');
}
function count(){
  const n=s.prompt.length;$('count').textContent=n+' character'+(n===1?'':'s');$('clear').disabled=!n;
}
$('model').onchange=e=>choose(s.kind,s.mode,e.target.value);
$('prompt').oninput=()=>{s.prompt=$('prompt').value;count();error()};
$('clear').onclick=()=>{s.prompt=$('prompt').value='';count();error();$('prompt').focus()};
$('random').onchange=e=>{s.random=e.target.checked;$('seed').hidden=s.random;error()};
$('seed').oninput=e=>{s.seed=e.target.value;error()};
function insert(text){
  const t=$('prompt');t.focus();
  const a=t.selectionStart,b=t.selectionEnd;
  const before=a&&!/\s/.test(t.value[a-1])?' ':'';
  t.setRangeText(before+text+' ',a,b,'end');t.oninput();
}
function useIdea(){
  if(!s){catalog.open();return}
  const item=ideas[idea];
  const ref=({picture:'<Picture 1>',qwen:'<image1>',image:'image1',source:'the original picture'})[s.profile.tag];
  const motion=soundOut(s)?item[4]:item[4].split('.')[0]+'.';
  const text=s.mode==='edit'?'In '+ref+', preserve the main subject, its proportions and pose. Restyle the background and lighting to match this scene. '+item[3]:
    s.mode==='omni'?'Use '+(s.refs.some(r=>r.type==='image')||!s.refs.some(r=>r.type==='video')?'<Picture 1>':'<Video 1>')+' as the visual reference. Preserve the subject’s appearance. '+item[3]+' '+motion:
    item[3]+(s.kind==='video'?' '+motion:'');
  if(s.prompt.trim()){$('prompt').selectionStart=$('prompt').selectionEnd=s.prompt.length;insert('\n'+text)}
  else insert(text);
}
$('idea').onclick=()=>{if(s.prompt.trim())selectIdea((idea+1)%ideas.length);useIdea()};
$('use').onclick=useIdea;
function displayMedia(url,kind,art=false){
  const x=el(kind==='image'?'img':kind,art?'art':'');
  if(kind==='image')x.alt=art?ideas[idea][1]:'Generated image';
  else{x.controls=true;x.preload='metadata';x.playsInline=true}
  x.src=url;return x;
}
function zoom(url,kind){
  pause();const x=displayMedia(url,kind);$('zoom').querySelector('div').replaceChildren(x);$('zoom').showModal();
}
function pause(){for(const a of document.querySelectorAll('video,audio'))a.pause()}
$('zoom').querySelector('button').onclick=()=>$('zoom').close();
$('zoom').onclose=()=>{$('zoom').querySelector('div').replaceChildren()};
$('expand').onclick=()=>zoom(preview,previewKind);
function selectIdea(i){
  idea=i;preview='./art/'+ideas[i][0]+'.svg';previewKind='image';
  $('shot').classList.remove('result');$('actions').hidden=true;
  $('visual').replaceChildren(displayMedia(preview,'image',true));
  $('title').textContent=ideas[i][1];$('genre').textContent=ideas[i][2];history.update('ideas',i);
}
async function reuse(r,kind){
  try{
    const res=await fetch(view(r.file));if(!res.ok)throw Error('File unavailable');
    const file=new File([await res.blob()],r.file.filename,{type:'image/png'});
    const mode=kind==='image'?'edit':'frames';
    const candidates=supported(kind,mode);
    if(!candidates.length){catalog.open();return}
    choose(kind,mode,(candidates.find(p=>p.id===lastModel[kind])||candidates[0]).id);
    if(kind==='image'&&s.refs.length){
      const prev=s.refs.slice(1),first=s.refs[0];
      const draft=s;draft.refs=[];
      await media.addFiles(draft,'refs',[file]);
      if(draft.refs.length){URL.revokeObjectURL(first.url);draft.refs.push(...prev)}else draft.refs=[first,...prev];
      if(s===draft)refresh();
    }else await media.addFiles(s,kind==='image'?'refs':'first',[file]);
    $('prompt').focus();
  }catch{toast('Could not read this creation from the ComfyUI output folder.')}
}
function showResult(r){
  preview=view(r.file);previewKind=r.kind;
  const x=displayMedia(preview,previewKind);
  x.onerror=()=>toast('Preview unavailable. Check the original file in the output folder.');
  $('visual').replaceChildren(x);$('shot').classList.add('result');
  const a=$('actions');a.hidden=false;a.replaceChildren(el('span','sub',label(r)+(r.seed!=null?' · Seed '+r.seed:'')));
  const dl=el('a');dl.href=preview;dl.download=r.file.filename;dl.append(icon('download'),document.createTextNode('Download'));
  if(r.kind==='image')a.append(btn('Edit',()=>reuse(r,'image'),'','image'),btn('Animate',()=>reuse(r,'video'),'','video'));
  if(r.seed!=null)a.append(btn('Use seed',()=>{if(!s){catalog.open();return} s.seed=r.seed;s.random=false;$('advanced').open=true;refresh();toast('Fixed seed set for this mode.')}));
  a.append(dl);
  history.update('recent',r);
}
function back(){pause();if(embedded)window.parent.postMessage('local-studio:close',location.origin);else if(!bridge('open-comfy'))window.open('/','_blank','noopener')}
$('back').onclick=back;
window.addEventListener('message',e=>{if(e.origin===location.origin&&e.source===parent&&e.data==='local-studio:pause')pause()});
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&embedded&&!document.querySelector('dialog[open]'))back()});
$('controls').inert=true;
if(/Mac/.test(navigator.platform))$('generate').querySelector('kbd').textContent='⌘ ↵';
const history=historyPanel(selectIdea,showResult);
const catalog=library(adopt,choose);
selectIdea(0);queue(()=>s,showResult);
