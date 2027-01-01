import {bindMedia} from './media-clipboard.mjs?v=9db712bfc336';
import {installEditorTagHover} from './chat-hover.mjs?v=7d4611361fc8';
import {mountSuite} from './suite.mjs?v=6b4ebf20512d';
import {resolveDraft,draftSettings} from './drafts.mjs?v=97a096cb2852';
import {restoreMedia,getType} from './reuse-media.mjs?v=83abf05ab2eb';
import {syncMentionHighlights} from './mentions.mjs?v=c0d22b4286f6';
import {editSize,imagePresets,editPresets,editRatios,editCapabilities,largeImage} from './edit-size.mjs?v=5a853429a74b';
import {models,names,modes,ratios,resolveAuto,frameCount,dimensions,steps,issue,guideMode,active,soundOut} from './graph.mjs?v=b70cf29b3396';
import {library,bridge} from './library.mjs?v=a4ea659029cd';
import {el,btn,$,icon,check,error,toast,select,badge,ideas} from './ui.mjs?v=f87a5839c03a';
import {mediaTools} from './media.mjs?v=778d22d3a398';
import {historyPanel,label} from './history.mjs?v=65b83fcdc37a';
import {queue,view,storage,recentFiles} from './queue.mjs?v=add1e16aca6a';
import {completionNotices} from './notifications.mjs?v=5e427b6edcda';

