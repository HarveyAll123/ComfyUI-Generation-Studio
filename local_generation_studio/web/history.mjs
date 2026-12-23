import {$,el,btn,icon,ideas,toast} from './ui.mjs';
import {names} from './graph.mjs';
import {view,recentFiles,storage} from './queue.mjs';

const key=f=>f.subfolder+'/'+f.filename;
const stamp=r=>r.modified||r.finished||r.started||0;
const when=val=>val?new Date(val).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
const reduced=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
const canShow=f=>f?.subfolder==='H3_Studio'&&typeof f.filename==='string'&&!/[\\/]/.test(f.filename)&&/\.(png|jpe?g|webp|avif|gif|bmp|tiff?|webm|mp4|m4v|mov|mkv|avi)$/i.test(f.filename);
export function label(r){
  const id=r.model||r.file.filename.replace(/-(text|frames|edit|omni)[_.-].*$/i,'');
  return r.modelName||names[r.kind]?.[id]||r.file.filename.replace(/\.[^.]+$/,'');
}
async function get(path){
  const r=await fetch('/api/'+path,{cache:'no-store',signal:AbortSignal.timeout(5500)});
  if(!r.ok)throw Error(r.status);
  return r.json();
}
async function outputs(){
  try{
    const {items,total}=await get('generation-studio/creations');
    return {items:items.filter(canShow),total,folder:true};
  }catch{
    const {jobs}=await get('jobs?status=completed&limit=250');
    const items=[];
    for(const j of jobs){
      const f=j.preview_output;
      if(f?.type!=='output'||!canShow(f))continue;
      items.push({filename:f.filename,subfolder:f.subfolder,modified:j.execution_end_time||j.create_time,
        kind:/\.(mp4|webm|mkv|m4v|mov|avi)$/i.test(f.filename)?'video':'image'});
    }
    return {items,total:items.length,folder:false};
  }
}
export function historyPanel(chooseIdea,chooseResult){
  let hidden=!!storage.get('hideShelf',false),mode=storage.get('shelfTab','ideas')==='recent'?'recent':'ideas';
  let selected=null,currentIdea=0,filter='all',source=null,loading=false,loadedAt=0,lastSelection=0;
  const dialog=$('galleryView'),rail=$('rail'),grid=$('galleryGrid'),toggle=$('toggleShelf');
  const lazy=new IntersectionObserver(entries=>{
    for(const {isIntersecting,target:x} of entries)if(isIntersecting&&x.dataset.url){
      x.src=x.dataset.url;delete x.dataset.url;lazy.unobserve(x);
    }
  },{rootMargin:'88px'});
  function clear(parent){
    for(const m of parent.querySelectorAll('img,video'))lazy.unobserve(m);
    parent.replaceChildren();
  }
  function records(){
    const local=recentFiles().filter(r=>canShow(r.file)),known=new Map(local.map(r=>[key(r.file),r]));
    const all=new Map();
    for(const f of source?.items||[]){
      const id=key(f),metadata=known.get(id);
      all.set(id,{...metadata,id:metadata?.id||id,file:{filename:f.filename,subfolder:f.subfolder},kind:f.kind,modified:f.modified});
    }
    for(const r of local)if(!all.has(key(r.file))&&(!source?.folder||stamp(r)>loadedAt))all.set(key(r.file),r);
    return [...all.values()].sort((a,b)=>stamp(b)-stamp(a)).slice(0,250);
  }
  function count(items){
    $('historyCount').textContent=String(items.length);$('historyCount').hidden=!items.length;
  }
  function pressed(b,v){
    b.setAttribute('aria-pressed',String(v));b.classList.toggle('active',v);
  }
  function collapse(value,animate=true){
    hidden=value;
    $('stage').classList.toggle('folded',hidden);
    $('shelf').inert=hidden;
    $('shelf').setAttribute('aria-hidden',String(hidden));
    toggle.setAttribute('aria-expanded',String(!hidden));
    toggle.title=hidden?'Show thumbnails':'Hide thumbnails';
    toggle.firstElementChild.textContent=hidden?'Show':'Hide';
    toggle.setAttribute('aria-label',toggle.title);
    if(animate){
      storage.set('hideShelf',hidden);
      if(!hidden)render();
      if(!hidden&&mode==='recent')sync();
    }
  }
  function preview(r,i,large){
    const video=r.kind==='video',name=label(r),time=when(stamp(r));
    const b=btn('',()=>{
      if(dialog.open)dialog.close();
      chooseResult(r);
      if(matchMedia('(max-width:760px)').matches)$('viewer').scrollIntoView({behavior:reduced()?'instant':'smooth',block:'center'});
    },'creation');
    b.title=[name,time,r.file.filename].filter(Boolean).join(' · ');
    b.setAttribute('aria-label','Open '+r.kind+' · '+b.title);
    b.classList.toggle('active',key(r.file)===selected);
    const m=el(video?'video':'img');
    if(video){m.muted=true;m.preload='metadata';m.playsInline=true;m.setAttribute('muted','')}
    else{m.alt='';m.decoding='async'}
    m.onerror=()=>{m.hidden=true;b.classList.add('noMedia');b.title='Preview unavailable · '+r.file.filename};
    const corner=icon(r.kind);corner.className='mediaIcon';
    m.dataset.url=view(r.file)+(video?'#t=0.08':'');
    b.style.setProperty('--n',Math.min(i,7));
    const caption=el('span','',name);
    if(large&&time)caption.append(el('small','',time));
    b.append(m,corner,caption);lazy.observe(m);
    return b;
  }
  function render(){
    const items=records();count(items);
    const past=mode==='recent';
    pressed($('recent'),past);pressed($('ideas'),!past);
    if(hidden)return;
    const left=rail.scrollLeft;
    clear(rail);
    if(past){
      for(const [i,r] of items.entries())rail.append(preview(r,i,false));
      if(!items.length)rail.append(el('p','',loading?'Reading Studio history…':'Your images and videos will appear here.'));
    }else{
      for(const [i,item] of ideas.entries()){
        const b=btn('',()=>chooseIdea(i));b.classList.toggle('active',!selected&&currentIdea===i);
        const x=el('img');x.alt='';x.src='./art/'+item[0]+'.svg';
        b.style.setProperty('--n',i);b.append(x,el('span','',item[1]));rail.append(b);
      }
    }
    rail.scrollLeft=left;
    const active=rail.querySelector('.active');
    if(active){
      const a=active.getBoundingClientRect(),box=rail.getBoundingClientRect();
      if(a.left<box.left||a.right>box.right)rail.scrollLeft+=a.left-box.left-(box.width-a.width)/2;
    }
  }
  function gallery(){
    const items=records(),query=$('filterHistory').value.trim().toLowerCase();
    const filtered=items.filter(r=>(filter==='all'||r.kind===filter)&&[label(r),r.file.filename].some(s=>s.toLowerCase().includes(query)));
    $('historyHint').textContent=loading?'Checking for new files…':filtered.length+' of '+items.length+'  ·  '+
      (source?.folder?(source.total>250?'Latest 250 in H3_Studio':'H3_Studio output folder'):'Recent Studio results');
    for(const b of dialog.querySelectorAll('[data-filter]'))pressed(b,b.dataset.filter===filter);
    clear(grid);
    for(const [i,r] of filtered.entries())grid.append(preview(r,i,true));
    if(!filtered.length){
      const empty=el('div','empty');
      empty.append(icon('history'),el('strong','',loading?'Opening library…':items.length?'No matches':'No creations yet'),
        el('p','sub',items.length?'Try another filter or search term.':'Images and videos you generate in Studio will appear here.'));
      grid.append(empty);
    }
  }
  async function sync(force=false){
    if(loading||!force&&Date.now()-loadedAt<8000)return;
    const requested=Date.now();
    loading=true;$('syncHistory').disabled=true;
    if(dialog.open)gallery();
    try{source=await outputs();loadedAt=requested}
    catch{if(force)toast('Showing saved history. ComfyUI could not refresh the output list.')}
    finally{
      loading=false;$('syncHistory').disabled=false;
      if(mode==='recent'&&!hidden)render();else count(records());
      if(dialog.open)gallery();
    }
  }
  function update(tab,value){
    const first=lastSelection++===0;
    if(tab==='ideas'){selected=null;currentIdea=value}else selected=key(value.file);
    if(!first){mode=tab;storage.set('shelfTab',mode)}
    render();
    if(dialog.open)gallery();
    if(mode==='recent'&&!hidden)sync();
  }
  $('ideas').onclick=()=>{if(hidden)collapse(false);chooseIdea(currentIdea)};
  $('recent').onclick=()=>{
    mode='recent';storage.set('shelfTab',mode);
    if(hidden)collapse(false);else render();
    sync();
  };
  toggle.onclick=()=>collapse(!hidden);
  $('gallery').onclick=()=>{
    dialog.showModal();gallery();sync(true);
  };
  function closeGallery(){
    if(reduced()){dialog.close();return}
    if(dialog.classList.contains('leaving'))return;
    dialog.classList.add('leaving');
    setTimeout(()=>{if(dialog.open)dialog.close();dialog.classList.remove('leaving')},185);
  }
  $('closeGallery').onclick=closeGallery;
  dialog.oncancel=e=>{e.preventDefault();closeGallery()};
  dialog.onclose=()=>{dialog.classList.remove('leaving');clear(grid)};
  $('syncHistory').onclick=()=>sync(true);
  $('filterHistory').oninput=()=>{grid.scrollTop=0;gallery()};
  for(const b of dialog.querySelectorAll('[data-filter]'))b.onclick=()=>{filter=b.dataset.filter;grid.scrollTop=0;gallery()};
  window.addEventListener('focus',()=>{if(dialog.open||mode==='recent'&&!hidden)sync()});
  collapse(hidden,false);
  requestAnimationFrame(()=>requestAnimationFrame(()=>$('stage').classList.add('motion')));
  return {update};
}
