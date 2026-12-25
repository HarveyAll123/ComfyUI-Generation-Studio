// Format trusted structure only. Everything from a conversation stays text,
// including HTML, file paths and URLs. No browser HTML parser or remote assets.
import {chatRanges} from './chat-highlight.mjs?v=18cb0f201854';

const styles={'**':'strong','*':'em','_':'em','__':'u','~~':'s','==':'mark','\x60':'code','<u>':'u'};
const separator=/^(?:-{2,}|\*{3,}|_{3,}|(?:-\s+){2,}-)$/;
const word=/[\p{L}\p{M}\p{N}_]/u;
function inline(source,depth=0){
  if(depth>=5)return [source];
  const parts=[];
  let start=0;
  // Scan bounded spans. Never treat underscores inside paths or tags as syntax.
  for(const match of source.matchAll(/\x60+|\*{1,3}|_{1,2}|~~|==|<u>/gi)){
    const i=match.index,token=match[0].toLowerCase();
    if(i<start||i+token.length===source.length)continue;
    const code=token[0]==='\x60';
    if(!code&&(word.test(source[i-1]||'')||/\s/.test(source[i+token.length])))continue;
    const close=token==='<u>'?'</u>':token;
    const from=i+token.length;
    let end=source.indexOf(close,from);
    if(end<=from||end-from>2048||!code&&(/\s/.test(source[end-1])||word.test(source[end+close.length]||'')))continue;
    if(token==='*'&&source[end+1]==='*')continue;
    if(i>start)parts.push(source.slice(start,i).replace(/ --+ /g,' — '));
    const body=source.slice(from,end);
    const children=code?[body]:inline(body,depth+1);
    parts.push(token==='***'?{tag:'strong',children:[{tag:'em',children}]}:
      {tag:code?'code':styles[token],children});
    start=end+close.length;
  }
  if(start<source.length)parts.push(source.slice(start).replace(/ --+ /g,' — '));
  return parts;
}
function blocks(value){
  const lines=value.replace(/\r\n?/g,'\n').split('\n');
  const result=[];
  for(let i=0;i<lines.length;i++){
    const raw=lines[i];
    const line=raw.trim();
    if(!line){result.push({tag:'gap'});continue}
    const fence=line.match(/^(\x60{3,}|~{3,})[\w+.-]*$/);
    if(fence){
      const code=[];
      while(++i<lines.length&&lines[i].trim()!==fence[1])code.push(lines[i]);
      result.push({tag:'pre',children:[code.join('\n')]});
      continue;
    }
    if(separator.test(line)){result.push({tag:'hr'});continue}
    const heading=line.match(/^#{1,6}\s+(.+?)(?:\s+#+)?$/);
    const list=line.match(/^(?:[-*+•]|(\d{1,4})[.)])\s+(.+)$/);
    const quote=line.match(/^>\s?(.*)$/);
    const tag=heading?'h3':list?list[1]?'ol':'ul':quote?'blockquote':'p';
    const body=heading?.[1]??list?.[2]??quote?.[1]??line;
    const children=inline(body.replace(/\\\*\\\*/g,'**'));
    const lead=tag==='p'&&children.length===1&&children[0]?.tag==='strong';
    result.push({tag:lead?'h3':tag,number:list?.[1],children});
  }
  return result;
}

const plain=parts=>parts.map(part=>typeof part==='string'?part:plain(part.children)).join('');
export function cleanText(value){
  return blocks(value).map(({tag,children,number})=>{
    if(!children)return '';
    const prefix=tag==='ol'?number+'. ':tag==='ul'?'• ':'';
    return prefix+plain(children);
  }).join('\n').replace(/\n{3,}/g,'\n\n').trim();
}

function node(tag,cls=''){
  const element=document.createElement(tag);
  if(cls)element.className=cls;
  return element;
}
function write(parent,parts,refs){
  for(const part of parts){
    if(typeof part!=='string'){
      const child=node(part.tag,part.tag==='mark'?'as-emphasis':'');
      write(child,part.children,refs);
      parent.append(child);
      continue;
    }
    let i=0;
    for(const {start,end,matched} of chatRanges(part,refs)){
      const label=node('mark',matched?'matched-mention':'missing-mention');
      label.textContent=part.slice(start,end);
      parent.append(part.slice(i,start),label);
      i=end;
    }
    parent.append(part.slice(i));
  }
}

export function richText(value,refs=[]){
  const root=node('div','as-content as-rich');
  let list,space=false;
  for(const {tag,number,children} of blocks(value)){
    if(tag==='gap'){list=null;space=true;continue}
    let part;
    if(tag==='ol'||tag==='ul'){
      if(list?.localName!==tag){
        list=node(tag);
        if(space)list.classList.add('as-space');
        root.append(list);
      }
      part=node('li');
      if(number!==undefined)part.value=Number(number);
      list.append(part);
    }else{
      list=null;
      part=node(tag);
      if(space)part.classList.add('as-space');
      root.append(part);
    }
    if(children)write(part,children,refs);
    space=false;
  }
  return root;
}

export function sceneSummary(scenes){
  return scenes.map((s,i)=>(i+1)+'. '+cleanText(s.title)+' · '+s.seconds+'s\n'+cleanText(s.prompt)).join('\n\n');
}
export function sceneList(scenes,refs){
  const root=node('ol','as-content as-scenes');
  for(const scene of scenes){
    const card=node('li'),title=node('strong'),info=node('span','as-scene-info');
    write(title,inline(scene.title),refs);
    info.textContent=scene.kind+' · '+scene.seconds+'s';
    card.append(title,info,richText(scene.prompt,refs));
    root.append(card);
  }
  return root;
}