const embedded=window.parent!==window;
const fullscreen=$('fullscreen');
let nativeScreen=false,full=false;
function updateScreen(enabled){
  full=enabled;
  const label=full?'Exit full screen':'Full screen';
  fullscreen.hidden=false;
  fullscreen.title=label+' (F11)';
  fullscreen.setAttribute('aria-label',label);
  fullscreen.setAttribute('aria-pressed',String(full));
  fullscreen.replaceChildren(icon(full?'windowed':'fullscreen'));
}
window.addEventListener('studio-fullscreen',event=>{
  if(typeof event.detail!=='boolean')return;
  nativeScreen=true;updateScreen(event.detail);
});
document.addEventListener('fullscreenchange',()=>{
  if(!nativeScreen)updateScreen(!!document.fullscreenElement);
});
async function toggleScreen(){
  if(nativeScreen){bridge('fullscreen');return}
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  }catch{toast('Full screen is unavailable in this window.')}
}
fullscreen.onclick=toggleScreen;
if(!bridge('fullscreen-state')&&document.fullscreenEnabled)updateScreen(!!document.fullscreenElement);
const states=new Map(), lastMode={image:'text',video:'text'}, lastModel={image:'h3',video:'h3'};
let s,idea=0,preview,previewKind,inventory={ready:[],entries:[],hw:{}},audioPref=true;
const media=mediaTools(()=>s,refresh,zoom,updateAuto);
let privacy=!!storage.get('privacy',false),concealed=privacy||!!storage.get('hideResult',false);
installEditorTagHover($('creator'),()=>s,()=>privacy);
let selectedResult=null;
const alertSounds=$('alertSounds');
alertSounds.checked=storage.get('alertSounds',true);
alertSounds.onchange=()=>storage.set('alertSounds',alertSounds.checked);
const notices=completionNotices(openCompletion,()=>alertSounds.checked);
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
function blankState(kind,mode,model){
  const hw=inventory.hw,compact=hw.device==='cpu'||!!hw.vram&&hw.vram<16*1073741824;
  return {kind,mode,model,compact,autoResolution:true,autoRatio:true,autoDuration:kind==='video',ratio:kind==='video'?'16:9':'1:1',seconds:5,draft:compact,
    steps:20,pixels:compact?1024:2048,editResolution:0,random:true,seed:1,
    refs:[],guides:[],first:null,last:null,detail:false,prompt:'',denoise:0.65};
}
function choose(kind,mode,model){
  const p=entry(kind,model)||supported(kind,mode)[0]||supported(kind)[0];
  if(!p){catalog.open();return}
  model=p.id;
  if(!p.modes.includes(mode))mode=p.modes[0];
  const key=kind+'-'+mode;
  if(!states.has(key))states.set(key,blankState(kind,mode,model));
  const old=s;s=states.get(key);
  if(s.model!==model){
    if(s.guides.length&&!p.guides)toast('Timeline guides stay in MiniMax. This model will skip them.');
    if(s.kind==='image'){
      s.prompt=s.prompt.replace(/<(?:Picture |image)(\d+)>/g,(_,i)=>p.tag==='ming'?'@Image-'+i:p.tag==='qwen'?'<image'+i+'>':p.tag==='image'?'image'+i:p.tag==='source'?'the source':'<Picture '+i+'>');
    }
    s.model=model;
  }
  s.profile=p;s.audio=audioPref;
  if(kind==='image'){
    s.pixels=Math.min(s.pixels,p.maxPixels);
    if(s.pixels<1024&&p.maxPixels>=1024)s.pixels=1024;
    if(s.pixels===1536&&model==='h3'&&p.family!=='h3-mlx')s.pixels=2048;
    if(mode==='edit'){
      const caps=editCapabilities(s);
      if(!caps.ratio){s.autoRatio=true;s.ratio='source'}
      if(!caps.resolution||(!caps.ratio&&s.editResolution==='custom')||s.editResolution>p.maxPixels){
        if(s.editResolution)toast('Edit resolution returned to Auto for this model.');
        s.editResolution=0;
      }
    }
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
  Object.assign(s,resolveAuto(s));
  error();
  const video=s.kind==='video',h3=s.model==='h3',edit=s.mode==='edit';
  for(const b of document.querySelectorAll('button[data-kind]'))press(b,!$('creator').hidden&&b.dataset.kind===s.kind);
  $('model').replaceChildren(...supported(s.kind).map(p=>new Option(p.name+'  ·  '+(p.stepOptions?p.stepOptions.join('/')+' steps':p.stepCount?p.stepCount+' steps':'Quality'),p.id)));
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
  $('prompt').placeholder=edit?'Describe what should change and what should stay the same…':s.mode==='omni'?'Describe the scene and any references, or type @ to pick a file…':video?(soundOut(s)?'Describe the scene, movement, camera angle and sounds…':'Describe the scene, movement and camera angle…'):'Describe your image, including the subject, lighting and style…';
  $('generate').dataset.kind=edit?'edit':s.kind;
  $('generate').dispatchEvent(new Event('sync-label'));
  if($('prompt').value!==s.prompt)$('prompt').value=s.prompt;
  media.show(s);settings();count();
  $('random').checked=s.random;$('seed').hidden=s.random;$('seed').value=s.seed;
}
const pixelLabel=n=>n===512?'512 px':n===1536?'1.5K':n/1024+'K';
const autoSizeLabel=(video,auto)=>'Auto · '+(video?(auto.draft?'Draft':'Native'):pixelLabel(auto.pixels));
function settings(){
  const area=$('settings'),advanced=$('extras'),video=s.kind==='video',h3=s.model==='h3';
  area.replaceChildren();advanced.replaceChildren();
  function setting(name,id,opts,value,change,symbol,wide=false){
    area.append(select(name,id,opts,value,v=>{change(v);refresh();error(issue(s,false))},symbol,wide));
  }
  if(!video&&s.mode==='text'&&s.profile.canSetCanvas===false){
    setting('Aspect ratio','ratio',[['default','Model default']],'default',()=>{},'frame');
    setting('Resolution','res',[['default','Model default']],'default',()=>{},'image');
    $('ratio').disabled=$('res').disabled=true;
    area.append(el('div','wide autoHint','This ComfyUI node sets its own output size.'));
  }else if(s.mode!=='edit'){
    const auto=resolveAuto({...s,autoRatio:true,autoDuration:video,autoResolution:true});
    const sizeOption=['auto',autoSizeLabel(video,auto)];
    setting('Aspect ratio','ratio',[['auto','Auto · '+auto.ratio],...ratios.map(r=>[r,r])],s.autoRatio?'auto':s.ratio,
      v=>{s.autoRatio=v==='auto';if(!s.autoRatio)s.ratio=v},s.autoRatio?'spark':'aspect');
    $('ratio').title='Auto uses the prompt, then the first visual reference. Current suggestion from '+auto.ratioSource.toLowerCase()+'.';
    if(video){
      setting('Duration','duration',[['auto','Auto · '+auto.seconds+' s'],...s.profile.seconds.map(n=>[n,s.profile.family==='fastmetal'&&n===15?'15 s · 5 shots':n+' second'+(n===1?'':'s')])],
        s.autoDuration?'auto':s.seconds,v=>{s.autoDuration=v==='auto';if(!s.autoDuration)s.seconds=+v},s.autoDuration?'spark':'clock');
      $('duration').title='Auto uses the prompt, then the longest reference clip. Current suggestion from '+auto.durationSource.toLowerCase()+'.';
      setting('Resolution','res',[sizeOption,[0,'Native'],[1,'Draft']],s.autoResolution?'auto':+s.draft,
        v=>{s.autoResolution=v==='auto';if(!s.autoResolution)s.draft=!!+v},s.autoResolution?'spark':'image',!h3&&s.model!=='ltx-2.5'&&!s.profile.stepOptions);
      if(s.model==='hyperflow')setting('Quality','quality',[[4,'Quick · 4'],[6,'Balanced · 6'],[8,'Fine · 8']],steps(s),v=>s.flashSteps=+v,'layers');
      if(h3)setting('Quality','quality',[[16,'Quick · 16'],[20,'Standard · 20'],[25,'Balanced · 25'],[50,'Fine · 50']],s.steps,v=>s.steps=+v,'layers');
    }else{
      const sizes=imagePresets(s.model,s.profile.maxPixels,s.profile);
      setting('Resolution','res',[sizeOption,...sizes.map(n=>[n,pixelLabel(n)])],s.autoResolution?'auto':s.pixels,
        v=>{s.autoResolution=v==='auto';if(!s.autoResolution)s.pixels=+v},s.autoResolution?'spark':'image');
    }
    $('res').title='Auto uses the requested resolution, limited to the available presets. Choose a preset to override the prompt.';
    if(video&&s.profile.family==='fastmetal'&&s.seconds===15){
      area.append(el('div','wide autoHint','Five 3-second shots with cuts. Use one prompt for all shots or separate five descriptions with --- on its own line.'));
    }
    const foot=el('div','formfoot');
    foot.append(el('span','',dimensions(s).join(' × ')),el('span','',video?frameCount(s)+' frames · '+s.profile.fps+' fps · '+(frameCount(s)/s.profile.fps).toFixed(2)+' s':'PNG'));area.append(foot);
    if(s.autoRatio||s.autoDuration||s.autoResolution){
      const hints=[];
      if(s.autoRatio)hints.push('Ratio · '+s.ratioSource);
      if(s.autoDuration)hints.push('Duration · '+s.durationSource);
      if(s.autoResolution)hints.push('Resolution · '+s.resolutionSource);
      const hint=el('div','wide autoHint');
      hint.setAttribute('aria-live','polite');
      hint.append(icon('spark'),el('span','',hints.join('   /   ')));
      area.append(hint);
    }
  }else{
    editSettings(area,setting);
    if(s.profile.tag==='source')setting('Edit strength','denoise',[[0.35,'Subtle'],[0.65,'Balanced'],[0.85,'Strong']],s.denoise,v=>s.denoise=+v,'sliders',true);
  }
  if(s.mode==='omni'){
    advanced.append(check('Maximize picture detail',s.detail,v=>{s.detail=v;updateWarning()}),el('div','fine','Preserves up to 2048 px on the short edge. Uses more memory and can take much longer.'));
  }
  if(video){
    advanced.append(el('div','fine','Actual duration is '+(frameCount(s)/s.profile.fps).toFixed(2)+' s. '+(soundOut(s)?'Video includes generated sound.':s.profile.audio?'Export is silent. H3 still samples audio internally.':'This selection exports silent video.')));
  }
  updateWarning();
}
function editSettings(area,setting){
  const size=editSize(s);
  s.editRequested=size.promptPixels;
  if(s.profile?.referenceScale){
    const modes=[['quick','Quick · 1K'],['full','Full input']];
    if(s.profile.areaEdit)modes.push(['area','Edit one area']);
    setting('Reference detail','referenceDetail',modes,size.area?'area':s.referenceDetail==='full'?'full':'quick',
      v=>{s.referenceDetail=v},'image',true);
    $('referenceDetail').title='Quick reduces large references in memory. Full input passes the source to H3. An area edit preserves the rest of the original.';
    if(size.area){
      const names=['Top left','Top center','Top right','Middle left','Center','Middle right','Bottom left','Bottom center','Bottom right'];
      setting('Edit area','areaPosition',names.map((label,i)=>[String(i),label]),String(s.areaPosition??4),
        v=>{s.areaPosition=Number(v)},'frame',true);
      const label=size.warning||size.output.join(' × ')+' px output. H3 edits a 1024 × 1024 area at original scale. The rest of the image stays unchanged.';
      area.append(el('div','wide autoHint',label));
      return;
    }
  }
  const custom=size.custom;
  const suggestion=size.suggestion==='source'?'Source':editRatios.includes(size.suggestion)?size.suggestion:'Prompt';
  const ratioMenu=[['auto','Auto · '+suggestion],['source','Match source'],...editRatios.map(r=>[r,r])];
  if(custom)ratioMenu.unshift(['custom','Custom']);
  const currentRatio=!size.caps.ratio?'source':custom?'custom':s.autoRatio?'auto':s.ratio;
  setting('Aspect ratio','ratio',ratioMenu,currentRatio,v=>{
    if(v==='custom')return;
    if(custom)s.editResolution=0;
    s.autoRatio=v==='auto';
    if(!s.autoRatio)s.ratio=v;
  },currentRatio==='auto'?'spark':editRatios.includes(currentRatio)?'aspect':'frame');
  $('ratio').title='Auto follows the prompt first. Match source keeps the first image’s shape.';
  const presets=editPresets(s).map(n=>[n,n<1024?n+' px':(n/1024)+'K']);
  setting('Resolution','res',[['auto','Auto'],...presets,['custom','Custom…']],s.editResolution||'auto',v=>{
    if(v==='custom'){
      const fallback=Math.min(size.max,1024);
      s.editWidth=s.editWidth??(size.output[0]||fallback);
      s.editHeight=s.editHeight??(size.output[1]||fallback);
      s.editResolution='custom';
    }else s.editResolution=v==='auto'?0:+v;
  },s.editResolution?'image':'spark');
  $('res').title='Presets use the same pixel area as Create. Custom sets width and height together.';
  if(!size.caps.ratio){
    $('ratio').disabled=true;
    $('ratio').title=size.caps.reason;
    $('res').querySelector('option[value="custom"]').disabled=true;
    $('res').disabled=!size.caps.resolution;
    $('res').title=size.caps.reason;
  }
  const foot=el('div','formfoot editFoot'),output=el('strong'),label=el('span');
  foot.setAttribute('aria-live','polite');foot.append(output,label);
  const hint=el('div','wide autoHint editHint');
  function describe(){
    const plan=editSize(s),[w,h]=plan.output;
    output.textContent=plan.unknown?'Model default':w&&h?w+' × '+h+' px':custom?'Check dimensions':'Add a source for dimensions';
    label.textContent=plan.warning?'':custom?'Custom':plan.requested&&s.autoRatio?'Prompt size':plan.ratioSource;
    hint.classList.toggle('caution',!!plan.warning||plan.cropped);
    const notes=[];
    if(plan.warning||plan.caps.reason)notes.push(plan.warning||plan.caps.reason);
    else{
      if(custom)notes.push('Width and height round to the nearest 32 px.');
      if(plan.cropped)notes.push('The source will be center-cropped to fit.'+(s.refs.length>1?(s.model==='ming'?' Ming fits all references to this canvas.':' Other references keep their shape.'):''));
      else if(!plan.native&&(custom||plan.ratio!=='source')&&!plan.scaleSource&&!s.profile?.referenceScale)notes.push('The model uses the full source image.');
      else if(!custom&&plan.native&&!(s.profile?.referenceScale&&s.referenceDetail!=='full'))notes.push(s.autoRatio?'Auto follows the prompt, then the first image.':'The first image sets the shape and size.');
      else if(!custom&&plan.ratio==='source')notes.push('The first image sets the shape.');
      if(plan.requested&&!s.autoRatio)notes.push('Auto uses the pixel count from your prompt.');
      if(!plan.native&&!custom&&!plan.requested&&!s.editResolution)notes.push('Auto adjusts resolution to suit the source and model.');
    }
    if(s.profile?.referenceScale&&s.referenceDetail!=='full')notes.push('Quick scales large references in memory. Auto targets up to 1.5K unless the prompt requests a size.');
    hint.hidden=!notes.length;
    hint.replaceChildren(icon(plan.cropped?'frame':custom?'sliders':'spark'),el('span','',notes.join(' ')));
  }
  if(custom){
    for(const [name,key] of [['Width','editWidth'],['Height','editHeight']]){
      const wrap=el('div'),lab=el('label','',name+' (px)'),field=el('input');
      field.id=key;field.type='number';field.min=128;field.max=size.max*2;field.step=1;field.value=s[key];
      lab.htmlFor=key;
      field.oninput=()=>{s[key]=field.value;error();describe();updateWarning()};
      wrap.append(lab,field);area.append(wrap);
    }
  }
  area.append(foot,hint);
  describe();
}
function updateWarning(){
  const high=s.kind==='video'&&(s.seconds>=10||s.mode==='omni'&&s.detail)||largeImage(s)||active(s).length>4;
  const long=s.mode==='omni'&&s.refs.some(f=>f.type==='video'&&f.duration>frameCount(s)/24);
  $('note').textContent=(long?'Longer reference videos are trimmed to the output length. ':'')+(high?'High memory use. Start with a shorter clip, fewer references or a smaller canvas if needed.':s.profile.warnings[0]||'');
}
function count(){
  const n=s.prompt.length;$('count').textContent=n+' character'+(n===1?'':'s');$('clear').disabled=!n;
  syncMentionHighlights(s);
  $('draftStatus').hidden=undo?.next!==s;
  $('missingHint').hidden=!$('prompt').hasAttribute('aria-invalid')&&!active(s).some(f=>f.missing);
}
$('model').onchange=e=>choose(s.kind,s.mode,e.target.value);
function updateAuto(){
  if(s.mode==='text'&&s.profile.canSetCanvas===false)return;
  if(s.mode==='edit'){
    const size=editSize(s);
    if(s.editSuggestion!==size.suggestion||s.editRequested!==size.promptPixels){
      Object.assign(s,resolveAuto(s));
      settings();
    }
    return;
  }
  const next=resolveAuto(s);
  // Keep the Auto choice current in the menu even when a manual value is selected.
  const suggestion=resolveAuto({...s,autoRatio:true,autoDuration:s.kind==='video',autoResolution:true});
  if(!s.autoResolution)$('res').options[0].text=autoSizeLabel(s.kind==='video',suggestion);
  if(!s.autoRatio)$('ratio').options[0].text='Auto · '+suggestion.ratio;
  if(s.kind==='video'&&!s.autoDuration)$('duration').options[0].text='Auto · '+suggestion.seconds+' s';
  const timeline=next.seconds!==s.seconds&&guideMode(s);
  if(Object.keys(next).some(k=>s[k]!==next[k])){
    Object.assign(s,next);
    settings();
    if(timeline)media.timeline(s);
  }
}
$('prompt').oninput=()=>{s.prompt=$('prompt').value;count();error();media.referenceHint(s);updateAuto()};
$('clear').onclick=()=>{$('prompt').value='';$('prompt').oninput();$('prompt').focus()};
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
  const ref=s.profile.tag==='source'?'the original picture':'@Image-1';
  const motion=soundOut(s)?item[4]:item[4].split('.')[0]+'.';
  const text=s.mode==='edit'?'In '+ref+', preserve the main subject, its proportions and pose. Restyle the background and lighting to match this scene. '+item[3]:
    s.mode==='omni'?'Use '+(s.refs.some(r=>r.type==='image')||!s.refs.some(r=>r.type==='video')?'@Image-1':'@Video-1')+' as the visual reference. Preserve the subject’s appearance. '+item[3]+' '+motion:
    item[3]+(s.kind==='video'?' '+motion:'');
  if(s.prompt.trim()){$('prompt').selectionStart=$('prompt').selectionEnd=s.prompt.length;insert('\n'+text)}
  else insert(text);
}
$('idea').onclick=()=>{
  if(s.prompt.trim()){
    const next=(idea+1)%ideas.length;
    if(concealed||privacy)idea=next;else selectIdea(next);
  }
  useIdea();
};
$('use').onclick=useIdea;
function displayMedia(url,kind,art=false){
  const x=el(kind==='image'?'img':kind,art?'art':'');
  if(kind==='image')x.alt=art?ideas[idea][1]:'Generated image';
  else{x.controls=true;x.preload='metadata';x.playsInline=true}
  x.src=url;return x;
}
function zoom(url,kind,source,cut){
  pause();const x=displayMedia(url,kind);$('zoom').querySelector('div').replaceChildren(x);$('zoom').showModal();
  if(source||url.startsWith('/api/view?')){
    bindMedia(x,source||{url},cut?()=>{$('zoom').close();cut()}:undefined);
    x.focus({preventScroll:true});
  }
}
function pause(){for(const a of document.querySelectorAll('#creator video,#creator audio,dialog video,dialog audio'))a.pause()}
$('zoom').querySelector('button').onclick=()=>$('zoom').close();
$('zoom').onclose=()=>{$('zoom').querySelector('div').replaceChildren()};
$('expand').onclick=()=>{if(!concealed)zoom(preview,previewKind)};
function selectIdea(i){
  if(concealed||privacy)return;
  selectedResult=null;
  clearPromptPanel();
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
let panelRequest,undo,editorRevision=0;
for(const event of ['input','change','click'])$('controls').addEventListener(event,()=>editorRevision++);
function clearPromptPanel(){
  panelRequest?.abort();
  $('actions').replaceChildren();
}
function releaseDraft(draft){
  if(!draft)return;
  for(const file of [...draft.refs,...draft.guides,draft.first,draft.last]){
    if(file?.url?.startsWith('blob:'))URL.revokeObjectURL(file.url);
  }
}
$('undoDraft').onclick=()=>{
  if(!undo||undo.next!==s)return;
  const {key,previous,origin,audio,copies}=undo;
  releaseDraft(s);
  if(previous)states.set(key,previous);else states.delete(key);
  undo=null;audioPref=audio;$('copies').value=copies;
  choose(origin.kind,origin.mode,origin.model);
  $('prompt').focus();
};
async function restoreDraft(recipe,signal,chatRefs){
  const {kind,mode,model,prompt}=recipe;
  if(!entry(kind,model)?.modes.includes(mode)){
    toast('Restore this model in Models, or copy the prompt to an available model.');
    return;
  }
  const origin=s,revision=editorRevision;
  const restored=chatRefs?(mode==='frames'
    ?{refs:[],first:chatRefs[0],last:chatRefs[1]||null,guides:[]}
    :{refs:chatRefs,first:null,last:null,guides:[]}):await restoreMedia(recipe);
  if(signal.aborted)return;
  if(origin!==s||revision!==editorRevision)return toast('Draft changed while loading. Click Reuse again to replace it.');
  if(!s||!entry(kind,model)?.modes.includes(mode))return toast('Open Models to restore the original model and mode.');
  const key=kind+'-'+mode;
  const settings=draftSettings(recipe.settings);
  if(settings.autoResolution==null&&(settings.pixels!=null||settings.draft!=null))settings.autoResolution=false;
  // Earlier workflows saved only the actual seed. Keep it fixed on recovery.
  if(settings.seed!=null&&settings.random==null)settings.random=false;
  const next={...blankState(kind,mode,model),...settings,...restored,prompt};
  releaseDraft(undo?.previous);
  undo={key,next,previous:states.get(key),origin,audio:audioPref,copies:$('copies').value};
  if(kind==='video'&&typeof next.audio==='boolean')audioPref=next.audio;
  $('copies').value='1';
  states.set(key,next);
  choose(kind,mode,model);
  $('prompt').focus({preventScroll:true});
  $('prompt').scrollIntoView({block:'center'});
  return true;
}
async function copyPrompt(text,body){
  try{await navigator.clipboard.writeText(text)}
  catch{
    if(!body.isConnected)return;
    const range=document.createRange(),selection=window.getSelection();
    range.selectNodeContents(body);selection.removeAllRanges();selection.addRange(range);
    try{
      if(!document.execCommand('copy'))throw Error();
      selection.removeAllRanges();
    }catch{return toast('Prompt selected. Press '+(/Mac/.test(navigator.platform)?'⌘C':'Ctrl+C')+' to copy.')}
  }
  toast('Prompt copied');
}
async function promptPanel(actions,record,showSeed){
  panelRequest=new AbortController();
  const {signal}=panelRequest;
  const panel=el('section','resultDraft'),body=el('div','savedText','Looking for the original prompt…');
  panel.setAttribute('aria-label','Generation prompt');panel.append(body);actions.append(panel);
  const result=await resolveDraft(record,signal).catch(()=>null);
  if(signal.aborted||!panel.isConnected)return;
  if(!result){
    body.textContent='No saved prompt found for this file.';
    return;
  }
  const {recipe,recovered}=result;
  if(record.seed==null)showSeed(recipe.settings.seed);
  body.id='savedPrompt';body.textContent=recipe.prompt;
  const head=el('div','draftHead'),title=el('strong','',recovered?'Recovered prompt':'Prompt');
  const copy=btn('Copy prompt',()=>copyPrompt(recipe.prompt,body),'','copy');
  copy.id='copyPrompt';
  const load=btn('Reuse',async()=>{
    load.disabled=true;load.setAttribute('aria-busy','true');
    load.lastChild.textContent='Restoring…';
    try{await restoreDraft(recipe,signal)}
    catch{if(!signal.aborted)toast('Could not restore this draft. You can still copy the prompt.')}
    finally{load.disabled=false;load.removeAttribute('aria-busy');load.lastChild.textContent='Reuse'}
  },'','history');
  load.id='reuseDraft';
  load.title='Restore the prompt, references and settings as a draft. Generate when ready.';
  head.append(title,copy,load);panel.prepend(head);
}
// Result details remain usable under Privacy without creating a media element.
function resultActions(r){
  const a=$('actions'),info=el('span','sub',label(r));
  a.hidden=false;a.replaceChildren(info);
  const dl=el('a');dl.href=view(r.file);dl.download=r.file.filename;dl.append(icon('download'),document.createTextNode('Download'));
  if(!concealed&&r.kind==='image')a.append(btn('Edit',()=>reuse(r,'image'),'','image'),btn('Animate',()=>reuse(r,'video'),'','video'));
  a.append(btn('Send to Chat',()=>suite.sendToChat(r),'sendToChat','chat'),dl);
  function showSeed(seed){
    if(seed==null)return;
    info.textContent=label(r)+' · Seed '+seed;
    dl.before(btn('Use seed',()=>{
      if(!s){catalog.open();return}
      s.seed=seed;s.random=false;$('advanced').open=true;refresh();toast('Fixed seed set for this mode.');
    }));
  }
  showSeed(r.seed);
  promptPanel(a,r,showSeed);
}
function renderResult(r){
  preview=view(r.file);previewKind=r.kind;
  const x=displayMedia(preview,previewKind);
  bindMedia(x,{url:preview,name:r.file.filename});
  x.onerror=()=>toast('Preview unavailable. Check the original file in the output folder.');
  $('visual').replaceChildren(x);$('shot').classList.add('result');
  return x;
}
function clearZoom(){
  const dialog=$('zoom');
  if(dialog.open)dialog.close();
  dialog.querySelector('div').replaceChildren();
}
function paint(){
  pause();clearZoom();
  const stage=$('stage');
  stage.classList.toggle('private',privacy);
  stage.classList.toggle('covered',concealed);
  $('privacy').setAttribute('aria-pressed',String(privacy));
  $('privacy').title=privacy?'Turn off Privacy mode. Chat attachment previews will return. Results stay covered.':'Privacy mode · Hide media previews and collapse the Library. Prompts stay visible. (Alt + Shift + H)';
  $('privacy').querySelector('span').textContent=privacy?'Privacy on':'Privacy';
  $('shot').hidden=concealed;
  $('cover').hidden=!concealed;
  $('visual').hidden=concealed;
  $('actions').hidden=true;
  clearPromptPanel();
  $('visual').replaceChildren();
  if(selectedResult&&(!concealed||privacy))resultActions(selectedResult);
  if(concealed){
    preview=previewKind=null;
    $('coverTitle').textContent=selectedResult?(selectedResult.kind==='video'?'Video ready':'Image ready'):'Results hidden';
    $('coverNote').textContent=privacy?'Privacy mode hides media previews. Prompts stay visible.':'Results stay covered until you show them.';
    $('reveal').hidden=privacy&&!selectedResult;
    $('reveal').title=privacy?'Show this result only':'Show results';
    return null;
  }
  if(selectedResult)return renderResult(selectedResult);
  selectIdea(idea);
  return null;
}
function setVisibility(master,hide,{save=true,focus=false,shield=false}={}){
  notices.clear();
  if(master!==privacy||shield)history.protect(master);
  privacy=master;concealed=hide;
  window.dispatchEvent(new CustomEvent('studio-privacy',{detail:privacy||concealed}));
  if(save){
    // A one-result reveal never changes the persistent privacy preference.
    storage.set('hideResult',privacy||concealed);
    storage.set('privacy',privacy);
  }
  media.setPrivate(privacy);
  if(!concealed)history.reveal(selectedResult);
  paint();
  if(focus)(concealed?$('viewer'):$('hideResult')).focus({preventScroll:true});
}
function showResult(record,masked=false,generated=false){
  if(record.kind==='audio'){
    suite.open('audio');suite.audioResult(record,true);return;
  }
  selectedResult=record;
  if(privacy||masked)concealed=true;
  const mediaElement=paint();
  history.update('recent',record,generated&&concealed);
  return mediaElement;
}
function generated(record,intermediate=false){
  if(record.kind==='audio'){
    suite.audioResult(record);history.update('recent',record);
    if(!intermediate)return notices.complete(record,null,false);
    return;
  }
  if(intermediate){history.update('recent',record,true);return}
  const mediaElement=showResult(record,false,true);
  // Chat has its own privacy control. Keep a separately hidden editor covered.
  if(!privacy&&!mediaElement&&record.sourceId?.startsWith('chat:')){
    const preview=displayMedia(view(record.file),record.kind);
    preview.hidden=true;preview.muted=true;document.body.append(preview);
    return notices.complete(record,preview,false).finally(()=>preview.remove());
  }
  return notices.complete(record,mediaElement,privacy||concealed);
}
function openCompletion(record,wasHidden){
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
  if(record.kind==='audio'){suite.open('audio');suite.audioResult(record,true);return}
  suite.open('creator');
  if(wasHidden||privacy||concealed){
    concealed=true;
  }
  if(selectedResult!==record||concealed)showResult(record);
  const viewer=$('viewer');
  // Focus the region, never the reveal button. A second click is required.
  viewer.focus({preventScroll:true});
  viewer.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth',block:'center'});
  viewer.classList.remove('located');
  void viewer.offsetWidth;
  viewer.classList.add('located');
}
$('hideResult').onclick=()=>setVisibility(privacy,true,{focus:true});
$('reveal').onclick=()=>{if(!privacy||selectedResult)setVisibility(privacy,false,{focus:true})};
$('privacy').onclick=()=>setVisibility(!privacy,true);
function shield(){
  setVisibility(true,true,{focus:true,shield:true});
}
const needsCover=()=>privacy&&(!concealed||history.isOpen());
for(const button of document.querySelectorAll('[data-shield]'))button.onclick=shield;
function syncPrivacy(){
  const master=!!storage.get('privacy',privacy),hide=master||!!storage.get('hideResult',concealed);
  // Showing on another display never uncovers this window.
  if(privacy!==master||hide&&!concealed)setVisibility(master,true,{save:false});
}
window.addEventListener('storage',event=>{
  if(event.key==='studio1:privacy'||event.key==='studio1:hideResult')syncPrivacy();
});
window.addEventListener('pageshow',syncPrivacy);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&needsCover())setVisibility(true,true,{shield:true});
});
document.addEventListener('keydown',event=>{
  if(event.key==='F11'&&!fullscreen.hidden&&!event.altKey&&!event.ctrlKey&&!event.metaKey){
    event.preventDefault();
    if(!event.repeat)toggleScreen();
    return;
  }
  if(event.key==='Escape'&&full&&!document.querySelector('dialog[open]')&&!document.fullscreenElement&&!needsCover()){
    event.preventDefault();event.stopImmediatePropagation();
    if(!event.repeat)toggleScreen();
    return;
  }
  if(event.key.toLowerCase()==='h'&&event.altKey&&event.shiftKey&&!event.ctrlKey&&!event.metaKey){
    event.preventDefault();event.stopImmediatePropagation();shield();return;
  }
  if(event.key==='Escape'&&needsCover()&&!document.querySelector('dialog[open]')){
    event.stopImmediatePropagation();setVisibility(true,true,{shield:true});
  }
});
function back(){pause();if(embedded)window.parent.postMessage('local-studio:close',location.origin);else if(!bridge('open-comfy'))window.open('/','_blank','noopener')}
$('back').onclick=back;
window.addEventListener('message',e=>{
  if(e.origin!==location.origin||e.source!==parent||e.data!=='local-studio:pause')return;
  pause();if(needsCover())setVisibility(true,true,{shield:true});
});
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&embedded&&!document.querySelector('dialog[open]'))back()});
$('controls').inert=true;
if(/Mac/.test(navigator.platform))$('generate').querySelector('kbd').textContent='⌘ ↵';
const history=historyPanel(selectIdea,showResult,privacy);
const catalog=library(adopt,(...args)=>{suite.open('creator');choose(...args)});
if(concealed){
  selectedResult=recentFiles().find(r=>r.file.subfolder==='H3_Studio'&&['image','video'].includes(r.kind))||null;
  if(selectedResult)history.update('recent',selectedResult);
}
setVisibility(privacy,concealed,{save:false});
const jobs=queue(()=>s,generated,()=>notices.failed(()=>{
  if(!$('taskView').open)$('tasks').click();
}));
const suite=mountSuite({jobs,notices,bridge,openResult:record=>openCompletion(record,false),privacy:()=>privacy,get:()=>s,profiles:()=>inventory.ready,blank:blankState,protected:()=>privacy||concealed,
  async paste(files){
    if(!s)throw Error('Choose a model in Models first.');
    const pictures=files.every(file=>getType(file)==='image');
    if(s.kind==='image'&&!pictures)throw Error('Paste a picture here. Use Chat or Video Omni for clips.');
    const slot=document.activeElement?.dataset.slot;
    if(s.mode==='text'&&slot!=='guides'){
      const target=s.kind==='image'?'edit':s.profile.modes.includes('omni')?'omni':'frames';
      if(!s.profile.modes.includes(target))throw Error('Choose a model with reference support first.');
      if(target==='frames'&&!pictures)throw Error('Choose a video model with Omni support to paste clips.');
      const previous=s.prompt;
      choose(s.kind,target,s.model);
      if(!s.prompt&&previous){$('prompt').value=previous;$('prompt').oninput()}
    }
    const state=s;
    if(slot==='guides'&&guideMode(state))return media.addFiles(state,'guides',files);
    if(state.mode==='frames'){
      if(!pictures)throw Error('Paste pictures for keyframes. Use Omni for video or audio.');
      const slots=(state.profile.last===false?['first']:['first','last']).filter(name=>!state[name]);
      if(slot==='last'&&slots.length===2&&files.length===1)slots.reverse();
      if(files.length>slots.length)throw Error('There are not enough empty frame slots. Remove a frame first.');
      for(const [i,file] of files.entries()){
        const name=slots[i];
        if(s!==state||state[name])return;
        await media.addFiles(state,name,[file]);
        if(!state[name])return;
      }
      return;
    }
    if(!['edit','omni'].includes(state.mode))throw Error('Choose Edit image or Omni to paste references.');
    return media.addFiles(state,'refs',files);
  },
  async attach(state,slot,files){
    error();await media.addFiles(state,slot,files);
    if(!$('error').hidden)throw Error($('error').textContent);
  },
  chatDraft:(recipe,refs)=>restoreDraft(recipe,new AbortController().signal,refs),
  restore:recipe=>restoreDraft(recipe,new AbortController().signal),
  prompt:text=>{if(!s)return toast('Choose a model in Models first.');$('prompt').value=text;$('prompt').oninput();$('prompt').focus()}
});
