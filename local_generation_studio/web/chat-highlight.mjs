import {mapMentions,normalizeMentions} from './graph.mjs?v=4f94a6e5f303';

// Chat numbers files independently of the active editor. Keep original offsets
// and spelling so even pasted aliases line up with the real editing caret.
export function chatRanges(text,refs=[]){
  const known=new Set(refs.filter(ref=>ref.tag&&!ref.missing).map(ref=>normalizeMentions(ref.tag)));
  const ranges=[];
  mapMentions(text,(tag,start,raw)=>{
    ranges.push({start,end:start+raw.length,tag,matched:known.has(tag)});
    return raw;
  });
  for(const match of text.matchAll(/\[Missing (Image|Video|Audio)-(\d+)\]/gi)){
    ranges.push({start:match.index,end:match.index+match[0].length,tag:'@'+match[1]+'-'+match[2],matched:false});
  }
  return ranges.sort((a,b)=>a.start-b.start);
}

function wrapInput(textarea){
  const box=document.createElement('div'),layer=document.createElement('div');
  box.className='as-chat-input';
  layer.className='as-chat-highlights';
  layer.setAttribute('aria-hidden','true');
  const focused=document.activeElement===textarea;
  textarea.before(box);
  box.append(layer,textarea);
  if(focused)textarea.focus({preventScroll:true});
  // This listener is owned by the textarea. Repainting Chat discards both
  // elements together without any window listeners or retained observers.
  textarea.addEventListener('scroll',()=>syncScroll(textarea,layer));
  return layer;
}

function syncScroll(textarea,layer){
  layer.scrollTop=textarea.scrollTop;
  layer.scrollLeft=textarea.scrollLeft;
}

export function highlightChat(textarea,refs){
  const layer=textarea.parentElement.classList.contains('as-chat-input')
    ?textarea.previousElementSibling:wrapInput(textarea);
  const text=textarea.value,ranges=chatRanges(text,refs);
  if(ranges.some(range=>!range.matched))textarea.setAttribute('aria-invalid','true');
  else textarea.removeAttribute('aria-invalid');
  layer.hidden=!ranges.length;
  if(layer.hidden){layer.replaceChildren();return}
  const content=document.createDocumentFragment();
  let cursor=0;
  for(const {start,end,matched} of ranges){
    const mark=document.createElement('mark');
    mark.className=matched?'matched-mention':'missing-mention';
    mark.textContent=text.slice(start,end);
    content.append(text.slice(cursor,start),mark);
    cursor=end;
  }
  content.append(text.slice(cursor));
  layer.classList.toggle('trailing-break',text.endsWith('\n'));
  layer.replaceChildren(content);
  syncScroll(textarea,layer);
}
