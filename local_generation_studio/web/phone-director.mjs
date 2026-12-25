// This module also runs in the pinned Android and iOS companions. All requests
// use the paired phone bridge, never the editor's local endpoints.
export function mountPhoneDirector(root,api){
  let state,epoch=0,busy=false,timer,dirty=false,projectDirty=false,shotDirty=false;
  let hideFiles=()=>{};
  let shotField;
  function clearEditor(){
    hideFiles();hideFiles=()=>{};
    shotField?.dispose();shotField=null;
  }
  const approve=api.confirm||window.confirm.bind(window);
  const node=(tag,text='',name='')=>{
    const n=document.createElement(tag);n.textContent=text;if(name)n.className=name;return n;
  };
  const container=(cls,...items)=>{const e=node('div','',cls);e.append(...items);return e};
  const card=(...items)=>container('sr-card',...items);
  const actions=(...items)=>container('sr-actions',...items);
  const grid=(...items)=>container('sr-grid',...items);
  const line=(...items)=>container('sr-line',...items);
  const fine=text=>node('p',text,'sr-fine');
  const badge=text=>node('span',text,'sr-dr-badge');
  const heading=(title,info)=>container('sr-line sr-dr-head',node('h2',title),badge(info));
  const hints={
    'Creative brief':'What story are you telling, and who is it for?',
    'Continuity sheet':'Describe characters, voices and details to keep consistent across shots.',
    'Direction':'Camera movement or performance',
    'Dialogue':'What should the characters say?',
    'Sound cues':'Ambience, voices or effects'
  };
  const button=(text,fn,main=false)=>{
    const b=node('button',text,main?'sr-main':'');b.type='button';
    b.onclick=()=>{if(!busy)fn()};return b;
  };
  const details=(title,...items)=>{
    const d=node('details');d.append(node('summary',title),...items);return d;
  };
  function field(title,value,kind='text',limit=120){
    const label=node('label',title);
    const control=node(kind==='area'?'textarea':kind==='select'?'select':'input');
    if(kind==='area')control.rows=4;
    else if(kind!=='select')control.type=kind;
    if(kind==='number'){control.min='0';control.max=String(limit);control.step='any';control.inputMode=title==='Seed'?'numeric':'decimal'}
    if(kind==='area'||kind==='text'){control.maxLength=limit;control.placeholder=hints[title]||''}
    if(kind==='checkbox'){label.className='sr-tick';control.checked=value;label.prepend(control)}
    else{control.value=value??'';label.append(control)}
    control.oninput=()=>{dirty=true;shotDirty=true};
    return {label,control,read:()=>kind==='checkbox'?control.checked:kind==='number'?control.valueAsNumber:control.value};
  }
  function options(control,items,value){
    control.replaceChildren(...items.map(([v,t])=>new Option(t,v)));
    if(items.some(([v])=>String(v)===String(value)))control.value=value;
  }
  function select(title,items,value){
    const f=field(title,'','select');options(f.control,items,value);return f;
  }
  function cleanDraft(){dirty=false;projectDirty=false;shotDirty=false}
  function cover(){hideFiles();shotField?.closeTip();clearTimeout(timer);epoch++;busy=false;root.inert=false}
  function reset(){cover();clearEditor();cleanDraft();state=null;root.replaceChildren()}
  function schedule(){
    clearTimeout(timer);
    if(state?.plan.remaining||state?.exporting)timer=setTimeout(()=>{
      if(root.isConnected&&!root.hidden&&!document.hidden&&!dirty&&!busy)refresh();
    },4000);
  }
  async function request(action,data={},files=[]){
    if(busy)return;
    const context=state?{project:state.project,revision:state.revision,shot:state.shot?.id}:{};
    if(['pause','resume','cancel'].includes(action))context.revision=state.plan.id;
    const stamp=++epoch;
    busy=true;clearTimeout(timer);root.inert=true;
    try{
      if(files.length){
        data.refs=[];
        if(state?.acceptsLabels)data.labels=files.map(file=>
          file.name.split(/[\\/]/).at(-1).replace(/[\x00-\x1f]/g,'').slice(-140)||'Attachment');
        for(const file of files){
          if(stamp!==epoch)return;
          api.notify('Uploading '+(data.refs.length+1)+' of '+files.length+'…');
          data.refs.push(await api.upload(file));
        }
        if(stamp!==epoch)return;
        api.notify('');
      }
      const result=await api.call({action,...context,...data});
      if(stamp!==epoch)return;
      if(result.review){review(result.review);return}
      if(!result.plan||!Array.isArray(result.shots))throw Error('Refresh Director to reconnect.');
      state=result;cleanDraft();render();
      if(action!=='state')api.notify(({queue:'Approved. Check progress in Director.',new:'Project created.',add:'Shot added. Write a prompt and save your shot.',
        edit:'Shot saved.',project:'Project saved.',remove:'Shot removed.',restore:'Version restored.',duplicate:'Shot duplicated.',
        resume:'Resuming the plan.',pause:'Pausing after the current clip.',cancel:'Plan canceled.'})[action]||'Director updated.');
      schedule();return true;
    }catch(e){
      if(stamp!==epoch)return;
      api.notify(e.message);
      if(!state)root.replaceChildren(card(fine(e.message),button('Retry',()=>refresh())));
      schedule();
    }finally{if(stamp===epoch){root.inert=false;busy=false}}
  }
  async function refresh(reviewAction){
    if(dirty&&api.privacy?.()===false&&!document.hidden&&!root.hidden)hideFiles(true);
    if(root.querySelector('input[type=file]')?.pendingSelection?.isConnected)return;
    if(dirty){api.notify('Save your changes or tap Refresh to discard them.');return}
    if(!state)root.replaceChildren(fine('Opening Director…'));
    if(!await request('state')||root.hidden||document.hidden||dirty||busy)return;
    if(['project','selected'].includes(reviewAction))return request('review',{scope:reviewAction});
    if(['preview','export'].includes(reviewAction))return request(reviewAction);
  }
  function clean(){
    if(!dirty)return true;
    api.notify('Save your changes or tap Refresh to discard them.');return false;
  }
  function review(r){
    clearEditor();
    const panel=card(node('h2',r.title),fine(r.description));
    if(r.lines.length){
      const list=node('ol','','sr-dr-list');
      for(const item of r.lines)list.append(node('li',item));
      panel.append(list);
    }
    panel.append(fine('This review expires in two minutes.'),
      actions(button('Back',render),button(r.label,()=>request('queue',{approval:r.approval}),true)));
    root.replaceChildren(node('h1','Director'),panel);
    root.scrollIntoView({block:'start'});
  }
  function render(){
    clearEditor();
    const d=state,s=d.shot,locked=!!(d.plan.remaining||d.exporting);
    const reload=button('Refresh',async()=>{
      if(!dirty||await approve('Discard your unsaved Director changes?')){cleanDraft();refresh()}
    });
    if(api.icon)reload.prepend(api.icon('refresh'));
    root.replaceChildren(container('sr-line sr-dr-title',node('h1','Director'),reload));
    if(d.warning)root.append(fine(d.warning));
    const choose=select('Project',d.projects.map(p=>[p.id,p.title||'Untitled film']),d.project);
    choose.control.oninput=null;
    choose.control.onchange=()=>{
      const project=choose.read();choose.control.value=d.project;
      if(clean())request('choose',{project});
    };
    const project=card(container('sr-dr-project',choose.label,badge(d.ratio)));
    if(!locked){
      const title=field('Project name',d.title),brief=field('Creative brief',d.brief,'area',4000),
        continuity=field('Continuity sheet',d.continuity,'area',4000),
        ratio=select('Canvas',['16:9','9:16','1:1'].map(r=>[r,r]),d.ratio);
      for(const f of [title,brief,continuity,ratio])f.control.oninput=()=>{dirty=true;projectDirty=true};
      const save=button('Save project',async()=>{
        if(shotDirty&&!await approve('Save the project settings and discard the unsaved shot edits?'))return;
        request('project',{title:title.read(),brief:brief.read(),continuity:continuity.read(),ratio:ratio.read()});
      },true);
      project.append(container('sr-dr-config',d.longProject?fine('Open this long brief on your computer to edit it.'):
        details('Project settings',title.label,ratio.label,brief.label,continuity.label,save),
        button('New project',()=>clean()&&request('new'))));
    }
    if(d.otherPlan)project.append(button('Go to active plan',()=>clean()&&request('choose',{project:d.otherPlan})));
    root.append(project);
    const {remaining,paused,progress,status,blocked}=d.plan;
    if(remaining){
      const p=card(node('h2',remaining+' job'+(remaining===1?'':'s')+' remaining'),
        fine([paused?'Paused':status||'Preparing',blocked,Number.isFinite(progress)?Math.round(progress)+'%':''].filter(Boolean).join(' · ')),
        actions(button(paused?'Resume':'Pause after clip',()=>request(paused?'resume':'pause'),true),
          button('Cancel plan',async()=>{if(await approve('Cancel the current job and remaining shots?'))request('cancel')})));
      if(Number.isFinite(progress)){
        const bar=node('progress');bar.max=100;bar.value=progress;bar.setAttribute('aria-label','Current clip');
        p.insertBefore(bar,p.lastChild);
      }
      root.append(p);
    }
    if(d.exporting)root.append(card(fine('Encoding the film on your computer…')));
    if(d.exported)root.append(card(line(fine('Last export · '+Number(d.exported).toFixed(1)+' s'),button('Library',api.library))));
    const count=d.shots.length,selectedCount=d.shots.filter(x=>x.selected).length;
    const board=card(heading('Storyboard',count+' shot'+(count===1?'':'s')));
    if(d.shots.length){
      const picker=select('Shot',d.shots.map((item,i)=>[item.id,(i+1)+' · '+item.title+' · '+item.kind+' · '+item.seconds+' s'+
        (item.changed?' · Edited':item.done?' · '+item.done+' saved':'')]),s?.id);
      picker.control.oninput=null;
      picker.control.onchange=()=>{
        const shot=picker.read();picker.control.value=s.id;
        if(clean())request('state',{shot});
      };
      board.append(picker.label);
    }else board.append(fine('Choose a shot type to start, or ask Chat to draft a storyboard.'));
    if(!locked){
      const kinds=['video','image','audio'].filter(k=>api.models().some(m=>m.kind===k));
      if(kinds.length){
        const add=container('sr-dr-add',...kinds.map(kind=>{
          const b=button('+ '+kind,()=>clean()&&request('add',{kind}));
          if(api.icon){b.textContent=kind;b.prepend(api.icon(kind));b.dataset.kind=kind}
          b.setAttribute('aria-label','+ '+kind);return b;
        }));
        add.setAttribute('role','group');add.setAttribute('aria-label','Add a shot');board.append(add);
      }else board.append(fine('Check available models on the computer to add shots.'));
    }
    root.append(board);
    if(s&&!locked)inspector(s);
    if(!s)return;
    const film=card(heading('Production',selectedCount+' selected'));
    if(!locked){
      const selected=button('Review selected',()=>clean()&&request('review',{scope:'selected'}));
      selected.disabled=!selectedCount;
      film.append(fine('Review the shots, then approve the plan. Your computer runs one job at a time.'),
        actions(selected,
          button('Review project',()=>clean()&&request('review',{scope:'project'}),true)));
      if(d.runtime>0)film.append(fine('Timeline · '+d.runtime.toFixed(2)+' s · '+d.ratio),
        actions(button('Build preview',()=>clean()&&request('preview')),button('Export MP4',()=>clean()&&request('export'))));
    }
    film.append(actions(button('Open Library',api.library)));
    root.append(film);
  }
  function inspector(s){
    const choices=api.models().filter(m=>m.kind===s.kind);
    const index=state.shots.findIndex(x=>x.id===s.id);
    const panel=card(heading('Shot '+(index+1),s.kind));
    panel.classList.add('sr-dr-editor');
    root.append(panel);
    const controls={};
    const bind=(key,f)=>{controls[key]=f;return f.label};
    const title=bind('title',field('Shot name',s.title));
    const model=select('Model',choices.map(m=>[m.id,m.name]),s.model);
    const mode=select('Workflow',[],null);
    const duration=bind('seconds',field(s.kind==='image'?'Hold (s)':'Seconds',s.seconds,'number',600));
    const prompt=field('Prompt',s.prompt,'area',4000);
    const tags=shotField=api.referenceField(root,prompt.control,{
      privacy:()=>api.privacy?.()!==false,
      poster:tag=>api.call({action:'previewTag',project:state.project,revision:state.revision,shot:s.id,tag})
    });
    prompt.control.placeholder=({video:'Describe the action, framing and camera movement…',
      image:'Describe the subject, composition and lighting…',audio:'Describe the sound, atmosphere and timing…'})[s.kind];
    const attach=node('div'),settings=node('div');
    let files=[];
    const current=()=>choices.find(m=>m.id===model.read());
    function setMode(){
      hideFiles();hideFiles=()=>{};
      files=[];attach.replaceChildren();settings.replaceChildren();delete controls.audio;delete controls.flashSteps;
      tags.update(files);
      const m=current(),workflow=mode.read();
      if(!m)return;
      if(m.id==='hyperflow')settings.append(bind('flashSteps',select('Quality',[[4,'Quick · 4'],[6,'Balanced · 6'],[8,'Fine · 8']],s.flashSteps)));
      if(m.audio&&s.kind==='video')settings.append(bind('audio',field('Generate sound',s.audio,'checkbox')));
      if(workflow==='text')return;
      const omni=workflow==='omni',frames=workflow==='frames',video=omni&&m.videoRefs!==false,audio=video&&m.audioRefs!==false;
      const max=frames?(m.last===false?1:2):Math.min(m.maxRefs||1,omni?12:16);
      const same=m.id===s.model&&workflow===s.mode;
      const wrapper=node('label',same&&s.refs?'Replace references':'＋ Add references','sr-picker');
      const picker=node('input'),list=node('div');
      picker.type='file';picker.multiple=max>1;
      picker.accept='image/png,image/jpeg,image/webp'+(video?',video/mp4':'')+(audio?',audio/wav,.wav':'');
      let peek=false,urls=[];
      const toggle=button('Show previews',()=>{peek=!peek;renderFiles()});
      toggle.hidden=true;
      hideFiles=(visible=false)=>{peek=visible;renderFiles()};
      function renderFiles(){
        for(const player of list.querySelectorAll('audio,video')){player.pause();player.removeAttribute('src');player.load()}
        for(const url of urls)URL.revokeObjectURL(url);
        urls=[];toggle.hidden=!files.length;toggle.textContent=peek?'Hide previews':'Show previews';
        list.replaceChildren();
        tags.update(files,same?s.savedItems:[]).forEach(({file:f,type,tag,name},i)=>{
          const insert=tags.tagButton(tag);
          const role=frames?(i?'Last · ':'First · '):'';
          if(!f){list.append(container('sr-ref',insert,node('span',role+name),node('small','Saved')));return}
          const remove=button('×',()=>{tags.remove(files,i);renderFiles()});
          remove.setAttribute('aria-label','Remove '+f.name);
          const row=container('sr-ref',insert,node('span',role+f.name),remove);
          if(peek){
            const media=node(type==='Image'?'img':type.toLowerCase());
            if(type!=='Image'){media.controls=true;media.playsInline=true;media.preload='metadata'}
            if(api.previewUrl)media.src=api.previewUrl(f,urls);
            else{const url=URL.createObjectURL(f);urls.push(url);media.src=url}
            row.append(media);
          }
          list.append(row);
        });
      }
      function addFiles(added){
        if(!added.length)return;
        if(added.length+files.length>max)return api.notify('Choose up to '+max+' files.');
        if(added.some(f=>!f.size||f.size>24*1024*1024))return api.notify('Each reference must be under 24 MB.');
        if(added.some(f=>!/\.(png|jpe?g|webp)$/i.test(f.name)&&!(video&&/\.mp4$/i.test(f.name))&&!(audio&&/\.wav$/i.test(f.name))))
          return api.notify('Choose supported files for this workflow.');
        dirty=true;shotDirty=true;peek=api.privacy?.()===false;
        files.push(...added);renderFiles();
      }
      renderFiles();
      picker.onchange=()=>{const added=Array.from(picker.files);picker.value='';addFiles(added)};
      wrapper.append(picker);attach.append(wrapper,toggle,list,fine((same&&s.refs?s.refs+' saved. ':'')+
        (frames?'First frame'+(max===2?' and optional last frame. ':'. '):'Up to '+max+' files. ')+
        'Images'+(video?', H.264 MP4':'')+(audio?', PCM WAV':'')+'. Uploads when you save this shot.'));
      api.attach?.(picker,addFiles,()=>Math.max(0,max-files.length));
    }
    function setModel(){
      const labels={text:'Text',edit:'Edit image',frames:'Frames',omni:'Omni'};
      options(mode.control,(current()?.modes||[]).map(k=>[k,labels[k]||k]),s.mode);
      setMode();
    }
    setModel();model.control.onchange=setModel;mode.control.onchange=setMode;
    const selected=bind('selected',field('Include in selected shots',s.selected,'checkbox'));
    const pin=bind('pin',field('Use continuity sheet',s.pin,'checkbox'));
    const extras=details('Direction and timing',pin,...['direction','dialogue','sound'].map((k,i)=>
      bind(k,field(['Direction','Dialogue','Sound cues'][i],s[k],'text',800))));
    if(s.kind==='video')extras.append(bind('transition',select('Start',[['cut','New shot'],['continue','Continue last shot']],s.transition)));
    if(s.kind!=='image')extras.append(grid(bind('trim',field('Trim start (s)',s.trim,'number',600)),bind('tail',field('Trim end (s)',s.tail,'number',600))),
      bind('volume',field('Volume ×',s.volume,'number',2)));
    if(s.kind==='audio')extras.append(bind('position',field('Start at (s)',s.position,'number',600)));
    else extras.append(bind('fade',field('Dissolve (s)',s.fade,'number',2)));
    const random=field('New seed each time',s.random,'checkbox'),seed=field('Seed',s.seed,'number',Number.MAX_SAFE_INTEGER);
    seed.control.step='1';seed.label.hidden=random.read();random.control.onchange=()=>seed.label.hidden=random.read();
    extras.append(bind('random',random),bind('seed',seed));
    async function save(){
      if(projectDirty&&!await approve('Save this shot and discard the unsaved project settings?'))return;
      const patch={};
      for(const [k,f] of Object.entries(controls)){
        if(k==='seed'&&random.read())continue;
        if(!f.control.checkValidity())return f.control.reportValidity();
        const v=k==='flashSteps'?Number(f.read()):f.read();
        if(v!==s[k]||['model','mode','random','seed','audio','flashSteps'].includes(k))patch[k]=v;
      }
      if((patch.model!==s.model||patch.mode!==s.mode)&&s.refs&&!await approve('Changing the model or workflow replaces the saved references. Continue?'))return;
      request('edit',patch,files);
    }
    if(s.longShot||!choices.length)panel.append(fine('Open this shot on your computer to edit its full settings.'));
    else panel.append(title,bind('model',model),grid(bind('mode',mode),duration),
      fine(s.split.length>1?'Saved plan · '+s.split.join(' + ')+' s':''),
      settings,attach,bind('prompt',prompt),extras,selected,actions(button('Save shot',save,true),
        button('Review shot',()=>clean()&&request('review',{scope:'shot'}))));
    const tools=details('Order and versions');
    const moves=actions();
    if(index>0)moves.append(button('Move up',()=>clean()&&request('move',{offset:-1})));
    if(index<state.shots.length-1)moves.append(button('Move down',()=>clean()&&request('move',{offset:1})));
    moves.append(button('Duplicate',()=>clean()&&request('duplicate')),
      button('Remove',async()=>clean()&&await approve('Remove this shot and its versions from the storyboard? Saved results stay in Library.')&&request('remove')));
    tools.append(moves);
    s.versions.forEach((v,i)=>tools.append(actions(button('Restore '+new Date(v).toLocaleString(),
      async()=>clean()&&await approve('Restore this saved version?')&&request('restore',{version:i})))));
    panel.append(tools);
    s.parts.forEach((part,i)=>{
      if(!part)return;
      panel.append(line(fine('Clip '+(i+1)+' · '+part.length+' s · Seed '+(part.seed??'Auto')),
        button('Retry',()=>clean()&&request('review',{scope:'shot',offset:i}))));
    });
  }
  return {refresh,cover,reset};
}
