import {el,btn,$,icon,check,error,toast} from './ui.mjs';
import {maxFiles,frameCount,guideMode,issue,tags,limits,types} from './graph.mjs';
const accept={image:'.png,.jpg,.jpeg,.webp',video:'.mp4,.webm,.mov,.m4v',audio:'.mp3,.wav,.ogg,.flac,.m4a,.aac'};
export const groups=Object.values(accept).join(',');
let uploadLimit=100*1024*1024;
fetch('/api/features').then(r=>r.json()).then(f=>uploadLimit=f.max_upload_size||uploadLimit).catch(()=>{});
function getType(file){
  const ext='.'+file.name.split('.').pop().toLowerCase();
  return types.find(t=>accept[t].split(',').includes(ext));
}
function inspect(file,type,url){
  return new Promise((resolve,reject)=>{
    const m=el(type==='image'?'img':type);
    const timer=setTimeout(()=>fail(),15000);
    function fail(){clearTimeout(timer);reject(Error('Cannot read '+file.name+'. Try PNG, JPG, H.264 MP4 or WAV.'))}
    function ready(){
      clearTimeout(timer);
      if(type!=='image'&&!Number.isFinite(m.duration))return fail();
      const duration=type==='image'?0:m.duration;
      const sound=type==='video'&&(m.audioTracks?.length>0||m.webkitAudioDecodedByteCount>0||m.mozHasAudio===true);
      resolve({file,url,type,duration,sound});
    }
    m.onerror=fail;
    if(type==='image')m.onload=ready;
    else{m.preload='metadata';m.onloadedmetadata=ready}
    m.src=url;
  });
}
export function mediaTools(getState,update,insert,zoom){
  const box=$('media'),picker=$('picker');
  function choose(slot){
    const state=getState();
    picker.value=''; picker.multiple=['refs','guides'].includes(slot);
    picker.accept=slot==='refs'&&state.mode==='omni'?(state.profile?.audioRefs===false?accept.image+','+accept.video:groups):accept.image;
    picker.onchange=()=>addFiles(state,slot,Array.from(picker.files));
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
  async function addFiles(s,slot,files){
    if(!s||!files.length||s!==getState())return;
    const many=['refs','guides'].includes(slot);
    if(!many&&files.length>1)return error('Choose one picture for that frame.');
    const temp=[],urls=[];
    try{
      if(slot==='refs'&&s.refs.length+files.length>maxFiles(s))throw Error('You can add '+Math.max(0,maxFiles(s)-s.refs.length)+' more file(s) in this mode.');
      for(const file of files){
        const type=getType(file);
        if(!type||type!=='image'&&(s.mode!=='omni'||slot!=='refs'))throw Error('Use JPG, PNG or WebP pictures. Omni also accepts MP4, WebM and audio clips.');
        if(file.size>=uploadLimit-4096)throw Error('Choose a file smaller than '+Math.round(uploadLimit/1048576)+' MB for this ComfyUI server.');
        const url=URL.createObjectURL(file);urls.push(url);
        const item=await inspect(file,type,url);
        if(s.profile?.audioRefs===false)item.sound=false;
        if(slot==='guides')item.index=unused(s,temp);
        temp.push(item);
      }
      if(s!==getState())throw Error('Mode changed. Add your files again.');
      const candidate=many?[...s[slot],...temp]:temp[0];
      const warn=issue({...s,[slot]:candidate},false);
      if(warn)throw Error(warn);
      if(!many&&s[slot])URL.revokeObjectURL(s[slot].url);
      s[slot]=candidate;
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
  function remove(s,slot,f){
    if(Array.isArray(s[slot]))s[slot]=s[slot].filter(a=>a!==f);else s[slot]=null;
    URL.revokeObjectURL(f.url);update();
    if(slot==='refs'&&s.refs.length)toast('Reference numbers updated. Check the tags in your prompt.');
  }
  function card(s,slot,f,name){
    const wrap=el('div','ref'),thumb=btn('',()=>zoom(f.url,f.type),'thumb');
    const m=el(f.type==='image'?'img':f.type);
    m.src=f.url;
    if(f.type==='video'){m.preload='metadata';m.muted=true}
    if(f.type!=='audio')thumb.append(m);else thumb.append(icon('audio'));
    thumb.title=f.file.name;thumb.append(el('span','',name));
    const x=btn('',()=>remove(s,slot,f),'remove','close');x.title='Remove '+name;x.setAttribute('aria-label',x.title);
    wrap.append(thumb,x);
    if(f.type==='video'&&(s.profile?.audioRefs!==false||f.sound))wrap.append(check('Use audio',f.sound,v=>{f.sound=v;update()}));
    if(f.type!=='image')wrap.append(el('div','fine',f.duration.toFixed(2)+' s'));
    if(slot==='refs'&&s.mode==='edit'&&f!==s.refs[0]){
      wrap.append(btn('Use as source',()=>{s.refs=[f,...s.refs.filter(x=>x!==f)];update();toast('Source changed. Check the reference numbers.')},'quiet'));
    }
    return wrap;
  }
  function show(s){
    box.replaceChildren();$('tags').replaceChildren();
    const omni=s.mode==='omni';
    if(s.mode==='edit'||omni){
      const head=el('div','row');
      head.append(el('span','label',omni?'Omni references':'Source & references'),el('span','sub',s.refs.length+' / '+maxFiles(s)));
      box.append(head);
      const labels=tags(s),cards=el('div','refs');
      for(const [item,values] of labels){
        const name=!omni&&item===s.refs[0]?'Source':values[0].slice(1,-1);
        cards.append(card(s,'refs',item,name));
        for(const tag of values){
          const b=btn(tag,()=>insert(tag));b.title='Insert '+tag+' for '+item.file.name;$('tags').append(b);
        }
      }
      if(cards.childElementCount)box.append(cards);
      const counts=types.map(t=>s.refs.filter(x=>x.type===t).length+' / '+limits[t]+' '+({image:'images',video:'videos',audio:'audio'}[t])).join('  ·  ');
      if(s.refs.length<maxFiles(s))box.append(drop('refs',s.refs.length?'Add references':omni?(s.profile?.audioRefs===false?'Drop pictures or videos':'Drop pictures, videos or audio'):'Drop your source picture here',omni?'At least one picture or video':maxFiles(s)===1?'JPG, PNG or WebP':'JPG, PNG or WebP · Select multiple files',s.refs.length>0));
      if(omni){
        box.append(el('div','fine',s.profile?.audioRefs===false?counts.split('  ·  ').slice(0,2).join('  ·  '):counts),el('div','fine','Use 24 fps video. Clips must be 2–15 s each, up to 15 s per media type.'+(s.profile?.audioRefs===false?' Audio references unavailable.':' Enable audio only for clips with sound.')));
      }else box.append(el('div','fine','The first picture is the source. Others guide the edit.'));
      if($('tags').childElementCount)box.append(el('div','fine','Click a tag below the prompt to refer to a file.'));
    }
    if(s.mode==='frames'){
      const r=el('div','frameRow');box.append(el('span','label','Keyframes'));
      for(const slot of (s.profile?.last===false?['first']:['first','last'])){
        const label=slot==='first'?'First frame':'Last frame';
        r.append(s[slot]?card(s,slot,s[slot],label):drop(slot,label,'Drop a picture'));
      }
      if(s.profile?.last===false)r.style.gridTemplateColumns='1fr';
      box.append(r,el('div','fine',s.profile?.last===false?'This model uses a first frame only.':'Use either frame or both. Images are center-cropped to your chosen ratio.'));
    }
    if(guideMode(s)){
      const d=el('details');d.id='guideDetails';d.open=!!s.guidesOpen;
      d.ontoggle=()=>{if(d.isConnected)s.guidesOpen=d.open};
      const title=el('summary');title.append(icon('frame'),document.createTextNode('Timeline guides'+(s.guides.length?' · '+s.guides.length:'')),icon('down'));d.append(title);
      d.append(el('div','fine','Pin pictures to specific frames from 0 to '+(frameCount(s)-1)+'. Guides are separate from named references.'));
      for(const f of s.guides){
        const r=el('div','guide'),controls=el('div'),lab=el('label','', 'Frame '),input=el('input');
        input.type='number'; input.min=0;input.max=frameCount(s)-1;input.step=1;input.value=f.index;
        const time=el('span','sub'),range=el('input'),row=el('div','row'),presets=el('nav');
        range.type='range';range.min=0;range.max=input.max;range.step=1;range.setAttribute('aria-label','Position on timeline');
        function change(i){
          f.index=i;range.value=i;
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
      d.append(drop('guides','Add timeline pictures',null,true));box.append(d);
    }
  }
  document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()});
  document.addEventListener('drop',e=>{
    if(!e.dataTransfer.files.length)return;e.preventDefault();
    const s=getState();
    if(!s||$('modelsDialog').open)return;
    if(['edit','omni'].includes(s.mode))return addFiles(s,'refs',[...e.dataTransfer.files]);
    if(s.mode==='frames')return addFiles(s,s.first&&s.profile?.last!==false?'last':'first',[...e.dataTransfer.files]);
    toast(s.kind==='image'?'Choose Edit to add a source picture.':'Choose Frames or Omni to add references.');
  });
  return {show,addFiles};
}
