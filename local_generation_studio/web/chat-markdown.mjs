// Shared by the desktop editor and the bundled phone client.
const styles={'**':'strong','*':'em','_':'em','__':'u','~~':'s','==':'mark','\x60':'code','<u>':'u'};
const separator=/^(?:-{2,}|\*{3,}|_{3,}|(?:-\s+){2,}-)$/;
const word=/[\p{L}\p{M}\p{N}_]/u;
export function inline(source,depth=0){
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
    const fence=line.match(/^(\x60{3,}|~{3,})[ \t]*([\w+.#-]*)$/);
    if(fence){
      const code=[];
      while(++i<lines.length&&lines[i].trim()!==fence[1])code.push(lines[i]);
      result.push({tag:'pre',language:fence[2],children:[code.join('\n')]});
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

export function node(tag,cls=''){
  const element=document.createElement(tag);
  if(cls)element.className=cls;
  return element;
}
// The label is text only. Even a code block that contains markup or a URL
// must be copyable without creating a real HTML element or fetching anything.
function blockIcon(path){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('width','17');svg.setAttribute('height','17');
  svg.setAttribute('aria-hidden','true');
  const line=document.createElementNS(svg.namespaceURI,'path');
  line.setAttribute('d',path);
  line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');
  line.setAttribute('stroke-width','1.7');line.setAttribute('stroke-linecap','round');
  line.setAttribute('stroke-linejoin','round');
  svg.append(line);return svg;
}
export async function copyText(value){
  try{await navigator.clipboard.writeText(value);return true}catch{}
  // Embedded mobile views can lack the asynchronous clipboard API.
  const input=node('textarea'),focus=document.activeElement;
  input.readOnly=true;input.value=value;
  input.style.cssText='position:fixed;inset:0 auto auto 0;width:1px;height:1px;opacity:0;font-size:16px';
  document.body.append(input);
  try{
    input.focus({preventScroll:true});input.select();input.setSelectionRange(0,input.value.length);
    return !!document.execCommand('copy');
  }catch{return false}
  finally{input.remove();focus?.focus({preventScroll:true})}
}
function codeBlock(value,language){
  const name=language.toLowerCase();
  const label=/^(?:markdown|md|mdown)$/.test(name)?'Markdown':/^(?:text|plaintext|txt)$/.test(name)?'Text':language.slice(0,32)||'Code';
  const card=node('div','as-code-card'),bar=node('div','as-code-bar'),title=node('span');
  const copy=node('button','as-block-copy'),status=node('span'),body=node('pre');
  copy.type='button';copy.title='Copy '+label;copy.setAttribute('aria-label',copy.title);
  status.setAttribute('role','status');
  title.textContent=label;
  const glyph=blockIcon('M8 4h10a3 3 0 0 1 3 3v9M6 8h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z');
  copy.append(glyph,status);
  let timer;
  copy.onclick=async()=>{
    const ok=await copyText(value);
    clearTimeout(timer);
    copy.classList.toggle('is-copied',ok);
    if(ok)copy.replaceChildren(blockIcon('m5 12 4 4L19 6'),status);
    else{
      const selection=window.getSelection(),range=document.createRange();
      range.selectNodeContents(body);selection?.removeAllRanges();selection?.addRange(range);
    }
    status.textContent=ok?'Copied':'Select and copy';
    timer=setTimeout(()=>{copy.classList.remove('is-copied');status.textContent='';copy.replaceChildren(glyph,status)},2000);
  };
  body.textContent=value;
  bar.append(blockIcon('m6 8-4 4 4 4m12-8 4 4-4 4M14 5l-4 14'),title,copy);
  card.append(bar,body);
  return card;
}

export function write(parent,parts,mark){
  for(const part of parts){
    if(typeof part==='string')mark(parent,part);
    else{
      const child=node(part.tag,part.tag==='mark'?'as-emphasis':'');
      if(part.tag==='code')child.textContent=part.children[0];
      else write(child,part.children,mark);
      parent.append(child);
    }
  }
}

export function markdownBody(value,mark){
  const root=node('div','as-content as-rich');
  let list,space=false;
  for(const {tag,number,children,language} of blocks(value)){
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
      part=tag==='pre'?codeBlock(children[0],language):node(tag);
      if(space)part.classList.add('as-space');
      root.append(part);
    }
    if(children&&tag!=='pre')write(part,children,mark);
    space=false;
  }
  return root;
}
