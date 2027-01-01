import {bindMedia} from './media-clipboard.mjs?v=9db712bfc336';
import {libraryFolder} from './library-folder.mjs?v=a5d3fbe679a8';
import {$,el,btn,icon,ideas,toast} from './ui.mjs?v=f87a5839c03a';
import {names} from './graph.mjs?v=b70cf29b3396';
import {view,recentFiles,storage} from './queue.mjs?v=add1e16aca6a';
import {libraryPage,stamp} from './order.mjs?v=157c7eb5716f';

const key=f=>f.subfolder+'/'+f.filename;
const when=val=>val?new Date(val).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
const reduced=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
const audioFile=/\.(flac|wav|mp3|aac|ogg|opus|m4a)$/i;
const canShow=f=>f?.subfolder==='H3_Studio'&&typeof f.filename==='string'&&!/[\\/]/.test(f.filename)&&(audioFile.test(f.filename)||/\.(png|jpe?g|webp|avif|gif|bmp|tiff?|webm|mp4|m4v|mov|mkv|avi)$/i.test(f.filename));
export function label(r){
  const id=r.model||r.file.filename.replace(/-(text|frames|edit|omni)[_.-].*$/i,'');
  return r.modelName||names[r.kind]?.[id==='ltx25'?'ltx-2.5':id]||r.file.filename.replace(/\.[^.]+$/,'');
}
async function get(path){
  const r=await fetch('/api/'+path,{cache:'no-store',signal:AbortSignal.timeout(5500)});
  if(!r.ok)throw Error(r.status);
  return r.json();
}
async function outputs(){
  try{
    const {items,total}=await get('generation-studio/creations?all=1');
    return {items:items.filter(canShow),total,folder:true};
  }catch{
    const {jobs}=await get('jobs?status=completed&limit=250');
    const items=[];
    for(const j of jobs){
      const f=j.preview_output;
      if(f?.type!=='output'||!canShow(f))continue;
      items.push({filename:f.filename,subfolder:f.subfolder,jobId:j.id,modified:j.execution_end_time||j.create_time,
        kind:audioFile.test(f.filename)?'audio':/\.(mp4|webm|mkv|m4v|mov|avi)$/i.test(f.filename)?'video':'image'});
    }
    return {items,total:items.length,folder:false};
  }
}
export function historyPanel(chooseIdea,chooseResult,privateMode=false){
  let hidden=privateMode||!!storage.get('hideShelf',false);
  let mode=privateMode||hidden||storage.get('shelfTab','ideas')==='recent'?'recent':'ideas';
  const coveredFiles=new Set();
  const closeFolder=libraryFolder(()=>privateMode||hidden||coveredFiles.size>0||$('stage').classList.contains('covered'));
  let selected=null,currentIdea=0,filter='all',source=null,loading=false,loadedAt=0;
  const dialog=$('galleryView'),rail=$('rail'),grid=$('galleryGrid'),toggle=$('toggleShelf');
  const search=$('filterHistory'),sort=$('sortHistory'),reset=$('resetHistory');
  const kinds=dialog.querySelectorAll('[data-filter]');
  let page=0;
  const lazy=new IntersectionObserver(entries=>{
    for(const {isIntersecting,target:x} of entries)if(!hidden&&x.isConnected&&isIntersecting&&x.dataset.url){
      x.src=x.dataset.url;delete x.dataset.url;lazy.unobserve(x);
    }
  },{rootMargin:'88px'});
  function clear(parent){
    for(const m of parent.querySelectorAll('img,video')){
      lazy.unobserve(m);delete m.dataset.url;
      if(m.tagName==='VIDEO'){m.pause();m.removeAttribute('src');m.load()}
    }
    parent.replaceChildren();
  }
  function records(){
    const local=recentFiles().filter(r=>canShow(r.file)),known=new Map([...local].reverse().map(r=>[key(r.file),r]));
    const all=new Map();
    for(const f of source?.items||[]){
      const id=key(f),metadata=known.get(id);
      const replaced=(f.jobId&&metadata?.id!==f.jobId)||f.modified>metadata?.finished+5000;
      const match=replaced?null:metadata;
      all.set(id,{...match,id:match?.id||f.jobId||id,file:{filename:f.filename,subfolder:f.subfolder},kind:f.kind,modified:f.modified});
    }
    for(const r of local)if(!all.has(key(r.file))&&(!source?.folder||stamp(r)>loadedAt))all.set(key(r.file),r);
    return [...all.values()];
  }
  function count(items){
    if(hidden)return;
    $('historyCount').textContent=String(items.length);$('historyCount').hidden=!items.length;
  }
  function pressed(b,v){
    b.setAttribute('aria-pressed',String(v));b.classList.toggle('active',v);
  }
  function collapse(value,animate=true){
    // Only explicit Show grants permission to mount thumbnails again.
    if(!value)coveredFiles.clear();
    hidden=value;
    closeFolder();
    if(hidden){
      if(dialog.open)dialog.close();
      clear(grid);clear(rail);
    }
    $('stage').classList.toggle('folded',hidden);
    $('shelf').inert=hidden;
    $('shelf').setAttribute('aria-hidden',String(hidden));
    toggle.setAttribute('aria-expanded',String(!hidden));
    if(animate)storage.set('hideShelf',privateMode||hidden);
    render();
    if(!hidden&&mode==='recent')sync();
  }
  function preview(r,i,large){
    const video=r.kind==='video',name=label(r),time=when(stamp(r));
    const b=btn('',()=>{
      if(hidden)return;
      if(dialog.open)dialog.close();
      chooseResult(r,coveredFiles.has(key(r.file)));
      if(matchMedia('(max-width:760px)').matches)$('viewer').scrollIntoView({behavior:reduced()?'instant':'smooth',block:'center'});
    },'creation');
    if(coveredFiles.has(key(r.file))){
      b.classList.add('masked');
      b.title='Result hidden · Select, then click Show result';
      b.setAttribute('aria-label',b.title);
      b.append(icon('conceal'),el('span','','Hidden'));
      return b;
    }
    b.title=[name,time,r.file.filename].filter(Boolean).join(' · ');
    bindMedia(b,{url:view(r.file),name:r.file.filename});
    b.setAttribute('aria-label','Open '+r.kind+' · '+b.title);
    b.classList.toggle('active',key(r.file)===selected);
    b.style.setProperty('--n',Math.min(i,7));
    const caption=el('span','',name);
    if(large&&time)caption.append(el('small','',time));
    if(r.kind==='audio'){
      // No hidden audio elements or metadata downloads while browsing the grid.
      b.classList.add('soundCard');
      b.append(icon('audio'),el('small','soundFormat',r.file.filename.split('.').at(-1).toUpperCase()),caption);
      return b;
    }
    const m=el(video?'video':'img');
    if(video){m.muted=true;m.preload='metadata';m.playsInline=true;m.setAttribute('muted','')}
    else{m.alt='';m.decoding='async'}
    m.onerror=()=>{m.hidden=true;b.classList.add('noMedia');b.title='Preview unavailable · '+r.file.filename};
    const corner=icon(r.kind);corner.className='mediaIcon';
    m.dataset.url=view(r.file)+(video?'#t=0.08':'');
    b.append(m,corner,caption);lazy.observe(m);
    return b;
  }
  function render(resetScroll=false){
    const past=mode==='recent';
    pressed($('recent'),past);pressed($('ideas'),!past);
    $('recent').title=(hidden?'Select Library':past?'Open the full library':'Show your creations')+' · Right-click for folder options';
    $('openLibraryFolder').hidden=!past;
    $('gallery').hidden=!past||hidden;
    toggle.title=(hidden?'Show ':'Hide ')+(past?'library':'ideas');
    toggle.firstElementChild.textContent=toggle.title;
    toggle.setAttribute('aria-label',toggle.title);
    if(hidden){$('historyCount').hidden=true;return}
    const items=records();
    const result=libraryPage(items,{kind:filter,query:search.value,sort:sort.value,page},label);
    page=result.index;
    if(dialog.open)gallery(result,items.length,resetScroll);
    const amount=$('historyCount');
    amount.textContent=past&&result.total!==items.length?result.total+' / '+items.length:String(items.length);
    amount.hidden=!items.length;
    const left=resetScroll?0:rail.scrollLeft;
    clear(rail);
    if(past){
      if(page>0)rail.append(pageButton(-1));
      for(const [i,r] of result.items.entries())rail.append(preview(r,i,false));
      if(page+1<result.pages)rail.append(pageButton(1));
      if(!result.total){
        if(items.length)rail.append(btn('No matches · Reset filters',resetFilters,'resetStrip'));
        else rail.append(el('p','',loading?'Opening library…':'Your images, videos and audio will appear here.'));
      }
    }else{
      for(const [i,item] of ideas.entries()){
        const b=btn('',()=>chooseIdea(i));b.classList.toggle('active',!selected&&currentIdea===i);
        const x=el('img');x.alt='';x.src='./art/'+item[0]+'.svg';
        b.style.setProperty('--n',i);b.append(x,el('span','',item[1]));rail.append(b);
      }
    }
    rail.scrollLeft=left;
    const active=rail.querySelector('.active');
    if(active&&!resetScroll){
      const a=active.getBoundingClientRect(),box=rail.getBoundingClientRect();
      if(a.left<box.left||a.right>box.right)rail.scrollLeft+=a.left-box.left-(box.width-a.width)/2;
    }
  }
  function pageButton(direction){
    const b=btn(direction<0?'Previous':'Next',()=>move(direction),'stripPage','down');
    b.title=direction<0?'Previous page':'Next page';
    return b;
  }
  function move(direction){
    if(hidden)return;
    page+=direction;
    render(true);
  }
  function change(){
    if(hidden)return;
    page=0;
    render(true);
  }
  function resetFilters(){
    if(hidden)return;
    filter='all';search.value='';sort.value='newest';
    change();
  }
  function gallery(result,count,resetScroll){
    if(hidden)return;
    $('historyHint').textContent=loading?'Checking for new files…':result.total+' of '+count+'  ·  '+
      (source?.folder?'H3_Studio output folder':'Recent Studio results');
    for(const b of kinds)pressed(b,b.dataset.filter===filter);
    reset.disabled=filter==='all'&&!search.value&&sort.value==='newest';
    $('libraryPages').hidden=result.pages<2;
    $('libraryPage').textContent=result.pages?'Page '+(page+1)+' of '+result.pages:'';
    $('prevHistory').disabled=page===0;
    $('nextHistory').disabled=page+1>=result.pages;
    const top=resetScroll?0:grid.scrollTop;
    clear(grid);
    for(const [i,r] of result.items.entries())grid.append(preview(r,i,true));
    if(!result.total){
      const empty=el('div','empty');
      empty.append(icon('history'),el('strong','',loading?'Opening library…':count?'No matches':'No creations yet'),
        el('p','sub',count?'Try another filter or search term.':'Images, videos and audio you generate in Studio will appear here.'));
      grid.append(empty);
    }
    grid.scrollTop=top;
  }
  async function sync(force=false){
    if(hidden||loading||!force&&Date.now()-loadedAt<8000)return;
    const requested=Date.now();
    loading=true;$('syncHistory').disabled=true;
    if(dialog.open)$('historyHint').textContent='Checking for new files…';
    try{source=await outputs();loadedAt=requested}
    catch{if(force&&!hidden)toast('Showing saved items. ComfyUI could not refresh the library.')}
    finally{
      loading=false;$('syncHistory').disabled=false;
      if(!hidden){
        if(dialog.open||mode==='recent')render();else count(records());
      }
    }
  }
  function update(tab,value,mask=false){
    if(tab==='ideas'){selected=null;currentIdea=value}
    else{
      selected=key(value.file);
      if(mask&&!hidden)coveredFiles.add(selected);
    }
    // A generation or notification never changes the user's library tab.
    if(hidden)return;
    render();
    if(mode==='recent')sync();
  }
  function reveal(record){
    if(record&&coveredFiles.delete(key(record.file))&&!hidden)render();
  }
  function tab(name){
    mode=name;storage.set('shelfTab',mode);render();
    if(!hidden&&mode==='recent')sync();
  }
  $('ideas').onclick=()=>tab('ideas');
  $('recent').onclick=()=>mode==='recent'&&!hidden?openGallery():tab('recent');
  toggle.onclick=()=>collapse(!hidden);
  function openGallery(){
    if(hidden||dialog.open)return;
    dialog.showModal();render();sync(true);
  }
  $('gallery').onclick=openGallery;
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
  search.oninput=change;
  sort.onchange=change;
  reset.onclick=resetFilters;
  $('prevHistory').onclick=()=>move(-1);
  $('nextHistory').onclick=()=>move(1);
  for(const b of kinds)b.onclick=()=>{
    if(hidden)return;
    filter=filter===b.dataset.filter?'all':b.dataset.filter;
    change();
  };
  window.addEventListener('focus',()=>{if(dialog.open||mode==='recent'&&!hidden)sync()});
  function protect(value){
    privateMode=value;mode='recent';
    search.value='';sort.value='newest';filter='all';page=0;
    $('historyHint').textContent='';$('libraryPage').textContent='';
    collapse(true);
  }
  collapse(hidden,false);
  requestAnimationFrame(()=>requestAnimationFrame(()=>$('stage').classList.add('motion')));
  return {update,protect,reveal,isOpen:()=>!hidden};
}
