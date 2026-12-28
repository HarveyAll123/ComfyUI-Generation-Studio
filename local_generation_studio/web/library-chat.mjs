import {el,btn,icon} from './ui.mjs?v=f87a5839c03a';
import {getType} from './reuse-media.mjs?v=83abf05ab2eb';

export async function libraryFile(record,view,signal){
  const f=record?.file,name=f?.filename;
  if(f?.subfolder!=='H3_Studio'||typeof name!=='string'||/[\/\\\x00-\x1f]/.test(name)||
     !record.kind||record.kind!==getType({name}))throw Error('Choose a supported Studio output.');
  const response=await fetch(view({filename:name,subfolder:'H3_Studio',type:'output'}),
    {redirect:'error',cache:'no-store',signal});
  if(!response.ok)throw Error('This file is unavailable. Refresh Library and try again.');
  if(Number(response.headers.get('Content-Length'))>96*1024*1024)throw Error('Choose a file up to 96 MB.');
  const blob=await response.blob();
  return new File([blob],name,{type:blob.type});
}

// Keep the other folder out of the DOM, including its conversation titles.
export function conversationPicker(record,session,titleOf,attach){
  const box=el('dialog','workspace'),controller=new AbortController();
  box.id='libraryChat';box.setAttribute('aria-labelledby','libraryChatTitle');
  const title=el('h2','','Send to Chat');title.id='libraryChatTitle';
  const head=el('div'),file=el('div','pickedFile'),tools=el('div','pickTools'),list=el('div','pickList');
  const search=el('input'),issue=el('div','pickIssue');
  search.type='search';search.placeholder='Find a conversation';search.setAttribute('aria-label',search.placeholder);
  issue.setAttribute('role','status');
  const close=btn('',()=>box.close(),'','close');close.setAttribute('aria-label','Close');
  head.append(title,close);
  file.append(icon(record.kind),el('span','',record.file.filename));
  let hidden=false,busy=false;
  const toggle=btn('',()=>{hidden=!hidden;search.value='';draw();search.focus()});
  const fresh=btn('New chat',()=>pick(null),'pickNew','plus');
  tools.append(icon('search'),search,toggle);
  async function pick(target){
    if(busy)return;
    busy=true;tools.inert=list.inert=fresh.inert=true;issue.textContent='Attaching…';
    try{
      await attach(target,hidden,controller.signal);
      box.close();
    }catch(error){
      busy=false;tools.inert=list.inert=fresh.inert=false;issue.textContent=error.message;
    }
  }
  function draw(){
    list.replaceChildren();issue.textContent='';
    title.textContent=hidden?'Hidden conversations':'Send to Chat';
    toggle.title=hidden?'Back to conversations':'Hidden conversations';
    toggle.setAttribute('aria-label',toggle.title);
    toggle.setAttribute('aria-pressed',String(hidden));
    toggle.replaceChildren(icon(hidden?'eye':'conceal'));fresh.hidden=hidden;
    for(const t of hidden?session.hiddenThreads:session.threads){
      if(!t.messages.length)continue;
      const label=titleOf(t);
      if(!label.toLowerCase().includes(search.value.trim().toLowerCase()))continue;
      const item=btn('',()=>pick(t),'pickChat','chat');
      item.append(el('span','',label),el('small','',String(t.messages.length)+' messages'));
      list.append(item);
    }
    if(!list.childElementCount)list.append(el('p','',search.value?'No matching conversations':hidden?'No hidden conversations':'No conversations yet'));
  }
  function cover(){if(document.hidden)box.close()}
  search.oninput=draw;
  document.addEventListener('visibilitychange',cover);
  box.onclose=()=>{controller.abort();document.removeEventListener('visibilitychange',cover);box.remove()};
  box.append(head,file,tools,fresh,list,issue);
  document.body.append(box);draw();box.showModal();search.focus();
}
