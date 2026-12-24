import {installTagHover} from './chat-hover.mjs?v=27aa5387e20c';
import {$,el,icon} from './ui.mjs?v=dbe7632316be';
import {displayTags,mapMentions,normalizeMentions} from './graph.mjs?v=cd21934b8756';

// Use the graph parser's boundaries and the original UTF-16 offsets, including
// short aliases whose canonical spelling has a different length.
export function mentionRanges(state,text=state?.prompt||''){
  const known=new Set(),ranges=[];
  if(state?.mode==='frames'||state?.refs?.length&&['edit','omni'].includes(state.mode)){
    for(const [file,aliases] of displayTags(state)){
      if(!file.missing)for(const tag of aliases)known.add(tag);
    }
  }
  mapMentions(text,(tag,start,raw)=>{
    ranges.push({start,end:start+raw.length,matched:known.has(tag)});
    return raw;
  });
  for(const match of text.matchAll(/\[Missing (?:Image|Video|Audio)-\d+\]/gi)){
    ranges.push({start:match.index,end:match.index+match[0].length,matched:false});
  }
  return ranges.sort((a,b)=>a.start-b.start);
}

function mirrorText(t,mirror){
  const style=getComputedStyle(t);
  for(const name of ['fontFamily','fontSize','fontWeight','letterSpacing','padding','tabSize','wordSpacing','direction']){
    mirror.style[name]=style[name];
  }
  // Keep the fractional width. Rounding before wrapping can shift entire lines.
  mirror.style.width=(parseFloat(style.width)-(t.offsetWidth-t.clientWidth))+'px';
  return style;
}

// Keep editing, selection, IME, clipboard and scrolling in the real textarea.
function createHighlights(t){
  const layer=el('div');
  layer.id='mentionHighlights';layer.hidden=true;layer.setAttribute('aria-hidden','true');
  t.before(layer);
  function scroll(){
    if(layer.hidden)return;
    layer.scrollTop=t.scrollTop;layer.scrollLeft=t.scrollLeft;
  }
  function fit(){
    if(layer.hidden)return;
    mirrorText(t,layer);
    layer.style.height=t.clientHeight+'px';
    scroll();
  }
  t.addEventListener('scroll',scroll);
  new ResizeObserver(fit).observe(t);
  return {layer,fit};
}
let highlights;
export function syncMentionHighlights(state){
  const t=$('prompt'),text=t.value;
  const ranges=mentionRanges(state,text);
  if(ranges.some(range=>!range.matched))t.setAttribute('aria-invalid','true');
  else t.removeAttribute('aria-invalid');
  if(!ranges.length){
    if(highlights){
      highlights.layer.hidden=true;
      highlights.layer.replaceChildren();
    }
    return;
  }
  const {layer,fit}=highlights??=createHighlights(t);
  const content=document.createDocumentFragment();
  let cursor=0;
  for(const {start,end,matched} of ranges){
    content.append(text.slice(cursor,start),el('mark',matched?'matched-mention':'missing-mention',text.slice(start,end)));
    cursor=end;
  }
  content.append(text.slice(cursor));
  layer.classList.toggle('trailing-break',text.endsWith('\n'));
  layer.replaceChildren(content);layer.hidden=false;
  fit();
}

const key=text=>text.toLowerCase().replace(/[-_]/g,'');
function partial(t){
  if(t.selectionStart!==t.selectionEnd)return null;
  const head=t.value.slice(0,t.selectionStart);
  const token=head.match(/(?:^|[^\p{L}\p{M}\p{N}_.@+%/\\-])(@[\w-]*)$/u)?.[1];
  if(!token)return null;
  return {start:head.length-token.length,end:head.length,token};
}

