import {displayTags,normalizeMentions} from './graph.mjs?v=562bcdb91d61';

const tags='.as-rich mark.matched-mention,.as-ok,#tags button,#referenceNames .nameRow>span,[data-preview-tag]';
const normalized=node=>node.dataset.previewTag||normalizeMentions(node.textContent.trim());
const valid=tag=>/^@(Image|Video|Audio)-\d+$/.test(tag);
const contains=(rect,x,y)=>x>=rect.left&&x<rect.right&&y>=rect.top&&y<rect.bottom;
const clamp=(n,max)=>Math.max(8,Math.min(n,max-8));

// Keep the real textarea in charge of selection, editing and the caret.
// Its mirrored marks move with scrollTop and can span multiple lines.
function hit(target,x,y){
  const chip=target.closest(tags);
  if(chip)return chip;
  if(!target.matches('.as-chat-input textarea,#prompt'))return;
  const layer=target.previousElementSibling;
  if(!layer?.matches('.as-chat-highlights:not([hidden]),#mentionHighlights:not([hidden])'))return;
  for(const mark of layer.querySelectorAll('mark.matched-mention')){
    if([...mark.getClientRects()].some(rect=>contains(rect,x,y)))return mark;
  }
}

export function installTagHover(root,resolve,privacy){
  const tip=document.createElement('div');
  tip.id='as-hover-'+crypto.randomUUID();
  tip.className='as-tag-hover';
  tip.setAttribute('role','tooltip');
  const scope=new AbortController();
  const listen=(target,event,handler,opts={})=>target.addEventListener(event,handler,{...opts,signal:scope.signal});
  let anchor,url,previous,title,frame;
  function close(){
    cancelAnimationFrame(frame);
    frame=0;
    if(!anchor)return;
    if(previous==null)anchor.removeAttribute('aria-describedby');
    else anchor.setAttribute('aria-describedby',previous);
    if(title)anchor.title=title;
    anchor=null;
    const player=tip.querySelector('video');
    if(player){player.pause();player.removeAttribute('src');player.load()}
    tip.remove();
    tip.replaceChildren();
    if(url)URL.revokeObjectURL(url);
    url=null;
  }
  function show(node,x,y){
    if(!node||root.hidden||document.hidden||!root.contains(node))return close();
    if(anchor===node)return;
    close();
    const tag=normalized(node);
    if(!valid(tag))return;
    const item=resolve(tag,node);
    if(!item||item.missing)return;
    const rect=[...node.getClientRects()].find(r=>contains(r,x,y))||node.getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    anchor=node;
    previous=node.getAttribute('aria-describedby');
    title=node.getAttribute('title');
    if(title)node.removeAttribute('title');
    node.setAttribute('aria-describedby',previous?previous+' '+tip.id:tip.id);
    const name=document.createElement('span');
    name.className='as-tag-name';
    name.textContent=item.name||item.file?.name||tag;
    tip.append(name);
    // Privacy is checked before creating a URL, even for an existing local file.
    if(!privacy()&&!tag.startsWith('@Audio')&&item.file instanceof Blob&&['image','video'].includes(item.type)){
      const video=item.type==='video';
      const media=document.createElement(video?'video':'img');
      media.setAttribute('aria-hidden','true');
      if(video){
        media.muted=true;media.playsInline=true;media.disablePictureInPicture=true;
        media.ontimeupdate=()=>{if(media.currentTime>=3)media.pause()};
      }else media.alt='';
      url=URL.createObjectURL(item.file);
      media.src=url;
      tip.prepend(media);
      if(video&&!matchMedia('(prefers-reduced-motion: reduce)').matches)media.play().catch(()=>{});
    }
    // A modal dialog is in the browser's top layer, above the page.
    (node.closest('dialog[open]')||document.body).append(tip);
    const {offsetWidth:w,offsetHeight:h}=tip;
    const menu=node.closest('.mentionItems')?.parentElement.getBoundingClientRect();
    const beside=menu&&(menu.left>w+18||innerWidth-menu.right>w+18);
    const left=beside?(menu.left>w+18?menu.left-w-10:menu.right+10):rect.left+(rect.width-w)/2;
    const top=beside?rect.top+(rect.height-h)/2:
      rect.top>h+18||rect.top>innerHeight-rect.bottom?rect.top-h-10:rect.bottom+10;
    tip.style.left=clamp(left,innerWidth-w)+'px';
    tip.style.top=clamp(top,innerHeight-h)+'px';
  }
  function move(e){
    if(e.pointerType==='touch'||e.buttons||!e.target.closest(tags+',.as-chat-input textarea,#prompt'))return close();
    const {target,clientX:x,clientY:y}=e;
    // At most one geometry pass per frame, even over a long pasted prompt.
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>show(hit(target,x,y),x,y));
  }

  function prepare(node){
    if(node.nodeType!==1)return;
    const found=node.matches(tags)?[node]:node.querySelectorAll(tags);
    for(const tag of found)if(tag.tabIndex<0&&!tag.matches('[role=option]')&&valid(normalized(tag)))tag.tabIndex=0;
  }
  prepare(root);
  const observer=new MutationObserver(changes=>{
    if(anchor&&(root.hidden||!root.contains(anchor)||url&&privacy()))close();
    for(const change of changes)for(const node of change.addedNodes)prepare(node);
  });
  observer.observe(root,{childList:true,subtree:true,attributeFilter:['hidden']});
  const media=root.querySelector('#media');
  if(media)observer.observe(media,{attributeFilter:['class']});
  listen(root,'pointermove',move,{passive:true});
  listen(root,'pointerover',move,{passive:true});
  listen(root,'pointerleave',close);
  listen(root,'pointerout',e=>{if(e.target.closest(tags+',.as-chat-input textarea,#prompt'))close()});
  listen(root,'focusin',e=>{if(e.target.matches(tags))show(e.target)});
  listen(root,'focusout',close);
  listen(root,'input',close);
  listen(window,'keydown',e=>{if(e.key==='Escape')close()},{capture:true});
  listen(window,'pointerdown',close,{capture:true});
  listen(window,'scroll',close,{capture:true,passive:true});
  for(const event of ['resize','pagehide','blur','studio-privacy'])listen(window,event,close);
  listen(document,'visibilitychange',close);
  return {close,destroy(){close();observer.disconnect();scope.abort()}};
}

// Reference aliases in the editor are assigned by the active workflow.
// A video can provide both @Video-N and a separate @Audio-N alias.
export function installEditorTagHover(root,getState,privacy){
  return installTagHover(root,tag=>{
    const state=getState();
    if(state?.mode!=='frames'&&(!state?.refs?.length||!['edit','omni'].includes(state.mode)))return;
    for(const [item,labels] of displayTags(state))if(labels.includes(tag))return item;
  },()=>privacy()||root.querySelector('#media')?.classList.contains('attachments-private'));
}
