import {el,btn,icon} from './ui.mjs?v=d8f9f7132bf8';
import {bridge} from './library.mjs?v=8ab975130873';

// Draw the frame already in the viewer. Never open another copy of the output.
function thumbnail(media,signal){
  return new Promise(resolve=>{
    const video=media.tagName==='VIDEO',event=video?'loadeddata':'load';
    const preload=video?media.preload:null;
    const deadline=Date.now()+2000;
    const background=()=>{
      if(video&&media.readyState>=2||!video&&media.complete)capture();
      else if(Date.now()>=deadline)cancel();
    };
    const finish=(value='')=>{
      clearTimeout(timer);
      window.removeEventListener('studio-background-tick',background);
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
    // Some webviews stop decoding in the background and throttle setTimeout.
    // Let the desktop tick release a stalled preview even with timers paused.
    const timer=setTimeout(cancel,2200);
    window.addEventListener('studio-background-tick',background);
    signal.addEventListener('abort',cancel,{once:true});
    if(video?media.readyState>=2:media.complete)return capture();
    if(media.error)return cancel();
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
  window.addEventListener('studio-ready-supported',()=>{native=true;active?.resume?.()});
  window.addEventListener('studio-background-tick',()=>active?.resume?.());
  window.addEventListener('pagehide',clear);
  send('ready-support');
  async function complete(record,media,hidden){
    clear();
    const item={record,hidden,token:crypto.randomUUID(),controller:new AbortController()};
    active=item;
    if(!native&&send('ready-support')&&!native){
      await new Promise(resolve=>{
        const timeout=setTimeout(resume,250);
        function resume(){
          clearTimeout(timeout);
          item.controller.signal.removeEventListener('abort',resume);
          item.resume=null;resolve();
        }
        item.resume=resume;
        item.controller.signal.addEventListener('abort',resume,{once:true});
      });
    }
    if(active!==item)return;
    const jpeg=hidden||!media?'':await thumbnail(media,item.controller.signal).catch(()=>'');
    if(active!==item)return;
    const kind=record.kind==='video'?'video':'image';
    item.sent=native&&send('ready:'+item.token+':'+kind+':'+jpeg);
    if(!item.sent)fallback(item,jpeg);
    // Desktop popups stay available for up to 15s while minimized.
    timer=setTimeout(clear,item.sent?30000:7000);
  }
  return {complete,clear};
}
