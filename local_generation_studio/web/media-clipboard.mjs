import {getType} from './reuse-media.mjs?v=b7d41e5e998e';

// A clipboard marker is useful only in the Studio window that created it.
// Never put private filenames, URLs, prompts or media bytes in clipboard text.
const markerType='application/x-generation-studio-media';
const prefix='Generation Studio media ';
const bindings=new WeakMap();
const extensions=new Map(Object.entries({
  'image/png':'png','image/jpeg':'jpg','image/jpg':'jpg','image/webp':'webp',
  'video/mp4':'mp4','video/x-m4v':'m4v','video/webm':'webm','video/quicktime':'mov',
  'audio/mpeg':'mp3','audio/mp3':'mp3','audio/mp4':'m4a','audio/x-m4a':'m4a',
  'audio/wav':'wav','audio/x-wav':'wav','audio/wave':'wav','audio/vnd.wave':'wav',
  'audio/flac':'flac','audio/x-flac':'flac','audio/ogg':'ogg','audio/aac':'aac'
}));
const controls='button,input,textarea,label,select,summary,a[href],audio[controls],video[controls],[contenteditable]:not([contenteditable="false"]),[role="button"]';
let current,uninstall;

function normalize(file,name=file.name||''){
  const type=file.type.toLowerCase().split(';')[0].trim();
  const ext=extensions.get(type);
  if(!file.size)throw Error('That media file is empty.');
  if(!getType({name})){
    if(!ext)throw Error('Paste a supported image, video or audio file.');
    name=(name.replace(/\.[^.]+$/,'')||'Pasted media')+'.'+ext;
  }
  if(file instanceof File&&file.name===name)return file;
  return new File([file],name,{type,lastModified:file.lastModified||Date.now()});
}

function sourceOf(source){
  if(source?.file instanceof File)return {file:normalize(source.file)};
  if(typeof source?.url==='string'&&source.url.startsWith('/api/view?')){
    const url=new URL(source.url,location.origin);
    const type=url.searchParams.get('type');
    const name=url.searchParams.get('filename');
    if(url.pathname==='/api/view'&&name&&['output','input'].includes(type))
      return {url:url.pathname+url.search,name:source.name||name};
  }
  throw Error('The original file is unavailable. Attach it again.');
}

async function restore(source){
  if(source.file)return [source.file];
  const res=await fetch(source.url,{mode:'same-origin',redirect:'error',cache:'no-store'});
  if(!res.ok)throw Error('The original file is no longer available.');
  return [normalize(await res.blob(),source.name)];
}

// A focused card is the selection. Clicking a nested action, playing media,
// or selecting text never changes the keyboard target to the card.
export function bindMedia(element,source,remove){
  if(!bindings.has(element)){
    if(element.tabIndex<0)element.tabIndex=0;
    element.dataset.studioMedia='';
    element.addEventListener('click',e=>{
      const control=e.target.closest(controls);
      if(e.defaultPrevented||control&&control!==element||document.getSelection()?.isCollapsed===false)return;
      element.focus({preventScroll:true});
    });
  }
  element.setAttribute('aria-keyshortcuts',typeof remove==='function'?
    'Control+C Meta+C Control+X Meta+X':'Control+C Meta+C');
  bindings.set(element,{source,remove});
  return element;
}

function pastedFiles(data){
  const files=Array.from(data.files||[]);
  if(files.length)return files;
  return Array.from(data.items||[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter(Boolean);
}

export function installClipboard({paste,toast,destination}){
  uninstall?.();
  function copy(event){
    const el=document.activeElement,binding=bindings.get(el);
    const cut=event.type==='cut';
    if(!binding||event.defaultPrevented||!event.clipboardData||document.getSelection()?.isCollapsed===false||
       cut&&typeof binding.remove!=='function'||el.closest('[inert],[hidden],:disabled'))return;
    if(event.target!==document&&event.target!==document.body&&event.target!==el&&event.target.closest?.(controls)!==el)return;
    try{
      const source=sourceOf(binding.source),marker=prefix+crypto.randomUUID();
      event.clipboardData.setData('text/plain',marker);
      // WebKit may omit custom clipboard formats. Require the exact marker
      // on paste in either format, never a stale in-memory fallback.
      try{event.clipboardData.setData(markerType,marker)}catch{}
      event.preventDefault();
      current={marker,source};
      if(cut)binding.remove();
      toast(cut?'Cut · Paste in Studio':'Copied · Paste in Studio');
    }catch(error){toast(error.message)}
  }
  async function receive(event){
    const data=event.clipboardData;
    if(event.defaultPrevented||!data)return;
    const text=data.getData('text/plain');
    const marker=text||data.getData(markerType);
    const source=current&&marker===current.marker?current.source:null;
    const files=source?[]:pastedFiles(data);
    if(!source&&!files.length){
      if(/^Generation Studio media [a-f0-9-]{36}$/i.test(marker)){
        event.preventDefault();toast('Copy the media again in this Studio window.');
      }
      return;
    }
    event.preventDefault();
    try{
      const target=destination?.();
      const media=source?await restore(source):files.map(f=>normalize(f));
      if(target!==destination?.())throw Error('Workspace changed. Paste again where you want the file.');
      await paste(media);
    }
    catch(error){toast(error.message||'Could not paste this media.')}
  }
  document.addEventListener('copy',copy);
  document.addEventListener('cut',copy);
  document.addEventListener('paste',receive);
  uninstall=()=>{
    document.removeEventListener('copy',copy);
    document.removeEventListener('cut',copy);
    document.removeEventListener('paste',receive);
    current=null;
  };
  return uninstall;
}
