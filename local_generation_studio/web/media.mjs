import {bindMedia} from './media-clipboard.mjs?v=1819adbc0954';
import {referenceMenu} from './mentions.mjs?v=88ad1ff3e3e9';
import {el,btn,$,icon,check,error,toast} from './ui.mjs?v=dbe7632316be';
import {maxFiles,frameCount,guideMode,issue,displayTags,resolveAuto,remapMentions,referencePlan,limits,types} from './graph.mjs?v=cd21934b8756';
import {accept,getType,inspect} from './reuse-media.mjs?v=b7d41e5e998e';
export const groups=Object.values(accept).join(',');
const attachmentKey='studio.hideAttachments';
let uploadLimit=100*1024*1024;
fetch('/api/features').then(r=>r.json()).then(f=>uploadLimit=f.max_upload_size||uploadLimit).catch(()=>{});
export function mediaTools(getState,update,zoom,updateAuto){
  const box=$('media'),picker=$('picker');
  let privateMode=false,hideAttachments=false;
  const hidden=()=>privateMode||hideAttachments;
  const mentions=referenceMenu(getState,hidden);
  function closePreview(){
    const dialog=$('zoom');
    if(!dialog)return;
    for(const player of dialog.querySelectorAll('video,audio'))player.pause();
    if(dialog.open)dialog.close();
    dialog.querySelector('div')?.replaceChildren();
  }
  function applyPrivacy(focus=false){
    if(hidden()){
      box.classList.add('attachments-private');
      closePreview();
    }
    const s=getState();
    if(s)show(s,true);
    else box.replaceChildren();
    if(focus)$('toggleAttachmentPreviews')?.focus({preventScroll:true});
  }
  function setPrivate(value){
    if(privateMode===!!value)return;
    privateMode=!!value;
    if(privateMode){
      hideAttachments=true;
      try{localStorage.setItem(attachmentKey,'1')}catch{}
    }
    applyPrivacy();
  }
  function readPreference(){
    try{return localStorage.getItem(attachmentKey)==='1'}catch{return hideAttachments}
  }
  function syncPreference(){
    if(privateMode)return;
    const next=readPreference();
    if(hideAttachments===next)return;
    hideAttachments=next;
    applyPrivacy();
  }
  hideAttachments=readPreference();
  window.addEventListener('storage',e=>{if(e.key===attachmentKey||e.key===null)syncPreference()});
  window.addEventListener('pageshow',syncPreference);
  function heading(title,count){
    const head=el('div','row attachment-head');
    head.append(el('span','label',title));
    if(count)head.append(el('span','sub',count));
    const toggle=btn('',()=>{
      if(privateMode)return;
      hideAttachments=!hideAttachments;
      try{localStorage.setItem(attachmentKey,hideAttachments?'1':'0')}catch{}
      applyPrivacy(true);
    });
    toggle.id='toggleAttachmentPreviews';
    toggle.disabled=privateMode;
    toggle.title=privateMode?'Turn off Privacy mode to show previews':
      hidden()?'Show attachment previews in all modes':'Show only filenames in all modes';
    const eye=el('i');eye.setAttribute('aria-hidden','true');
    const path=hidden()?'M3 3l18 18M10 5.5a10 10 0 0 1 2-.2c6.5 0 10 6.7 10 6.7a18 18 0 0 1-3 4M6 6.9C3.5 9 2 12 2 12s3.5 6.7 10 6.7c1.9 0 3.6-.6 5-1.5M9.6 9.6a3.4 3.4 0 0 0 4.8 4.8':
      'M2 12S5.5 5.3 12 5.3 22 12 22 12 18.5 18.7 12 18.7 2 12 2 12ZM15.3 12a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 1 1 6.6 0';
    eye.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
    toggle.append(eye,document.createTextNode(privateMode?'Previews hidden':hidden()?'Show previews':'Hide previews'));
    head.append(toggle);
    box.append(head);
  }
  function choose(slot,replace=null){
    const state=getState();
    picker.value='';picker.multiple=!replace&&['refs','guides'].includes(slot);
    picker.accept=replace?accept[replace.type]:slot==='refs'&&state.mode==='omni'&&state.profile?.videoRefs!==false?(state.profile?.audioRefs===false?accept.image+','+accept.video:groups):accept.image;
    picker.onchange=()=>addFiles(state,slot,Array.from(picker.files),replace);
    picker.click();
  }
  function unused(s,extra){
    const used=new Set([...s.guides,...extra].map(x=>x.index));
    if(s.mode==='frames'&&s.first)used.add(0);
    if(s.mode==='frames'&&s.last)used.add(frameCount(s)-1);
    const end=frameCount(s)-1;
    for(const n of [Math.floor(end/2),0,end,...Array.from({length:end+1},(_,i)=>i)])if(!used.has(n))return n;
    throw Error('Every available frame already has a guide.');
  }
  async function addFiles(s,slot,files,replace=null){
    if(!s||!files.length||s!==getState())return;
    const many=['refs','guides'].includes(slot);
    if((replace||!many)&&files.length>1)return error('Choose one file for this slot.');
    const temp=[],urls=[];
    try{
      if(!replace&&slot==='refs'&&s.refs.length+files.length>maxFiles(s))throw Error('You can add '+Math.max(0,maxFiles(s)-s.refs.length)+' more file(s) in this mode.');
      for(const file of files){
        const type=getType(file);
        if(replace&&replace.type!==type)throw Error('Choose a replacement of the same file type.');
        if(s.profile?.videoRefs===false&&slot==='refs'&&type!=='image')throw Error('Use image files for HyperFlow references.');
        if(!type||type!=='image'&&(s.mode!=='omni'||slot!=='refs'))throw Error('Use JPG, PNG or WebP pictures. Omni also accepts MP4, WebM and audio clips.');
        if(file.size>=uploadLimit-4096)throw Error('Choose a file smaller than '+Math.round(uploadLimit/1048576)+' MB for this ComfyUI server.');
        const url=URL.createObjectURL(file);urls.push(url);
        const item=await inspect(file,type,url);
        if(replace?.missing){
          if(replace.nickname)item.nickname=replace.nickname;
          if(type==='video')item.sound=replace.sound;
        }
        if(s.profile?.audioRefs===false)item.sound=false;
        if(slot==='guides')item.index=replace?replace.index:unused(s,temp);
        temp.push(item);
      }
      if(s!==getState())throw Error('Mode changed. Add your files again.');
      if(replace&&!(many?s[slot].includes(replace):s[slot]===replace))throw Error('This attachment changed. Choose the file again.');
      const candidate=!many?temp[0]:replace?s[slot].map(f=>f===replace?temp[0]:f):[...s[slot],...temp];
      const next={...s,[slot]:candidate};
      const warn=issue({...next,...resolveAuto(next)},false);
      if(warn)throw Error(warn);
      const previous=many?replace:s[slot];
      if(previous?.url?.startsWith('blob:'))URL.revokeObjectURL(previous.url);
      if(slot==='guides')s[slot]=candidate;
      else changeRefs(s,()=>{s[slot]=candidate},previous,temp[0]);
    }catch(e){urls.forEach(u=>URL.revokeObjectURL(u));return error(e.message)}
    if(slot==='guides')s.guidesOpen=true;
    update();
  }
  function drop(slot,title,sub,plus=false){
    const b=btn('',()=>choose(slot),'drop',plus?'plus':'upload');b.append(el('span','',title));
    if(sub)b.append(el('small','',sub));b.dataset.slot=slot;
    b.ondragover=e=>{e.preventDefault();b.classList.add('drag')};b.ondragleave=()=>b.classList.remove('drag');
    b.ondrop=e=>{e.preventDefault();e.stopPropagation();b.classList.remove('drag');addFiles(getState(),slot,[...e.dataTransfer.files])};
    return b;
  }
  function changeRefs(s,change,replaced,replacement){
    const previous=displayTags(s);
    change();
    const text=remapMentions(s,previous,replaced,replacement);
    if(text!==s.prompt){
      s.prompt=text;
      toast(text.includes('[Missing ')?'A tag lost its file. Replace or remove the missing tag.':'Prompt tags updated to follow your files.');
    }
  }
  function remove(s,slot,f){
    const next=Array.isArray(s[slot])?s[slot].filter(a=>a!==f):null;
    if(slot==='guides')s[slot]=next;
    else changeRefs(s,()=>{s[slot]=next});
    if(f.url?.startsWith('blob:'))URL.revokeObjectURL(f.url);
    update();
  }
  function card(s,slot,f,name){
    const wrap=el('div',f.missing?'ref missing':'ref');
    const compact=hidden()||f.missing;
    const cut=()=>remove(s,slot,f);
    if(!f.missing)bindMedia(wrap,f,cut);
    const replace=btn(compact?'Replace':'',()=>choose(slot,f),'replace','sync');
    replace.title='Replace '+f.file.name;replace.setAttribute('aria-label',replace.title);
    if(compact){
      const details=el('div','attachment-details');
      const file=el('bdi','attachment-name',f.file.name);
      file.title=f.file.name;
      details.append(el('span','attachment-role',f.missing?name+' · Missing':name),file);
      wrap.append(details);
    }else{
      const thumb=btn('',()=>{if(!hidden()&&thumb.isConnected)zoom(f.url,f.type,f,cut)},'thumb');
      bindMedia(thumb,f,cut);
      thumb.ondragstart=e=>e.preventDefault();
      if(f.type==='audio')thumb.append(icon('audio'));
      else{
        const m=el(f.type==='image'?'img':f.type);
        m.draggable=false;
        if(f.type==='video'){m.preload='metadata';m.muted=true}
        else m.alt='';
        m.src=f.url;thumb.append(m);
      }
      thumb.title=f.file.name;thumb.append(el('span','',name));
      wrap.append(thumb);
    }
    wrap.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();wrap.classList.add('drag')}};
    wrap.ondragleave=()=>wrap.classList.remove('drag');
    wrap.ondrop=e=>{
      e.preventDefault();e.stopPropagation();wrap.classList.remove('drag');
      addFiles(s,slot,[...e.dataTransfer.files],f);
    };
    const x=btn('',()=>remove(s,slot,f),'remove','close');x.title='Remove '+name;x.setAttribute('aria-label',x.title);
    wrap.append(replace,x);
    if(f.missing)return wrap;
    if(f.type==='video'&&(s.profile?.audioRefs!==false||f.sound))wrap.append(check('Use audio',f.sound,v=>{changeRefs(s,()=>{f.sound=v});update()}));
    if(f.type!=='image')wrap.append(el('div','fine',f.duration.toFixed(2)+' s'));
    if(slot==='refs'&&s.mode==='edit'&&f!==s.refs[0]){
      wrap.append(btn('Use as source',()=>{changeRefs(s,()=>{s.refs=[f,...s.refs.filter(x=>x!==f)]});update()},'quiet'));
    }
    if(hidden()&&slot==='refs'){
      const peers=s.refs.filter(item=>item.type===f.type);
      if(peers.length>1){
        const arrows=el('div','attachment-order');
        for(const step of [-1,1]){
          const next=peers[peers.indexOf(f)+step];
          const move=btn('',()=>{
            const i=s.refs.indexOf(f),j=s.refs.indexOf(next);
            if(i<0||j<0)return;
            changeRefs(s,()=>{[s.refs[i],s.refs[j]]=[s.refs[j],s.refs[i]]});
            update();
          },step<0?'earlier':'later','down');
          move.disabled=!next;move.title='Move '+name+(step<0?' up':' down');
          move.setAttribute('aria-label',move.title);arrows.append(move);
        }
        wrap.append(arrows);
      }
    }
    return wrap;
  }
  function referenceNames(s,labels){
    const details=el('details');details.id='referenceNames';
    details.open=!!s.namesOpen;
    const title=el('summary');
    title.append(el('span','','Name references'),el('small','','Optional'),icon('down'));
    details.append(title,el('div','fine','Use words from your prompt. Give related files the same name, like “boy”. Blank fields use filenames. Labels stay in this draft.'));
    for(const [file,[tag]] of labels){
      if(!tag)continue;
      const label=el('label','nameRow'),input=el('input');
      input.type='text';input.maxLength=52;input.autocomplete='off';
      input.value=file.nickname||'';input.placeholder=file.file.name;
      input.title=file.file.name;
      input.setAttribute('aria-label','Name for '+tag);
      input.oninput=()=>{
        file.nickname=input.value;
        referenceHint(s);
      };
      input.onkeydown=e=>{
        if(e.key==='Enter'&&!e.isComposing&&!e.ctrlKey&&!e.metaKey){
          e.preventDefault();$('prompt').focus();
        }
      };
      label.append(el('span','',tag),input);details.append(label);
    }
    details.ontoggle=()=>{if(details.isConnected)s.namesOpen=details.open};
    return details;
  }
  function referenceHint(s){
    const hint=$('referenceHint');
    if(!hint)return;
    const {tagged,ordered,described=[]}=referencePlan(s);
    const describe=labels=>labels.length<=2?labels.join(', '):labels.length+' references';
    const parts=[];
    if(s.refs.some(f=>f.missing))parts.push('Replace or remove missing files to continue.');
    if(tagged.length)parts.push('Tagged · '+describe(tagged));
    if(ordered.length)parts.push('Auto matched · '+describe(ordered));
    for(const group of described){
      const text=(group.reason==='name'?'“'+group.subject+'”':'By count')+' → '+describe(group.labels);
      if(!parts.includes(text))parts.push(text);
    }
    if(!parts.length)parts.push('Auto · '+(s.refs.length===1?'1 file included':'All '+s.refs.length+' files included')+($('tags').childElementCount?' · Type @ to specify a file':''));
    const text=parts.join('\n'),label=hint.querySelector('span');
    if(label.textContent!==text)label.textContent=text;
    hint.title='Studio sends every attached reference. Tags identify specific files. The model interprets the rest from your prompt.';
    const active=new Set([...tagged,...ordered,...described.flatMap(g=>g.labels)]);
    for(const chip of $('tags').children)chip.classList.toggle('matched',active.has(chip.textContent));
  }
  function timeline(s){
    const range=$('guideRange');
    if(!range)return;
    const end=frameCount(s)-1;
    range.textContent='Pin pictures to frames 0–'+end+'. Guides are separate from named references.';
    for(const field of box.querySelectorAll('.guide input'))field.max=end;
  }
  function tagButton(item,tag){
    const b=btn(tag,()=>mentions.insert(tag));
    b.title='Insert '+tag+' for '+item.file.name;
    $('tags').append(b);
  }
  function show(s,transition=false){
    mentions.close();
    box.replaceChildren();$('tags').replaceChildren();
    box.classList.toggle('attachments-private',hidden());
    box.classList.toggle('attachments-changing',transition);
    const omni=s.mode==='omni',imagesOnly=omni&&s.profile?.videoRefs===false;
    if(s.mode==='edit'||omni){
      heading(omni?'Omni references':'Source & references',s.refs.length+' / '+maxFiles(s));
      const labels=displayTags(s),cards=el('div','refs');
      for(const [item,values] of labels){
        const source=!omni&&item===s.refs[0];
        const name=source?('Source'+(values.length?' · '+values[0]:'')):values[0]||'Reference';
        cards.append(card(s,'refs',item,name));
        if(item.missing)continue;
        for(const tag of values)tagButton(item,tag);
      }
      if(cards.childElementCount)box.append(cards);
      const counts=types.map(t=>s.refs.filter(x=>x.type===t).length+' / '+limits[t]+' '+({image:'images',video:'videos',audio:'audio'}[t])).join('  ·  ');
      if(s.refs.length<maxFiles(s))box.append(drop('refs',s.refs.length?'Add references':imagesOnly?'Drop reference images':omni?(s.profile?.audioRefs===false?'Drop pictures or videos':'Drop pictures, videos or audio'):'Drop your source picture here',imagesOnly?'JPG, PNG or WebP · Up to '+maxFiles(s)+' images':omni?'At least one picture or video':maxFiles(s)===1?'JPG, PNG or WebP':'JPG, PNG or WebP · Select multiple files',s.refs.length>0));
      if(imagesOnly){
        box.append(el('div','fine','HyperFlow accepts still images here. Use MiniMax H3 or Pika H3 Flex for video or audio references.'));
      }else if(omni){
        box.append(el('div','fine',s.profile?.audioRefs===false?counts.split('  ·  ').slice(0,2).join('  ·  '):counts),el('div','fine','Use 24 fps video. Clips must be 2–15 s each, up to 15 s per media type.'+(s.profile?.audioRefs===false?' Audio references unavailable.':' Enable audio only for clips with sound.')));
      }else box.append(el('div','fine','The first picture is the source. Others guide the edit.'));
      if(s.refs.length){
        const hint=el('div','fine autoHint');hint.id='referenceHint';
        hint.setAttribute('role','status');
        hint.append(icon('spark'),el('span'));
        box.append(hint);
        if($('tags').childElementCount&&s.profile?.tag!=='source')box.append(referenceNames(s,labels));
        referenceHint(s);
      }
    }
    if(s.mode==='frames'){
      const r=el('div','frameRow');heading('Keyframes');
      const labels=displayTags(s);
      for(const slot of (s.profile?.last===false?['first']:['first','last'])){
        const label=slot==='first'?'First frame':'Last frame';
        const item=s[slot],tag=labels.get(item)?.[0];
        r.append(item?card(s,slot,item,label+' · '+tag):drop(slot,label,'Drop a picture'));
        if(tag&&!item.missing)tagButton(item,tag);
      }
      if(s.profile?.last===false)r.style.gridTemplateColumns='1fr';
      box.append(r,el('div','fine',s.profile?.last===false?'This model uses a first frame only.':s.profile?.requiresFirst?'Add a first frame and an optional last frame. Images are center-cropped to your chosen ratio.':'Use either frame or both. Images are center-cropped to your chosen ratio.'));
    }
    if(guideMode(s)){
      const d=el('details');d.id='guideDetails';d.open=!!s.guidesOpen||s.guides.some(g=>g.missing);
      d.ontoggle=()=>{if(d.isConnected)s.guidesOpen=d.open};
      const title=el('summary');title.append(icon('frame'),document.createTextNode('Timeline guides'+(s.guides.length?' · '+s.guides.length:'')),icon('down'));d.append(title);
      const hint=el('div','fine');hint.id='guideRange';d.append(hint);
      for(const f of s.guides){
        const r=el('div','guide'),controls=el('div'),lab=el('label','', 'Frame '),input=el('input');
        input.type='number'; input.min=0;input.max=frameCount(s)-1;input.step=1;input.value=f.index;
        const time=el('span','sub'),range=el('input'),row=el('div','row'),presets=el('nav');
        range.type='range';range.min=0;range.max=input.max;range.step=1;range.setAttribute('aria-label','Position on timeline');
        function change(i){
          f.index=i;updateAuto();range.value=i;
          if(document.activeElement!==input)input.value=i;
          time.textContent=Number.isFinite(i)?(i/24).toFixed(2)+' s':'—';
          error(issue(s,false));
        }
        range.oninput=()=>change(range.valueAsNumber);
        input.oninput=()=>change(input.valueAsNumber);
        range.value=f.index;time.textContent=(f.index/24).toFixed(2)+' s';
        presets.append(btn('Start',()=>change(0)),btn('Middle',()=>change(Math.floor(range.max/2))),btn('End',()=>change(+range.max)));
        lab.append(input);row.append(lab,time);
        controls.append(row,range,presets);
        r.append(card(s,'guides',f,'Guide'),controls);d.append(r);
      }
      d.append(drop('guides','Add timeline pictures',null,true));box.append(d);timeline(s);
    }
  }
  document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()});
  document.addEventListener('drop',e=>{
    if(!e.dataTransfer.files.length)return;e.preventDefault();
    const s=getState();
    if(!s||$('creator')?.hidden||$('modelsDialog').open)return;
    if(['edit','omni'].includes(s.mode))return addFiles(s,'refs',[...e.dataTransfer.files]);
    if(s.mode==='frames')return addFiles(s,s.first&&s.profile?.last!==false?'last':'first',[...e.dataTransfer.files]);
    toast(s.kind==='image'?'Choose Edit to add a source picture.':'Choose Frames or Omni to add references.');
  });
  return {show,addFiles,setPrivate,timeline,referenceHint};
}
