import {el,btn,icon} from './ui.mjs?v=f62aa90d9e34';
import {bridge} from './library.mjs?v=00104dbd3621';

// Draw the frame already in the viewer. Never open another copy of the output.
function thumbnail(media,signal){
  return new Promise(resolve=>{
    const video=media.tagName==='VIDEO',event=video?'loadeddata':'load';
    const preload=video?media.preload:null;
    const finish=(value='')=>{
      clearTimeout(timer);
      media.removeEventListener(event,capture);
      media.removeEventListener('error',cancel);
      signal.removeEventListener('abort',cancel);
      if(video&&media.preload==='auto')media.preload=preload;
      resolve(value);
    };
    const cancel=()=>finish();
    function capture(){
      if(signal.aborted||!media.isConnected)return cancel();
      try{
        const width=video?media.videoWidth:media.naturalWidth,height=video?media.videoHeight:media.naturalHeight;
        const edge=Math.min(width,height);
        if(!edge)return cancel();
        const canvas=el('canvas');
        canvas.width=canvas.height=144;
        canvas.getContext('2d').drawImage(media,(width-edge)/2,(height-edge)/2,edge,edge,0,0,144,144);
        const data=canvas.toDataURL('image/jpeg',.82);
        return finish(data.startsWith('data:image/jpeg;base64,')?data.split(',')[1]:'');
      }catch{cancel()}
    }
    const timer=setTimeout(cancel,3500);
    signal.addEventListener('abort',cancel,{once:true});
    if(video?media.readyState>=2:media.complete)return capture();
    media.addEventListener(event,capture,{once:true});
    media.addEventListener('error',cancel,{once:true});
    if(video)media.preload='auto';
  });
}

export function completionNotices(open){
  let active=null,native=false,timer;
  function send(command){
    try{return bridge(command)}catch{return false}
  }
  function clear(){
    const old=active;
    active=null;clearTimeout(timer);
    if(!old)return;
    old.controller.abort();old.card?.remove();
    if(old.sent)send('clear-ready');
  }
  function activate(token){
    if(!active||token!==active.token)return;
    const {record,hidden}=active;
    clear();
    if(window.parent!==window)window.parent.postMessage('local-studio:open',location.origin);
    window.focus();
    open(record,hidden);
  }
  function fallback(item,jpeg){
    const card=el('aside','readyCard');
    card.setAttribute('role','status');
    const go=btn('',()=>activate(item.token),'openReady'),mark=el('span','readyMark');
    if(jpeg){
      const img=el('img');img.alt='';img.src='data:image/jpeg;base64,'+jpeg;
      mark.append(img);
    }
    mark.append(icon('done'));
    const text=el('span','readyText');
    text.append(el('strong','',item.record.kind==='image'?'Image ready':'Video ready'),
      el('small','',item.hidden?'Open Studio · Result hidden':'View result'));
    go.append(mark,text);
    const dismiss=btn('',clear,'dismissReady','close');dismiss.setAttribute('aria-label','Dismiss notification');
    card.append(go,dismiss);
    (document.querySelector('dialog[open]')||document.body).append(card);
    item.card=card;
  }
  window.addEventListener('studio-ready-click',event=>activate(event.detail));
  window.addEventListener('studio-ready-supported',()=>{native=true});
  window.addEventListener('pagehide',clear);
  send('ready-support');
  async function complete(record,media,hidden){
    clear();
    const item={record,hidden,token:crypto.randomUUID(),controller:new AbortController()};
    active=item;
    if(!native&&send('ready-support'))await new Promise(resolve=>setTimeout(resolve,160));
    if(active!==item)return;
    const jpeg=hidden||!media?'':await thumbnail(media,item.controller.signal).catch(()=>'');
    if(active!==item)return;
    const kind=record.kind==='video'?'video':'image';
    item.sent=native&&send('ready:'+item.token+':'+kind+':'+jpeg);
    if(!item.sent)fallback(item,jpeg);
    timer=setTimeout(clear,item.sent?8500:7000);
  }
  return {complete,clear};
}
