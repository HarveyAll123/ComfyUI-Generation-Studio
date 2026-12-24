import {bindMedia} from './media-clipboard.mjs?v=1819adbc0954';
import {displayTags} from './graph.mjs?v=cd21934b8756';
import {getType,uploadedName} from './reuse-media.mjs?v=b7d41e5e998e';
import {chatPoster} from './chat-media.mjs?v=b488ce24d02b';
import {el,btn,check} from './ui.mjs?v=dbe7632316be';
import {pieces,recipeFor,editList,runningTime,dependsOn,priorShot,needsFrame} from './storyboard.mjs?v=45d52c333195';

const id=()=>crypto.randomUUID(),key='studio1:director-v1';
const newProject=()=>({id:id(),title:'Untitled film',brief:'',continuity:'',scenes:[],ratio:'16:9'});
const shot=(kind='video')=>({id:id(),kind,title:'',prompt:'',model:'',mode:'text',seconds:5,transition:'cut',
  pin:true,selected:true,parts:[],versions:[],settings:{},refs:[],guides:[]});
const box=(cls,...items)=>{const b=el('div',cls);b.append(...items);return b};
const row=(...items)=>box('dr-row',...items);
const note=t=>el('span','dr-note',t);
const link=(file,url,text='Download')=>{const a=el('a','dr-btn',text);a.href=url;a.download=file.filename;return a};
async function post(action,data){
  const r=await fetch('/api/generation-studio/director/'+action,{method:'POST',headers:{
    'Content-Type':'application/json','X-Studio-Director':'1'},body:JSON.stringify(data)});
  const result=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(result.error||'Restart the updated ComfyUI extension to use Director editing.');
  return result;
}
export function mountDirector(root,api){
  let book;
  try{book=JSON.parse(localStorage.getItem(key))}catch{}
  if(!book?.projects?.length)book={projects:[newProject()]};
  if(!book.current){book.current=book.projects[0].id;try{localStorage.setItem(key,JSON.stringify(book))}catch{}}
  let project=book.projects.find(p=>p.id===book.current)||book.projects[0];
  let scene=project.scenes[0],paused=true,working=false,exporting=false,viewing=false;
  let issue='',storageError=false;
  let revision=id();
  const reviews=new Map();
  const planIds=new WeakMap();
  function planId(){
    if(!jobs().length)return;
    if(!planIds.has(project.plan))planIds.set(project.plan,id());
    return planIds.get(project.plan);
  }
  const dialog=el('dialog','dr-review'),status=el('div','dr-status'),preview=el('div','dr-preview');
  document.body.append(dialog);
  const active=()=>book.projects.find(p=>p.plan?.length);
  const jobs=()=>project.plan||[];
  let watching=false;
  function watchPlan(){
    const needed=!paused&&!!active();
    if(watching!==needed){watching=needed;api.watchSequence?.(needed)}
  }
  function save(){
    revision=id();reviews.clear();
    book.current=project.id;
    try{localStorage.setItem(key,JSON.stringify(book));storageError=false;return true}
    catch{if(!storageError)api.toast('Storage full. Export the project before closing Studio.');storageError=true;paused=true;return false}
    finally{watchPlan()}
  }
  function warn(e){issue=e.message||String(e);api.toast(issue);status.textContent=issue}
  const action=(text,fn,style='',icon='')=>btn(text,async()=>{try{await fn()}catch(e){warn(e)}},'dr-btn '+style,icon);
  function control(label,input){
    const wrap=el('label','dr-field');wrap.append(el('span','',label),input);return wrap;
  }
  function field(obj,k,label,type='text',hint='',after){
    const f=el(type==='area'?'textarea':'input');
    if(type!=='area')f.type=type;
    if(type==='number'){f.min='0';f.step='0.1'}
    f.value=obj[k]??'';f.placeholder=hint;
    f.oninput=()=>{
      obj[k]=type==='number'?Number(f.value):f.value;save();
      if(obj!==scene)return;
      const labels=root.querySelector('.dr-active .dr-lines');
      if(labels){
        labels.children[0].textContent=obj.title||'Untitled';
        labels.children[1].textContent=obj.kind+' · '+obj.seconds+' s';
        labels.children[2].textContent=changed(obj)?'Review changes':obj.prompt||'Add a prompt';
      }
      if(k==='seconds'&&obj.kind!=='image'){
        const feedback=root.querySelector('.dr-split');
        if(feedback)try{feedback.textContent='Clips · '+pieces(obj,profile(obj)).map(c=>c.duration+'s').join(' + ')}
        catch{feedback.textContent='Check duration and model'}
      }
    };
    f.onchange=()=>{after?.();if(obj===scene||k==='title')setTimeout(()=>{if(!root.contains(document.activeElement)&&!dialog.open)render()},150)};
    return control(label,f);
  }
  function select(label,value,options,change){
    const input=el('select');
    for(const opt of options){
      const [v,t]=Array.isArray(opt)?opt:[opt,opt];input.add(new Option(t,v));
    }
    input.value=value;input.onchange=()=>{change(input.value);save();render()};
    return control(label,input);
  }
  function profile(s){return api.models().find(p=>p.kind===s.kind&&p.id===s.model)}
  function available(s){return api.models().filter(p=>p.kind===s.kind)}
  function assign(s,p){
    s.model=p?.id||'';s.mode=p?.modes[0]||'text';s.settings={};s.refs=[];s.guides=[];s.first=s.last=null;
    if(s.kind==='audio')s.seconds=10;
  }
  function remember(s){
    if(!s.prompt&&!s.parts.length)return;
    const {versions,...snapshot}=s;
    s.versions.unshift({...structuredClone(snapshot),saved:Date.now()});
    s.versions.length=Math.min(20,s.versions.length);
  }
  function append(s){
    if(project.scenes.length>=120)throw Error('A project holds 120 shots.');
    if(!s.model)assign(s,available(s)[0]);
    if(!s.title)s.title='Shot '+(project.scenes.length+1);
    project.scenes.push(s);scene=s;save();
  }
  function revise(prompt){
    if(!scene||project.plan?.length)return api.toast('Choose an editable shot in Director first.');
    remember(scene);scene.prompt=prompt;save();render();
  }
  // Add new drafts only. Keep the current project intact if an invalid scene,
  // the project limit or a storage error prevents saving the entire set.
  function addDrafts(scenes){
    if(project.plan?.length)throw Error('Finish or clear the active Director plan first.');
    if(!Array.isArray(scenes)||!scenes.length)throw Error('Ask for a storyboard in Chat first.');
    if(project.scenes.length+scenes.length>120)throw Error('This would exceed 120 shots. Start another Director project or shorten the storyboard.');
    const drafts=scenes.map((item,i)=>{
      if(!item||typeof item.prompt!=='string'||!item.prompt.trim())throw Error('Add a prompt for scene '+(i+1)+' before sending it to Director.');
      if(!['image','video','audio'].includes(item.kind))throw Error('Choose image, video or audio for scene '+(i+1)+'.');
      const s=shot(item.kind),choices=available(s);
      const p=item.model?choices.find(m=>m.id===item.model):choices.find(m=>m.modes.includes('text'))||choices[0];
      if(item.model&&!p)throw Error('The storyboard model is unavailable. Scan Models before adding these scenes.');
      assign(s,p);
      if(p?.modes.includes('text'))s.mode='text';
      s.title=String(item.title||'').trim()||'Shot '+(project.scenes.length+i+1);
      s.prompt=item.prompt;
      s.seconds=Number(item.seconds??5);
      if(!Number.isFinite(s.seconds)||s.seconds<=0||s.seconds>600)throw Error('Choose a duration up to 600 seconds for '+s.title+'.');
      s.transition=s.kind==='video'&&item.transition==='continue'?'continue':'cut';
      return s;
    });
    project.scenes.push(...drafts);
    if(!save()){
      project.scenes.splice(-drafts.length);
      throw Error('Free local storage before adding this storyboard. No shots were added.');
    }
    scene=drafts.at(-1);cover();render();
    return drafts;
  }
  function plan(scenes){
    try{return addDrafts(scenes).map(s=>s.id)}
    catch(error){api.toast(error.message)}
  }
  const sourceFor=(group,i,count)=>'chat:'+group+':'+i+':'+count;
  function entryFor(s,clip,i,count,groupId,retry=false){
    return {sid:s.id,i,count,clip,source:groupId?sourceFor(groupId,i,count):'director-'+id(),retry};
  }
  function queuedJob(entry,list){
    // A retry reuses its part's source. Only a submission interrupted before
    // its queue ID was saved can be recovered by source alone.
    if(entry.job)return list.find(j=>j.id===entry.job);
    if(entry.submitting)return list.find(j=>j.sourceId===entry.source&&!entry.attempts?.includes(j.id));
  }
  function sequenceStatus(groupId,index,list=api.jobs()){
    const owner=book.projects.find(p=>p.scenes.some(s=>s.groupId===groupId));
    const s=owner?.scenes.find(s=>s.groupId===groupId);
    const entry=owner?.plan?.find(e=>e.sid===s.id&&e.i===index);
    if(entry){
      const job=queuedJob(entry,list);
      if(job)return job;
      return {kind:s.kind,status:entry.blocked||(paused?'paused':'waiting')};
    }
    const part=s?.parts[index];
    if(part?.file)return {id:part.job,kind:s.kind,file:part.file,progress:100,status:'completed'};
    return {kind:s?.kind,status:'canceled'};
  }
  function cutNote(s,p){
    if(s.kind!=='video'||needsFrame(s,1,p))return '';
    return s.mode==='omni'?'All reference slots are in use. Clips keep those references and use cuts.':
      'This setup cannot continue from a frame. Clips use cuts.';
  }
  function addSequence(recipe,plan,partPrompts,groupId,run){
    if(dialog.open||exporting)throw Error('Finish the current Director review or export first.');
    if(project.plan?.length||run&&active())throw Error('Finish or clear the current Director plan first.');
    if(project.scenes.length>=120)throw Error('A project holds 120 shots. Start another project first.');
    if(!groupId||book.projects.some(p=>p.scenes.some(s=>s.groupId===groupId)))throw Error('This sequence is already in Director.');
    const {kind,model,mode,prompt,settings,refs,guides,first,last}=structuredClone(recipe);
    if(!['audio','video'].includes(kind)||!prompt?.trim())throw Error('A sequence needs a video or audio prompt.');
    const s={...shot(kind),kind,model,mode,prompt,settings:{...settings,autoRatio:false,autoDuration:false},
      refs:refs||[],guides:guides||[],first,last,pin:false,fromChat:true,groupId,originalPrompt:prompt,seconds:plan.totalSeconds,partSeconds:[...plan.parts]};
    const p=profile(s);
    if(!p?.modes.includes(mode))throw Error('Scan Models and check the selected workflow before continuing.');
    const clips=pieces(s,p);
    if(clips.length<2||!Array.isArray(plan.parts)||clips.length!==plan.parts.length||
       clips.some((c,i)=>c.duration!==plan.parts[i]||c.duration!==c.length))
      throw Error('The model’s duration choices changed. Review this request before continuing.');
    if(Array.isArray(partPrompts)&&partPrompts.length===clips.length)s.partPrompts=partPrompts.slice();
    s.title=p.name+' · '+s.seconds+'s';
    const previous=project.plan;
    project.scenes.push(s);
    if(run){
      project.plan=clips.map((clip,i)=>entryFor(s,clip,i,clips.length,groupId));
      paused=false;
    }
    if(!save()){
      project.scenes.pop();project.plan=previous;
      throw Error('Free up local storage before adding this sequence.');
    }
    scene=s;issue='';cover();render();
    if(run)tick();
    return {id:s.id,note:cutNote(s,p)};
  }
  function runChat(command,scenes,priorIds){
    if(command==='help')return {text:'Ask me to create a storyboard in Director, or send a draft with “Send this storyboard to Director.” Edit the shots, then say “Generate selected shots” or “Generate project.” Review the jobs before approval. When the shots are ready, ask for “Build a preview” or “Export film.”'};
    if(command==='status'){
      const total=project.scenes.length;
      const ready=project.scenes.filter(s=>s.parts.length&&s.parts.every(p=>p?.file)&&!changed(s)).length;
      const pending=jobs().length,entry=jobs()[0];
      const job=entry&&queuedJob(entry,api.jobs());
      const state=exporting?'Exporting film.':pending?
        (paused?'Paused. ':'')+pending+' job'+(pending===1?'':'s')+' remaining.'+
          (job?.status==='running'?' Current clip '+Math.round(job.progress||0)+'%.':''):
        total?'No active plan.':'Ask me to create a storyboard in Director.';
      return {text:[project.title||'Untitled film',ready+' of '+total+' shots ready',state,issue].filter(Boolean).join(' · ')};
    }
    if(command==='append'||command==='create'){
      if(priorIds?.some(id=>project.scenes.some(s=>s.id===id)))return {
        text:'This storyboard is already in Director. Open the project to edit its shots.',added:priorIds};
      const added=addDrafts(scenes);
      const notes=[];
      if(added.some(s=>!s.model))notes.push('Choose available models in Director before rendering.');
      if(added.some(s=>/@(?:image|video|audio)[-_]?\d+\b/i.test(s.prompt)))notes.push('Link your reference files in the editor before rendering.');
      return {text:['Added '+added.length+' shot'+(added.length===1?'':'s')+' to “'+(project.title||'Untitled film')+'”.',...notes,
        'Say “Generate project” to review the jobs.'].join(' '),added:added.map(s=>s.id)};
    }
    if(dialog.open)throw Error('Finish the current Director review first.');
    if(command==='project'||command==='selected'){
      if(!project.scenes.length)throw Error('No shots in Director yet. Ask me to create a storyboard in Director first.');
      const shots=command==='selected'?project.scenes.filter(s=>s.selected):project.scenes;
      review(shots);
      return {text:'Opened the Director review for '+shots.length+' shot'+(shots.length===1?'':'s')+'. Choose Approve & queue to start.'};
    }
    if(command==='preview'||command==='export'){
      exportFilm(command==='preview');
      return {text:'Opened the Director '+command+' review. Choose Continue to start.'};
    }
    throw Error('Try “Director status” or “How do I use Director?”');
  }
  function cover(){for(const m of preview.querySelectorAll('video,audio'))m.pause();preview.replaceChildren();viewing=false}
  function show(file,kind){
    cover();viewing=kind!=='audio';
    const media=el(kind==='image'?'img':kind);media.src=api.view(file);
    bindMedia(media,{url:api.view(file),name:file.filename});
    if(kind!=='image'){media.controls=true;media.preload='metadata'}
    preview.append(row(note(file.filename),action('Hide',cover)),media);
  }
  window.addEventListener('studio-privacy',cover);
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&viewing)cover()});
  function choose(p){cover();project=p;scene=p.scenes[0];issue='';save();render()}
  async function snapshot(){
    const copy=structuredClone(project);delete copy.plan;delete copy.export;
    for(const scene of copy.scenes)delete scene.versions;
    const file=await post('project',{...copy,schema:'studio-project-1'});
    link(file,api.view(file)).click();api.toast('Project JSON saved in H3_Studio.');
  }
  async function importPlan(file){
    if(!file)return;
    if(file.size>3_000_000)throw Error('Select a Studio project under 3 MB.');
    const raw=JSON.parse(await file.text());
    if(raw?.schema!=='studio-project-1'||!Array.isArray(raw.scenes)||raw.scenes.length>120)throw Error('Choose a Studio project JSON.');
    const p=newProject();
    for(const field of ['title','brief','continuity'])if(typeof raw[field]==='string')p[field]=raw[field];
    if(['16:9','9:16','1:1'].includes(raw.ratio))p.ratio=raw.ratio;
    for(const item of raw.scenes){
      if(!['image','video','audio'].includes(item?.kind)||typeof item.prompt!=='string')throw Error('Invalid project scene.');
      const s=shot(item.kind);
      for(const k of ['title','prompt','direction','dialogue','sound','model','mode'])if(typeof item[k]==='string')s[k]=item[k];
      if(!['edit','text','omni','frames'].includes(s.mode))throw Error('Unknown workflow.');
      for(const k of ['seconds','trim','tail','fade','position','volume'])if(Number.isFinite(item[k])&&item[k]>=0&&item[k]<=600)s[k]=item[k];
      s.transition=item.transition==='continue'?'continue':'cut';s.pin=item.pin!==false;
      for(const k of ['seed','random','audio','draft','autoRatio','autoDuration','detail','ratio','format']){
        const v=item.settings?.[k];
        if(['random','audio','draft','autoRatio','autoDuration','detail'].includes(k)&&typeof v==='boolean'||k==='seed'&&Number.isSafeInteger(v)||k==='ratio'&&['16:9','9:16','1:1','4:3','3:4','3:2','2:3','21:9'].includes(v)||k==='format'&&['mp3','flac','opus'].includes(v))s.settings[k]=v;
      }
      // Imported metadata can never bind to an unrelated local file or run a job.
      s.relink=names(item).map(n=>String(n).slice(0,180));p.scenes.push(s);
    }
    book.projects.push(p);choose(p);api.toast('Imported drafts. Relink references in the editor.');
  }
  function addExisting(record){
    if(project.plan?.length)throw Error('Finish the current plan first.');
    const r=record.recipe,next=shot(record.kind);
    if(r)Object.assign(next,{model:r.model,mode:r.mode,prompt:r.prompt,settings:r.settings,refs:r.refs||[],
      guides:r.guides||[],first:r.first,last:r.last,seconds:r.kind==='image'?5:r.settings?.seconds||5});
    next.title=record.modelName||record.file.filename;
    next.pin=false;
    append(next);
    next.parts=[{file:record.file,kind:next.kind,job:record.id,recipe:r,seed:record.seed,length:next.seconds,signature:signature(next)}];
    save();render();
  }
  function sidebar(){
    const side=el('div','dr-side'),file=el('input');file.type='file';file.accept='.json';file.hidden=true;
    file.onchange=()=>importPlan(file.files[0]).catch(warn);
    side.append(row(el('strong','dr-brand','Director'),action('+ New',()=>{const p=newProject();book.projects.push(p);choose(p)})),
      select('Project',project.id,book.projects.map(p=>[p.id,p.title||'Untitled film']),v=>choose(book.projects.find(p=>p.id===v))),
      field(project,'title','Project name'),field(project,'brief','Creative brief','area','Story, audience and mood…'),
      field(project,'continuity','Continuity sheet','area','Characters, voices, locations, lighting…'),
      note('Pinned shots include this text. Use Chat to develop the brief into scenes.'),
      action('Save project JSON',snapshot,'','download'),file,action('Import draft JSON',()=>file.click(),'','upload'));
    const recent=api.recentFiles().filter(r=>r.file?.subfolder==='H3_Studio'&&r.recipe?.settings&&
      ['image','audio','video'].includes(r.kind)&&!/[\\/]/.test(r.file.filename)).slice(0,50);
    if(recent.length){
      const pick=el('details');pick.append(el('summary','','Add from recent Library'));
      for(const item of recent)pick.append(action(item.file.filename,()=>addExisting(item),'',item.kind));
      side.append(pick);
    }
    if(project.pin)side.append(note('Reference set · '+names(project.pin).join(', ')));
    if(active()&&active()!==project)side.append(action('Return to active plan',()=>choose(active())));
    return side;
  }
  const names=s=>[s.first,...(s.refs||[]),...(s.guides||[]),s.last].filter(Boolean).map(f=>f.name||f.path);
  function changed(s){
    const model=profile(s);
    return s.parts.some((p,i)=>{
      const dep=dependsOn(project.scenes,s,i,model);
      return p&&((p.parent||'')!==(dep?.file?.filename||'')||dep&&dep.kind!=='image'&&p.parentEnd!==dep.length-(i?0:Number(priorShot(project.scenes,s)?.tail||0)));
    })||
      s.parts.some(p=>p&&p.signature!==signature(s));
  }
  const signature=s=>JSON.stringify([s.kind,s.model,s.mode,s.kind==='image'?null:s.seconds,s.prompt,s.pin&&project.continuity,s.direction,s.dialogue,s.sound,
    s.settings,s.transition,s.refs,s.first,s.last,s.guides,...(s.partSeconds?[s.partSeconds]:[])]);
  function storyboard(){
    const list=el('div','dr-board');
    const top=row(el('strong','dr-brand','Storyboard'),note(project.scenes.length+(project.scenes.length===1?' shot':' shots')));
    list.append(top,row(...['video','image','audio'].map(kind=>action('+ '+kind,()=>{append(shot(kind));render()}))));
    if(!project.scenes.length)list.append(box('dr-empty',el('strong','','Start with a shot'),note('Add a video, still or audio track here, or send a reviewed plan from Chat.')));
    for(const [i,s] of project.scenes.entries()){
      const entry=box('dr-shot'+(s===scene?' dr-active':''));
      const focus=action('',()=>{cover();scene=s;render()});
      focus.append(el('span','dr-order',String(i+1).padStart(2,'0')),box('dr-lines',el('strong','',s.title||'Untitled'),
        note(s.kind+' · '+s.seconds+' s'+(s.parts.length?' · '+s.parts.filter(Boolean).length+' saved':'')),
        note(changed(s)?'Review changes':s.prompt||'Add a prompt')));
      const checked=check('',s.selected,v=>{s.selected=v;save()});
      checked.firstChild.setAttribute('aria-label','Select '+s.title);
      entry.append(checked,focus);list.append(entry);
    }
    return list;
  }
  function captureInto(s,d){
    remember(s);
    const {kind,model,mode,prompt,settings,refs,guides,first,last}=d;
    delete s.relink;
    if(kind!==s.kind)Object.assign(s,{parts:[],trim:0,tail:0,fade:0,position:0,transition:'cut'});
    Object.assign(s,{kind,model,mode,prompt,settings:settings||{},refs:refs||[],guides:guides||[],first,last});
    if(kind!=='image')s.seconds=d.seconds||settings?.seconds||5;
    save();render();
  }
  function inspector(){
    const s=scene,pane=el('div','dr-inspect');
    if(!s){
      pane.append(el('strong','dr-brand','Shot inspector'),note('Start from your current settings and references.'),
        action('Use current editor',async()=>{const source=await api.capture();const next=shot(source.kind);append(next);captureInto(next,source)},'dr-primary'));
      return pane;
    }
    const index=project.scenes.indexOf(s),p=profile(s);
    function move(offset){
      const n=index+offset;if(!project.scenes[n])return;
      project.scenes.splice(index,1);project.scenes.splice(n,0,s);save();render();
    }
    const revisions=el('details'),summary=el('summary','','Versions · '+s.versions.length);revisions.append(summary);
    for(const [i,v] of s.versions.entries()){
      revisions.append(action('Restore '+new Date(v.saved).toLocaleTimeString()+' · '+v.parts.length+' clips',()=>{
        const copy=structuredClone(s.versions[i]);remember(s);
        Object.assign(s,shot(copy.kind),copy,{versions:s.versions});save();render();
      }));
    }
    const options=available(s).map(x=>[x.id,x.name]);
    if(!p)options.unshift([s.model,s.model?'Missing · '+s.model:'Choose a model']);
    const title=row(el('strong','dr-brand','Shot '+(index+1)),action('↑',()=>move(-1)),action('↓',()=>move(1)),
      action('Duplicate',()=>{const copy=structuredClone(s);copy.id=id();delete copy.groupId;copy.title+=' copy';copy.parts=[];copy.versions=[];append(copy);render()}),
      action('Remove',()=>{project.scenes.splice(index,1);scene=project.scenes[index]||project.scenes.at(-1);cover();save();render()}));
    pane.append(title,field(s,'title','Shot name'),row(
      select('Model',s.model,options,v=>{remember(s);assign(s,available(s).find(x=>x.id===v))}),
      select('Workflow',s.mode,p?.modes||[s.mode],v=>{remember(s);assign(s,p);s.mode=v}),
      field(s,'seconds',s.kind==='image'?'Hold (s)':'Seconds','number')));
    if(!p)pane.append(note('Open Models or Audio, then select an available model here.'));
    if(s.kind!=='image'){
      const info=row();
      if(s.kind==='video')info.append(select('Start',s.transition,[['cut','New shot'],['continue','Continue last shot']],v=>s.transition=v));
      const feedback=el('span','dr-note dr-split');info.append(feedback);
      if(p)try{feedback.textContent='Clips · '+pieces(s,p).map(c=>c.duration+'s').join(' + ')}catch{feedback.textContent='Check duration and model'}
      if(s.model==='hyperflow')info.append(select('Quality',String(s.settings.flashSteps||6),
        [['4','Quick · 4'],['6','Balanced · 6'],['8','Fine · 8']],v=>s.settings.flashSteps=Number(v)));
      if(s.kind==='video'&&p?.audio)info.append(check('Sound',s.settings.audio!==false,v=>{s.settings.audio=v;save()}));
      pane.append(info);
      if(p&&s.seconds>Math.max(...(p.seconds||[]))&&cutNote(s,p))pane.append(note(cutNote(s,p)));
    }
    pane.append(field(s,'prompt','Prompt','area','Describe what happens here…'),
      check('Pin continuity sheet',s.pin,v=>{s.pin=v;save()}),
      field(s,'direction','Direction','text','Movement, framing or performance'),
      row(field(s,'dialogue','Dialogue / voice'),field(s,'sound','Sound cues')),
      row(action('Use current editor',async()=>captureInto(s,await api.capture())),
        action('Apply to editor',async()=>api.restore({...s,settings:{...s.settings,seconds:s.seconds,autoDuration:false}}))));
    if(s.relink?.length)pane.append(note('Relink in the editor · '+s.relink.join(', ')));
    if(names(s).length)pane.append(note(names(s).join('  ·  ')),
      action('Pin this reference set',()=>{project.pin=structuredClone({kind:s.kind,mode:s.mode,refs:s.refs,guides:s.guides,first:s.first,last:s.last});save();render()}));
    if(project.pin?.kind===s.kind&&p?.modes.includes(project.pin.mode))pane.append(action('Use pinned references',()=>{
      remember(s);Object.assign(s,structuredClone(project.pin));save();render()}));
    pane.append(row(action('Save version',()=>{remember(s);save();render()}),action('Review shot',()=>review([s]),'dr-primary')),revisions);
    return pane;
  }
  function timeline(){
    const area=el('div','dr-timeline');
    let time='';try{const cuts=editList(project);time=cuts.length?runningTime(cuts).toFixed(2)+' s':''}catch{}
    area.append(row(el('strong','dr-brand','Timeline'),note(time||'Waiting for shots'),
      select('Canvas',project.ratio,['16:9','9:16','1:1'],v=>project.ratio=v),
      action('Build preview',()=>exportFilm(true)),action('Export MP4',()=>exportFilm(false))));
    const tracks=el('div','dr-tracks');
    for(const s of project.scenes){
      const t=action(s.title+' · '+s.seconds+'s',()=>{scene=s;render()},(s===scene?'dr-current ':'')+'dr-'+s.kind,s.kind);
      t.style.flexBasis=Math.min(330,105+8*s.seconds)+'px';tracks.append(t);
    }
    area.append(tracks);
    const s=scene;
    if(s){
      const tools=row();
      if(s.kind!=='image')tools.append(field(s,'trim','Trim start (s)','number'),field(s,'tail','Trim end (s)','number'),field(s,'volume','Volume ×','number'));
      if(s.kind==='audio')tools.append(field(s,'position','Start at (s)','number'));
      else tools.append(select('Transition',String(s.fade||0),[['0','Cut'],['0.25','Dissolve ¼ s'],['0.5','Dissolve ½ s'],['1','Dissolve 1 s'],['2','Dissolve 2 s']],v=>s.fade=+v));
      area.append(tools);
      s.parts.forEach((part,i)=>{
        if(!part?.file){area.append(note('Clip '+(i+1)+' pending'));return}
        area.append(row(note('Clip '+(i+1)+' · '+(s.kind==='image'?s.seconds:part.length)+' s · Seed '+part.seed),
          action(s.kind==='audio'?'Player':'Show clip',()=>show(part.file,part.kind)),link(part.file,api.view(part.file)),
          action('Retry clip',()=>review([s],i)),action('Use seed',()=>{s.settings.seed=part.seed;s.settings.random=false;save();api.toast('Fixed seed applied to this shot.')}),
          action('Restore draft',()=>api.restore(part.recipe))));
      });
      if(changed(s))area.append(note('A draft or source frame changed. Review dependent clips before export.'));
    }
    if(project.export)area.append(row(note('Last export · '+project.export.seconds.toFixed(2)+' s'),action('Show',()=>show(project.export,'video')),
      link(project.export,api.view(project.export))));
    area.append(preview);
    return area;
  }
  function confirm(title,description,lines,label,fn){
    dialog.replaceChildren(el('h2','',title),note(description));
    for(const line of lines)dialog.append(el('p','',line));
    dialog.append(row(action('Back',()=>dialog.close()),action(label,async()=>{dialog.close();await fn()},'dr-primary')));
    dialog.showModal();
  }
  function exportFilm(isPreview,present=confirm){
    const p=project,clips=editList(p);
    if(!clips.length)throw Error('Add shots first.');
    if(exporting||active()||api.busy()||api.assistantBusy())throw Error('Wait for the queue and local assistant to finish before exporting.');
    const lines=p.scenes.filter(changed).map(s=>s.title+' · saved clip differs from the current draft.');
    present(isPreview?'Build preview':'Export film',runningTime(clips).toFixed(2)+' seconds · '+p.ratio+' · 24 fps. Saves a new MP4 in Library. Audio ends with the picture.',lines,'Continue',async()=>{
      if(exporting||active()||api.busy()||api.assistantBusy())throw Error('Wait for the queue and local assistant to finish before exporting.');
      exporting=true;issue='';status.textContent='Encoding on CPU…';
      try{
        const file=await post('export',{clips,preview:isPreview,ratio:p.ratio});
        p.export=file;save();render();api.toast('MP4 saved to Library. Choose Show to view.');
        api.remoteOutcome?.('video','completed');
      }catch(error){
        api.remoteOutcome?.('video','failed');throw error;
      }finally{exporting=false}
    });
  }
  function review(shots,only,present=confirm){
    if(!shots.length)throw Error('Select at least one shot first.');
    if(active())throw Error('Finish the current plan or clear its remaining steps.');
    const entries=[],lines=[];
    for(const s of shots){
      const p=profile(s);
      if(['edit','omni'].includes(s.mode)&&!s.refs.length)throw Error('Attach references to '+s.title+' using the editor.');
      if(s.mode==='frames'&&s.transition!=='continue'&&!s.first&&!s.last&&!s.guides.length)throw Error('Attach a frame in the editor first.');
      if(!p?.modes.includes(s.mode))throw Error('Choose an installed model and mode for '+s.title+'.');
      if(s.relink?.length)throw Error('Relink the references for '+s.title+' in the editor, then use the current editor.');
      if(!s.prompt.trim())throw Error('Write a prompt for '+s.title+'.');
      if(s.mode==='text'&&/@(?:image|video|audio)[-_]?\d+\b/i.test(s.prompt))
        throw Error('Link the references for '+s.title+' in the editor or remove its tags before rendering.');
      const clips=pieces(s,p);
      if(only!=null&&(only>=clips.length||clips.length!==s.parts.length||clips.some((c,i)=>c.length!==s.parts[i]?.length)))throw Error('The shot length changed. Review the whole shot.');
      const linked=clips.some((_,i)=>needsFrame(s,i,p));
      if(linked){
        const prev=priorShot(project.scenes,s);
        if(s.transition==='continue'&&(!prev||!shots.includes(prev)&&!prev.parts.at(-1)?.file))throw Error('Include the previous visual shot or start with a cut.');
        const index=clips.findIndex((_,i)=>needsFrame(s,i,p));
        recipeFor(project,s,clips[index],index,clips.length,{type:'image'},p);
      }
      lines.push(s.title+' · '+p.name+' · '+s.mode+' · '+(only==null?clips.map(c=>c.duration+'s').join(' + '):'Retry clip '+(only+1))+
        (linked?' · continues from the last frame':clips.length>1&&cutNote(s,p)?' · '+cutNote(s,p):'')+
        (names(s).length?' · '+names(s).join(', '):'')+'\n'+s.prompt);
      clips.forEach((clip,i)=>{
        if(only!=null&&i!==only)return;
        const entry=entryFor(s,clip,i,clips.length,s.groupId,only!=null);
        if(s.groupId)entry.attempts=api.jobs().filter(j=>j.sourceId===entry.source).map(j=>j.id);
        entries.push(entry);
      });
    }
    if(entries.length>120)throw Error('Select at most 120 jobs per plan.');
    present('Review '+entries.length+' job'+(entries.length===1?'':'s'),'One at a time. Studio checks available memory before dispatch. Keep Studio open. Existing versions stay in Library.',lines,'Approve & queue',()=>{
      if(active())throw Error('A plan is already running.');
      for(const s of shots)remember(s);
      project.plan=entries;paused=false;issue='';
      if(!save()){delete project.plan;throw Error('Free local storage before approving.')}
      cover();render();tick();
    });
  }
  async function cancelPlan(){
    const p=project,entry=p.plan[0];paused=true;watchPlan();
    if(working)throw Error('Finishing preparation. Try again in a moment.');
    if(entry.job&&!await api.cancel(entry.job)){
      const current=api.jobs().find(j=>j.id===entry.job);
      if(current&&['queued','running'].includes(current.status))throw Error('This job is busy. Wait a moment and try cancel again.');
    }
    p.plan=[];issue='';save();render();
  }
  function displayName(name){
    return typeof name==='string'?name.split(/[\\/]/).at(-1)
      .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(-140).replace(/^[\uDC00-\uDFFF]/,''):'';
  }
  // Resolve only active slots on this shot. A tag always has the same number
  // as in the editor, even when a different reference needs to be relinked.
  function savedRefs(s){
    const list=[];
    if(!s||s.relink?.length||!['edit','omni','frames'].includes(s.mode))return list;
    const tags=displayTags({...s,profile:profile(s)});
    for(const [item,aliases] of tags){
      const filename=uploadedName(item.path);
      if(!filename||item.missing||getType({name:filename})!==item.type)continue;
      for(const tag of aliases){
        const type=tag.slice(1,tag.indexOf('-')).toLowerCase();
        if(type!==item.type&&!(type==='audio'&&item.type==='video'&&item.sound))continue;
        let name=displayName(item.name)||filename;
        if(/^phone-[0-9a-f]{32}\./.test(name))name=tag.slice(1)+name.slice(name.lastIndexOf('.'));
        list.push({tag,name,filename,type});
      }
    }
    return list;
  }
  async function previewTag(req,s,checkAccess){
    const ref=savedRefs(s).find(item=>item.tag===req.tag);
    if(!ref)throw Error('This shot has no matching reference.');
    // Never use the supplied display label, a project import or phone input
    // to construct a path. Only stored uploads in the Studio input folder.
    const query=new URLSearchParams({filename:ref.filename,subfolder:'H3_Studio',type:'input'});
    const response=await fetch('/api/view?'+query,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000)});
    const limit=(ref.type==='audio'?24:96)*1024*1024;
    if(!response.ok||Number(response.headers.get('Content-Length'))>limit){
      await response.body?.cancel();
      throw Error('Reference preview unavailable.');
    }
    const file=await response.blob();
    if(!file.size||file.size>limit)throw Error('Reference preview unavailable.');
    const result=await chatPoster({file,type:ref.type,tag:ref.tag});
    if(await checkAccess()===false||project.id!==req.project||revision!==req.revision||
       project.scenes.find(item=>item.id===req.shot)!==s||
       !savedRefs(s).some(item=>item.tag===ref.tag&&item.filename===ref.filename))
      throw Error('Director changed. Refresh before continuing.');
    return result;
  }
  // The phone gets a storyboard and one inspector, never the stored recipes,
  // workflow graphs, output paths, file identifiers, or undo snapshots.
  function phoneState(requested){
    const s=project.scenes.find(item=>item.id===requested)||scene||project.scenes[0];
    const short=(value,n=64)=>String(value??'').slice(0,n).replace(/[\uD800-\uDBFF]$/,'');
    const entry=jobs()[0],job=entry&&queuedJob(entry,api.jobs());
    const textFields=(item,keys,max)=>Object.fromEntries(keys.map(k=>[k,short(item?.[k],max)]));
    const fields=['prompt','direction','dialogue','sound'];
    let split=[],runtime;
    if(s)try{split=pieces(s,profile(s)).map(c=>c.duration)}catch{}
    try{runtime=runningTime(editList(project))}catch{}
    const projects=[project,...book.projects.filter(p=>p!==project)].slice(0,80);
    const snapshot={
      projects:projects.map(p=>({id:p.id,title:short(p.title,40)})),project:project.id,revision,
      title:short(project.title,120),...textFields(project,['brief','continuity'],4000),ratio:project.ratio,
      longProject:project.title.length>120||[project.brief,project.continuity].some(v=>v?.length>4000),
      runtime,exported:project.export?.seconds,exporting,otherPlan:active()&&active()!==project?active().id:null,
      warning:storageError?'Storage full. Free space on your computer.':issue?'Check Director on the computer for details.':'',
      plan:{id:planId(),remaining:jobs().length,paused,blocked:entry?.blocked,status:job?.status,progress:job?.progress},
      shots:project.scenes.map((x,i)=>({id:x.id,title:short(x.title,40)||'Shot '+(i+1),kind:x.kind,
        seconds:x.seconds,selected:x.selected,done:x.parts.filter(p=>p?.file).length,changed:changed(x)})),
      shot:s?{id:s.id,title:short(s.title,120),kind:s.kind,model:s.model,mode:s.mode,
        ...textFields(s,['prompt'],4000),...textFields(s,fields.slice(1),800),
        longShot:s.title.length>120||fields.some(k=>s[k]?.length>(k==='prompt'?4000:800)),
        selected:s.selected,pin:s.pin,seconds:s.seconds,transition:s.transition,
        audio:s.settings.audio!==false&&!!profile(s)?.audio,flashSteps:s.settings.flashSteps||6,
        random:s.settings.random!==false,seed:s.settings.seed??0,trim:s.trim||0,tail:s.tail||0,
        position:s.position||0,volume:s.volume??1,fade:s.fade||0,versions:s.versions.map(v=>v.saved),
        split,refs:names(s).length,missing:!!s.relink?.length,
        savedItems:savedRefs(s).map(({tag,name})=>({tag,name})),
        parts:s.parts.map(p=>p?.file?{seed:p.seed,length:p.length}:null)}:null,
    };
    return snapshot;
  }
  function editPhoneShot(source,req){
    const s=structuredClone(source);
    const p=available(s).find(x=>x.id===(req.model??s.model));
    if(!p)throw Error('Choose an installed model.');
    const mode=req.mode??(p.id===s.model?s.mode:p.modes[0]);
    if(!p.modes.includes(mode))throw Error('Select a supported workflow.');
    if(p.id!==s.model||mode!==s.mode){
      const seconds=s.seconds;assign(s,p);s.mode=mode;s.seconds=seconds;
      delete s.relink;
    }
    for(const k of ['title','prompt','direction','dialogue','sound'])if(k in req){
      if(typeof req[k]!=='string'||req[k].length>(k==='prompt'?4000:k==='title'?120:800))throw Error('Shorten the '+k+' field.');
      s[k]=req[k];
    }
    for(const k of ['seconds','trim','tail','position','volume','fade'])if(k in req){
      if(!Number.isFinite(req[k])||req[k]<(k==='seconds'?0.1:0)||req[k]>(['volume','fade'].includes(k)?2:600))throw Error('Check '+k+'.');
      s[k]=req[k];
    }
    if('transition' in req&&s.kind==='video'){
      if(!['cut','continue'].includes(req.transition))throw Error('Choose a supported transition.');
      s.transition=req.transition;
    }
    for(const k of ['selected','pin','random','audio'])if(k in req){
      if(typeof req[k]!=='boolean')throw Error('Invalid setting.');
      if(k==='audio'&&req.audio&&!p.audio)throw Error('This model has no sound output.');
      if(k==='selected'||k==='pin')s[k]=req[k];else s.settings[k]=req[k];
    }
    if('seed' in req){
      if(!Number.isSafeInteger(req.seed)||req.seed<0||req.seed>(s.kind==='audio'?Number.MAX_SAFE_INTEGER:999999999999999))throw Error('Check the fixed seed.');
      s.settings.seed=req.seed;
    }
    if('flashSteps' in req){
      if(p.id!=='hyperflow'||![4,6,8].includes(req.flashSteps))throw Error('Choose 4, 6 or 8 steps.');
      s.settings.flashSteps=req.flashSteps;
    }
    if('refs' in req){
      const list=req.refs;
      const limit=mode==='frames'?(p.last===false?1:2):mode==='text'?0:Math.min(p.maxRefs||1,mode==='omni'?12:16);
      if(!Array.isArray(list)||list.length>limit)throw Error('Too many references for this workflow.');
      const refs=list.map((r,i)=>{
        // The server resolves paired-device upload IDs before queueing this command.
        const m=/^H3_Studio\/(phone-[0-9a-f]{32}\.(png|jpg|webp|mp4|wav))$/.exec(r?.path);
        if(!m)throw Error('Choose a file from this phone.');
        const type=m[2]==='wav'?'audio':m[2]==='mp4'?'video':'image';
        if(type!==r.type||type!=='image'&&(mode!=='omni'||p.videoRefs===false||type==='audio'&&p.audioRefs===false))
          throw Error('This reference type is unavailable for this workflow.');
        if(type!=='image'&&(!Number.isFinite(r.duration)||r.duration<2||r.duration>15))throw Error('Use a clip between 2 and 15 seconds.');
        const label=displayName(req.labels?.[i]);
        const name=label&&label.split('.').pop().toLowerCase().replace(/^jpeg$/,'jpg')===m[2]?label:m[1];
        return {type,path:r.path,name,width:r.width,height:r.height,duration:r.duration,sound:false};
      });
      if(mode==='omni'){
        if(refs.length&&!refs.some(r=>r.type!=='audio'))throw Error('Include an image or video alongside audio.');
        for(const type of ['image','video','audio']){
          const items=refs.filter(r=>r.type===type);
          if(items.length>(type==='image'?9:3)||items.reduce((n,r)=>n+(r.duration||0),0)>15.005)throw Error('Check '+type+' reference limits.');
        }
      }
      s.guides=[];s.first=s.last=null;delete s.relink;
      s.refs=mode==='frames'?[]:refs;
      if(mode==='frames'){s.first=refs[0]||null;s.last=refs[1]||null}
    }
    return s;
  }
  async function remoteCommand(req,checkAccess,device){
    if(!device||typeof checkAccess!=='function'||await checkAccess()===false)throw Error('Reconnect your phone.');
    const {action,shot:target}=req;
    if(action==='state')return phoneState(target);
    const controlling=['pause','resume','cancel'].includes(action);
    if(req.revision!==(controlling?planId():revision)||action!=='choose'&&req.project!==project.id)throw Error('Director changed on the computer. Refresh before continuing.');
    const s=project.scenes.find(item=>item.id===target);
    if(action==='previewTag')return previewTag(req,s,checkAccess);
    if(dialog.open||exporting||root.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea'))
      throw Error('Finish the current edit or review on the computer first.');
    if(action==='choose'){
      const p=book.projects.find(p=>p.id===req.project);
      if(!p)throw Error('Project not found.');
      choose(p);return phoneState();
    }
    if(controlling){
      if(!jobs().length)throw Error('No active plan in this project.');
      if(action==='cancel')await cancelPlan();
      else{
        paused=action==='pause';issue='';
        if(!paused)delete jobs()[0].blocked;
        if(!save())throw Error('Check storage on the computer.');
        render();tick();
      }
      return phoneState(target);
    }
    if(jobs().length)throw Error('Finish or cancel the current plan first.');
    if(['review','preview','export'].includes(action)){
      const approval=id();
      let summary;
      const present=(title,description,lines,label,run)=>{
        // Never relay a local reference name or the desktop-only review text.
        summary={approval,title,description,label,lines:lines.slice(0,120).map(line=>Array.from(line.split('\n')[0].split(' · ').slice(0,4).join(' · ')).slice(0,100).join(''))};
        for(const [key,value] of reviews)if(value.expires<=Date.now())reviews.delete(key);
        reviews.set(device,{approval,revision,run,exporting:action!=='review',expires:Date.now()+120000});
      };
      if(action==='review'){
        const shots=req.scope==='shot'&&s?[s]:req.scope==='selected'?project.scenes.filter(x=>x.selected):req.scope==='project'?project.scenes:[];
        if(req.offset!=null&&(req.scope!=='shot'||!Number.isInteger(req.offset)||req.offset<0))throw Error('Invalid clip.');
        review(shots,req.offset,present);
      }else exportFilm(action==='preview',present);
      return {review:summary,revision};
    }
    if(action==='queue'){
      const pending=reviews.get(device);
      reviews.delete(device);
      if(!pending||pending.revision!==revision||pending.approval!==req.approval||pending.expires<=Date.now())
        throw Error('Review the current shots again before starting.');
      if(pending.exporting&&(api.busy()||api.assistantBusy()||active()))throw Error('Wait for the queue and local assistant to finish before exporting.');
      const result=pending.run();
      if(result?.catch)result.catch(warn);
      return phoneState(target);
    }
    if(!['new','project','add','edit','move','duplicate','remove','restore'].includes(action))
      throw Error('Unknown Director action.');
    const previous=structuredClone(project),selected=scene?.id,oldProject=project;
    if(action==='new'){
      if(book.projects.length>=80)throw Error('Manage existing projects on the computer first.');
      project=newProject();book.projects.push(project);scene=undefined;
    }else if(action==='project'){
      const patch={};
      for(const k of ['title','brief','continuity'])if(k in req){
        if(typeof req[k]!=='string'||req[k].length>(k==='title'?120:4000))throw Error('Shorten the '+k+' field.');
        patch[k]=req[k];
      }
      if('ratio' in req){
        if(!['16:9','9:16','1:1'].includes(req.ratio))throw Error('Choose a supported canvas.');
        patch.ratio=req.ratio;
      }
      Object.assign(project,patch);
    }else if(action==='add'){
      if(project.scenes.length>=120||!['image','video','audio'].includes(req.kind))throw Error('Choose a valid shot type within the 120-shot limit.');
      const next=shot(req.kind);assign(next,available(next)[0]);
      next.title='Shot '+(project.scenes.length+1);
      scene=editPhoneShot(next,req);project.scenes.push(scene);
    }else{
      if(!s)throw Error('Choose a shot.');
      const index=project.scenes.indexOf(s);
      if(action==='edit'){
        const next=editPhoneShot(s,req);remember(s);
        Object.assign(s,next,{versions:s.versions});scene=s;
      }else if(action==='restore'){
        if(!Number.isInteger(req.version)||!s.versions[req.version])throw Error('Version not found.');
        const copy=structuredClone(s.versions[req.version]);remember(s);
        Object.assign(s,shot(copy.kind),copy,{versions:s.versions});scene=s;
      }else if(action==='duplicate'){
        if(project.scenes.length>=120)throw Error('This project has 120 shots.');
        scene={...structuredClone(s),id:id(),title:(s.title||'Shot').slice(0,115)+' copy',parts:[],versions:[]};
        delete scene.groupId;project.scenes.push(scene);
      }else if(action==='move'){
        if(![-1,1].includes(req.offset)||!project.scenes[index+req.offset])throw Error('Cannot move beyond the storyboard.');
        project.scenes.splice(index,1);project.scenes.splice(index+req.offset,0,s);scene=s;
      }else{
        project.scenes.splice(index,1);scene=project.scenes[index]||project.scenes.at(-1);
      }
    }
    if(!save()){
      if(action==='new')book.projects.pop();
      project=oldProject;Object.assign(project,previous);book.current=project.id;
      scene=project.scenes.find(item=>item.id===selected);
      throw Error('Free storage on the computer before changing the project.');
    }
    cover();render();return phoneState(action==='project'?target:scene?.id);
  }
  function render(){
    if(root.hidden)return;
    const layout=el('div','dr-layout');
    const work=el('div','dr-work'),tools=row(el('strong','dr-brand','Production'),status);
    const toolbar=row(action('Queue',api.openQueue,'','list'));
    if(jobs().length){
      toolbar.append(action(paused?'Resume':'Pause after clip',()=>{
        paused=!paused;issue='';
        if(!paused)delete jobs()[0].blocked;
        save();render();tick();
      }),
        action('Cancel plan',cancelPlan));
    }else toolbar.append(action('Generate selected',()=>review(project.scenes.filter(s=>s.selected))),
      action('Generate project',()=>review(project.scenes),'dr-primary','spark'));
    tools.append(toolbar);work.append(tools);
    const grid=box('dr-grid',storyboard(),inspector());
    const side=sidebar(),line=timeline(),locked=!!jobs().length;
    if(locked){
      for(const control of [...grid.querySelectorAll('input,textarea,select,button'),...side.querySelectorAll('input,textarea'),...line.querySelectorAll('input,select,button')])control.disabled=true;
    }
    work.append(grid,line);layout.append(side,work);root.replaceChildren(layout);
    status.textContent=issue||(jobs().length?(paused?'Paused · ':'')+jobs().length+' remaining':storageError?'Storage full':'Saved locally');
  }
  async function tick(){
    if(working)return;
    const p=active(),entry=p?.plan[0];
    if(!entry)return;
    const s=p.scenes.find(x=>x.id===entry.sid);
    const existing=queuedJob(entry,api.jobs());
    if(!existing&&(entry.job||entry.submitting)){
      paused=true;entry.blocked='failed';watchPlan();
      if(project===p)status.textContent='Waiting for queue recovery. Check Library before canceling an unconfirmed plan.';
      return;
    }
    if(existing){
      entry.job=existing.id;
      if(['running','queued'].includes(existing.status)){
        if(p===project)status.textContent=(paused?'Pausing · ':'')+s.title+' · '+existing.status+' '+Math.round(existing.progress||0)+'%';
        return;
      }
      if(existing.status==='completed'&&existing.file){
        if(entry.i===0&&!entry.retry)s.parts=Array(entry.count).fill(null);
        s.parts[entry.i]={file:existing.file,kind:s.kind,job:entry.job,recipe:entry.recipe,seed:entry.recipe?.settings.seed??existing.seed,
          length:entry.clip.length,parent:entry.parent,parentEnd:entry.parentEnd,signature:signature(s)};
        p.plan.shift();
        if(!p.plan.length){paused=true;api.toast('Plan complete. Review clips in Director.')}
        save();render();
      }else{
        paused=true;entry.blocked=existing.status==='canceled'?'canceled':'failed';
        (entry.attempts??=[]).push(existing.id);
        entry.job=null;entry.submitting=false;
        issue='Job stopped. Resume to retry or cancel the remaining plan.';save();render();
      }
      return;
    }
    if(paused||api.assistantBusy())return;
    working=true;
    try{
      const model=profile(s);
      if(!model)throw Error('The selected model is unavailable. Scan Models before resuming.');
      const prev=dependsOn(p.scenes,s,entry.i,model);
      let frame;
      if(needsFrame(s,entry.i,model)){
        if(!prev?.file)throw Error('Finish the prior clip first.');
        const base=entry.i?s:priorShot(p.scenes,s);
        const end=prev.kind==='image'?0:prev.length-(entry.i?0:Number(base?.tail||0));
        if(prev.kind!=='image'&&end<=0)throw Error('Review the previous trim point.');
        entry.parent=prev.file.filename;entry.parentEnd=end;
        frame=await post('frame',{filename:prev.file.filename,kind:prev.kind,end});
      }
      const request=recipeFor(p,s,entry.clip,entry.i,entry.count,frame,model);
      const spec=await api.prepare(request);
      if(paused||p.plan[0]!==entry)return;
      entry.recipe=spec.recipe;entry.submitting=true;
      if(!save())throw Error('Free storage before resuming.');
      entry.job=api.enqueue(spec,entry.source);entry.submitting=false;save();
    }catch(e){
      paused=true;entry.submitting=false;entry.blocked='failed';warn(e);save();render();
      if(!entry.job)api.remoteOutcome?.(s.kind,'failed');
      if(s.groupId)api.sequenceFailure?.();
    }finally{working=false}
  }
  window.addEventListener('studio-background-tick',tick);
  setInterval(tick,1300);
  return {cover,refresh:render,remoteCommand,modelUpdate:()=>{if(!root.contains(document.activeElement))render()},
    project:()=>({id:project.id,title:project.title,brief:project.brief,continuity:project.continuity,
      selected:scene?{title:scene.title,prompt:scene.prompt}:null,shots:project.scenes.slice(0,24).map(({title,prompt,kind,direction,seconds})=>({title,prompt:prompt.slice(0,400),kind,direction,seconds}))}),
    busy:()=>!!active()&&!paused||exporting,plan,revise,runChat,addSequence,sequenceStatus};
}