// Approximate caret position in the textarea, accounting for line wrap and scroll.
function caret(t,end){
  const rect=t.getBoundingClientRect();
  const mirror=el('div'),marker=el('span','','\u200b');
  mirror.className='mentionCaret';
  mirror.style.cssText='position:fixed;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;left:0;top:0;';
  const style=mirrorText(t,mirror);
  mirror.append(document.createTextNode(t.value.slice(0,end)),marker);
  document.body.append(mirror);
  const y=rect.top+marker.offsetTop-t.scrollTop,x=rect.left+marker.offsetLeft;
  mirror.remove();
  return {x,y:Math.max(rect.top,Math.min(y,rect.bottom-18)),h:parseFloat(style.lineHeight)||21};
}
export function referenceMenu(getState,hidden,{textarea=$('prompt'),scrollParent=$('controls'),id='mentions'}={}){
  const t=textarea,popup=el('div'),list=el('div','mentionItems');
  popup.id=id;popup.hidden=true;
  list.id=id==='mentions'?'mentionOptions':id+'Options';list.setAttribute('role','listbox');list.setAttribute('aria-label','Attached references');
  const header=el('div','mentionHeader');
  header.append(el('strong','','References'),el('span','','↑ ↓   Navigate   ·   Enter   Select'));
  popup.append(header,list);document.body.append(popup);
  t.setAttribute('aria-autocomplete','list');t.setAttribute('aria-controls',list.id);
  t.setAttribute('aria-haspopup','listbox');
  let choices=[],index=0;
  const files=new WeakMap();
  const hover=installTagHover(popup,(_,node)=>files.get(node),hidden);
  function close(){
    hover.close();
    popup.hidden=true;list.replaceChildren();choices=[];index=0;
    t.removeAttribute('aria-activedescendant');
  }
  function position(){
    if(popup.hidden)return;
    const {x,y,h}=caret(t,t.selectionStart);
    const below=innerHeight-y-h-14,above=y-14;
    const up=below<Math.min(272,popup.scrollHeight)&&above>below;
    list.style.maxHeight=Math.max(48,Math.min(226,(up?above:below)-40))+'px';
    const right=Math.min(innerWidth-10,t.getBoundingClientRect().right);
    popup.style.left=Math.max(10,Math.min(x-8,right-popup.offsetWidth))+'px';
    popup.style.top=Math.max(6,up?y-popup.offsetHeight-7:y+h+7)+'px';
  }
  function highlight(i,scroll=true){
    index=(i+choices.length)%choices.length;
    const active=list.children[index];
    for(const item of list.children)item.setAttribute('aria-selected',String(item===active));
    t.setAttribute('aria-activedescendant',active.id);
    if(scroll)active.scrollIntoView({block:'nearest'});
  }
  function insert(tag){
    const pending=partial(t);
    let start=t.selectionStart,end=t.selectionEnd;
    if(pending&&key(tag).startsWith(key(pending.token)))start=pending.start;
    const before=start&&/[\p{L}\p{N}_]/u.test(t.value[start-1])?' ':'';
    const after=/^[\s.,!?:;)\]}]/.test(t.value.slice(end))?'':' ';
    close();t.focus({preventScroll:true});
    t.setRangeText(before+tag+after,start,end,'end');
    t.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function update(){
    const s=getState(),pending=partial(t);
    close();
    if(!pending||!s||!['edit','omni','frames'].includes(s.mode))return;
    const query=key(pending.token);
    for(const [file,aliases] of s.chatTags||displayTags(s)){
      if(file.missing)continue;
      for(const tag of aliases){
        if(key(tag).startsWith(query))choices.push({file,tag});
      }
    }
    if(!choices.length&&query!=='@')return;
    for(const [i,{file,tag}] of choices.entries()){
      const item=el('button','mentionOption'),thumb=el('span','mentionThumb');
      item.type='button';item.tabIndex=-1;item.id=(id==='mentions'?'mention':id)+'-'+i;item.setAttribute('role','option');
      item.dataset.previewTag=tag;files.set(item,file);
      const type=tag.startsWith('@Audio')?'audio':file.type;
      if(hidden()||type==='audio'||!file.url)thumb.append(icon(type));
      else{
        const m=el(type==='image'?'img':'video');
        if(type==='image')m.alt='';
        else{m.muted=true;m.playsInline=true;m.preload='metadata'}
        m.src=file.url;thumb.append(m);
      }
      const label=el('span','mentionLabel');
      const nickname=(file.nickname||file.description)?.trim();
      label.append(el('b','',tag),el('bdi','',nickname?nickname+' · '+file.file.name:file.file.name));
      const role=s.mode==='frames'?(file===s.first?'First frame':'Last frame'):
        s.mode==='edit'&&file===s.refs[0]?'Source':type==='audio'&&file.type==='video'?'Clip audio':type;
      item.append(thumb,label,el('small','',role));
      item.onpointermove=()=>highlight(i,false);
      item.onclick=()=>insert(tag);list.append(item);
    }
    if(!choices.length)list.append(el('p','','Attach a reference to mention it here.'));
    popup.hidden=false;list.scrollTop=0;position();
    if(choices.length)highlight(0,false);
  }
  t.addEventListener('input',e=>{if(!e.isComposing)update()});
  t.addEventListener('paste',e=>{
    if(e.clipboardData?.files?.length)return;
    const text=e.clipboardData?.getData('text/plain');
    if(!text)return;
    // Include adjacent characters in boundary checks for a mid-word paste.
    const left=t.value.slice(Math.max(t.selectionStart-1,0),t.selectionStart);
    const right=t.value.slice(t.selectionEnd,t.selectionEnd+2);
    const result=normalizeMentions(left+text+right);
    const canonical=result.slice(left.length,result.length-right.length);
    if(text===canonical)return;
    e.preventDefault();
    t.setRangeText(canonical,t.selectionStart,t.selectionEnd,'end');
    t.dispatchEvent(new Event('input',{bubbles:true}));close();
  });
  t.addEventListener('keydown',e=>{
    if(popup.hidden||e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return}
    if(!choices.length||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();highlight(index+(e.key==='ArrowDown'?1:-1));
    }else if(e.key==='Enter'||e.key==='Tab'){
      e.preventDefault();insert(choices[index].tag);
    }else if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key))close();
  });
  popup.onmousedown=e=>e.preventDefault();
  t.addEventListener('blur',close);
  t.addEventListener('pointerdown',close);
  t.addEventListener('scroll',position);
  scrollParent?.addEventListener('scroll',position);
  window.addEventListener('resize',position);
  window.addEventListener('scroll',position);
  function destroy(){
    hover.destroy();close();popup.remove();
    scrollParent?.removeEventListener('scroll',position);
    window.removeEventListener('resize',position);
    window.removeEventListener('scroll',position);
  }
  return {close,insert,destroy};
}
