// Shared by the file picker and Reuse. Importing this module never reads a file.
export const accept={image:'.png,.jpg,.jpeg,.webp',video:'.mp4,.webm,.mov,.m4v',audio:'.mp3,.wav,.ogg,.flac,.m4a,.aac,.opus'};
export function getType(file){
  const ext=file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  return Object.keys(accept).find(t=>accept[t].split(',').includes(ext));
}

export function inspect(file,type,url){
  return new Promise((resolve,reject)=>{
    const m=document.createElement(type==='image'?'img':type);
    const timer=setTimeout(fail,15000);
    function release(){
      clearTimeout(timer);
      m.onerror=m.onload=m.onloadedmetadata=null;
      m.removeAttribute('src');
      if(type!=='image')m.load();
    }
    function fail(){
      release();
      reject(Error('Cannot read '+file.name+'. Try PNG, JPG, H.264 MP4 or WAV.'));
    }
    function ready(){
      if(type!=='image'&&!Number.isFinite(m.duration))return fail();
      const duration=type==='image'?0:m.duration;
      const sound=type==='video'&&(m.audioTracks?.length>0||m.webkitAudioDecodedByteCount>0||m.mozHasAudio===true);
      const width=m.naturalWidth||m.videoWidth||0,height=m.naturalHeight||m.videoHeight||0;
      release();
      resolve({file,url,type,duration,sound,width,height});
    }
    m.onerror=fail;
    if(type==='image')m.onload=ready;
    else{m.preload='metadata';m.onloadedmetadata=ready}
    m.src=url;
  });
}

const positive=n=>Number.isFinite(n)&&n>0?n:0;
export function uploadedName(path){
  if(typeof path!=='string'||!path.startsWith('H3_Studio/'))return '';
  const name=path.slice('H3_Studio/'.length);
  // Studio replaces special characters on upload. ComfyUI may append " (2)".
  return /^[\w. ()-]{1,255}$/.test(name)&&!name.includes('..')?name:'';
}
async function present(url){
  const options={cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000)};
  const head=await fetch(url,{...options,method:'HEAD'});
  if(head.status!==405&&head.status!==501)return head.ok;
  const response=await fetch(url,{...options,headers:{Range:'bytes=0-0'}});
  await response.body?.cancel();
  return response.ok;
}

// Only called on an explicit Reuse. The queue can submit an existing input
// path directly. Keep one distinct object per slot, even for repeated files.
export async function restoreMedia(draft){
  const probes=new Map();
  async function restore(item,slot){
    const filename=uploadedName(item?.path);
    const format=filename&&getType({name:filename});
    const saved=Object.hasOwn(accept,item?.type)?item.type:null;
    const type=slot==='refs'?(saved||format||'image'):'image';
    const name=typeof item?.name==='string'&&item.name?item.name:filename||'Missing '+type;
    const nickname=item?.nickname||item?.description;
    const ref={file:{name},type,width:positive(item?.width),height:positive(item?.height),
      duration:type==='image'?0:positive(item?.duration),sound:type==='video'&&item?.sound===true};
    if(typeof nickname==='string')ref.nickname=nickname.slice(0,52);
    if(slot==='guides')ref.index=item?.index;
    if(filename&&format===type&&(!item.type||item.type===type)){
      const url='/api/view?'+new URLSearchParams({filename,subfolder:'H3_Studio',type:'input'});
      const known=(type==='audio'||ref.width>0&&ref.height>0)&&(type==='image'||ref.duration>0);
      try{
        const key=(known?'check:':'metadata:')+url;
        if(!probes.has(key))probes.set(key,known?present(url):inspect(ref.file,type,url));
        const result=await probes.get(key);
        if(result){
          if(!known)Object.assign(ref,{width:result.width,height:result.height,duration:result.duration});
          return {...ref,url,path:item.path};
        }
      }catch{
        // A stale input must not renumber later prompt tags or timeline slots.
      }
    }
    return {...ref,missing:true};
  }
  const many=slot=>Promise.all(Array.from(Array.isArray(draft[slot])?draft[slot]:[],item=>restore(item,slot)));
  const one=slot=>draft[slot]?restore(draft[slot],slot):null;
  const [refs,first,last,guides]=await Promise.all([many('refs'),one('first'),one('last'),many('guides')]);
  return {refs,first,last,guides};
}
