import {getType,accept} from './reuse-media.mjs?v=b7d41e5e998e';

export const chatTypes=Object.values(accept).join(',');
// HyperFlow Omni can use nine pictures. Keep the existing mixed-media budget.
export const maxChatFiles=9;
export const chatFileLimit=items=>items.every(f=>f.type==='image')?maxChatFiles:8;
export function checkChatFiles(items){
  if(items.length>chatFileLimit(items))throw Error('Attach up to nine images or eight mixed files per message.');
}
export function chatFiles(files){
  const counts={image:0,video:0,audio:0};
  const items=files.map(({file,description=''})=>{
    const type=getType(file);
    if(!type||!file.size||file.size>96*1024*1024)throw Error('Choose a supported, nonempty image, video or audio file up to 96 MB.');
    const tag='@'+type[0].toUpperCase()+type.slice(1)+'-'+(++counts[type]);
    return {type,file,name:file.name,tag,description};
  });
  checkChatFiles(items);
  return items;
}
// The desktop decides which local tools to use, even for a paired phone.
// A scan advertises capabilities. Only selected files incur a processing cost.
export function audioModes(model,catalog){
  const modes=[];
  if(model.audio)modes.push('native');
  if(catalog?.transcription&&catalog?.classification)modes.push('both');
  if(catalog?.transcription)modes.push('speech');
  if(catalog?.classification)modes.push('sounds');
  return [...modes,'levels'];
}
export function automaticAnalysis(files,model,catalog,offset=0){
  const sound=files.some(f=>f.type!=='image')?audioModes(model,catalog)[0]:'off';
  return {
    visual:!!model.vision&&files.some(f=>f.type!=='audio'),
    sound,videoAudio:files.some(f=>f.type==='video'),
    soloVoice:!!catalog?.soloVoice&&['sounds','both'].includes(sound),offset
  };
}

// Share the runtime's twelve snapshots fairly. Even eight videos receive
// at least one frame each, and no single clip consumes more than three.
export function videoFrameCounts(files){
  const clips=files.filter(f=>f.type==='video').length;
  const budget=12-files.filter(f=>f.type==='image').length;
  return Array.from({length:clips},(_,i)=>Math.min(3,Math.floor(budget/clips)+(i<budget%clips?1:0)));
}
function ready(node,event){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(fail,15000);
    function end(){
      clearTimeout(timer);node.removeEventListener(event,done);node.removeEventListener('error',fail);
    }
    function done(){end();resolve()}
    function fail(){end();reject(Error('Could not decode this reference. Try JPG, H.264 MP4 or WAV.'))}
    node.addEventListener(event,done);node.addEventListener('error',fail);
  });
}
async function snapshots(file,video,frameCount,poster=false){
  const item=document.createElement(video?'video':'img');
  const url=URL.createObjectURL(file);
  try{
    item.muted=true;item.playsInline=true;item.preload='auto';
    const loaded=ready(item,video?'loadeddata':'load');
    item.src=url;await loaded;
    const width=item.videoWidth||item.naturalWidth,height=item.videoHeight||item.naturalHeight;
    if(!width||!height||width*height>40e6)throw Error('Use images or video frames under 40 megapixels.');
    const scale=Math.min(1,(poster?256:video?640:896)/Math.max(width,height));
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{alpha:false});
    canvas.width=Math.max(1,Math.round(scale*width));canvas.height=Math.max(1,Math.round(scale*height));
    const frames=[];
    const positions=frameCount===3?[.1,.5,.9]:frameCount===2?[.2,.8]:[.5];
    for(const fraction of video?positions:[0]){
      if(video){
        if(!Number.isFinite(item.duration)||!item.duration)throw Error('Video duration is unavailable.');
        const seeked=ready(item,'seeked');item.currentTime=item.duration*fraction;await seeked;
      }
      ctx.drawImage(item,0,0,canvas.width,canvas.height);
      let jpeg=canvas.toDataURL('image/jpeg',poster ? .72 : .87);
      if(jpeg.length>690000)jpeg=canvas.toDataURL('image/jpeg',.67);
      if(jpeg.length>690000)throw Error('Reference too detailed. Try a smaller image.');
      frames.push(jpeg);
    }
    return frames;
  }finally{
    item.removeAttribute('src');if(video)item.load();URL.revokeObjectURL(url);
  }
}

// Preview only an already saved Chat attachment, never a host path or URL.
export async function chatPoster(item){
  const {file,type,tag}=item;
  if(!(file instanceof Blob)||item.missing)throw Error('Reference unavailable.');
  if(type==='image'||type==='video'){
    const [image]=await snapshots(file,type==='video',1,true);
    const poster=image.split(',')[1];
    if(poster?.length<160000)return {tag,poster};
  }
  if(type==='audio'&&file.size<=24*1024*1024){
    const ctx=new OfflineAudioContext(1,1,8000);
    const buffer=await ctx.decodeAudioData(await file.arrayBuffer());
    const samples=buffer.getChannelData(0),peaks=new Array(48).fill(0);
    for(let i=0;i<samples.length;i+=8){
      const k=Math.floor(i*peaks.length/samples.length);
      peaks[k]=Math.max(peaks[k],Math.round(Math.abs(samples[i])*100));
    }
    return {tag,peaks};
  }
  throw Error('Reference preview unavailable.');
}

// Extract a bounded excerpt of user-provided samples. Never play or retain a copy.
export function excerpt(buffer,start,seconds){
  const rate=16000,offset=Math.round(start*rate);
  if(buffer.sampleRate!==rate||offset<0||offset>=buffer.length)throw Error('Choose a start time inside the audio.');
  const n=Math.min(buffer.length-offset,Math.floor(seconds*rate));
  const bytes=new Uint8Array(44+n*2),data=new DataView(bytes.buffer);
  for(const [at,name] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])bytes.set(new TextEncoder().encode(name),at);
  for(const [at,value] of [[4,bytes.length-8],[16,16],[24,rate],[28,rate*2],[40,n*2]])data.setUint32(at,value,true);
  for(const [at,value] of [[20,1],[22,1],[32,2],[34,16]])data.setUint16(at,value,true);
  const tracks=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i));
  let total=0,peak=0;
  const levels=[];
  for(let i=0;i<n;i++){
    let sample=0;
    for(const channel of tracks)sample+=channel[i+offset]/tracks.length;
    sample=Math.max(-1,Math.min(1,sample));
    peak=Math.max(peak,Math.abs(sample));total+=sample*sample;
    const second=Math.floor(i/rate);
    levels[second]=(levels[second]||0)+sample*sample;
    data.setInt16(44+i*2,Math.round(sample*32767),true);
  }
  let binary='';
  for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
  const db=a=>Math.max(-96,Math.round(20*Math.log10(a)));
  const analysis={startSeconds:start,seconds:n/rate,totalSeconds:Math.round(buffer.duration*10)/10,
    rmsDbfs:db(Math.sqrt(total/n)),peakDbfs:db(peak),
    levelsDbfsPerSecond:levels.map((v,i)=>db(Math.sqrt(v/Math.min(rate,n-i*rate))))};
  return {audio:'data:audio/wav;base64,'+btoa(binary),analysis};
}
async function audioSample(file,start,seconds){
  const ctx=new OfflineAudioContext(1,1,16000);
  const buffer=await ctx.decodeAudioData(await file.arrayBuffer());
  return excerpt(buffer,start,seconds);
}
export async function analyze(files,model,options){
  const {visual,sound,offset=0}=options;
  const attachments=[],refs=[],notes=[];
  const audioFiles=sound==='off'?[]:files.filter(f=>f.type==='audio'||f.type==='video'&&options.videoAudio);
  const limit=Math.floor(30/Math.max(1,audioFiles.length));
  checkChatFiles(files);
  const frames=videoFrameCounts(files);
  if(!model.vision&&files.some(f=>f.type!=='audio'))
    notes.push('This model cannot inspect images or frames. Choose a vision model for visual details.');
  if(sound==='levels'&&audioFiles.length)notes.push('Only audio levels are available on this setup.');
  for(const f of files){
    const {type,name,tag,file,description}=f;
    const ref={type,name,tag,description},part={type,name,tag,images:[]};
    if(visual&&model.vision&&type!=='audio'){
      part.images=await snapshots(file,type==='video',type==='video'?frames.shift():1);
      ref.snapshots=part.images.length;
    }
    if(audioFiles.includes(f)){
      try{
        const {audio,analysis}=await audioSample(file,offset,limit);
        ref.audio=analysis;
        if(sound!=='levels'){
          part.audio=audio;
          if(type==='video'&&!part.images.length)part.type='audio';
        }
      }catch(e){
        if(type==='audio')throw Error(tag+' · '+(e.name==='EncodingError'?'Cannot decode this audio. Try a WAV file.':e.message));
        ref.audio='Audio unavailable';notes.push(tag+' · No readable audio at this offset. Attach a separate audio file if needed.');
      }
    }
    refs.push(ref);
    if(part.images.length||part.audio)attachments.push(part);
  }
  const hasAudio=attachments.some(p=>p.audio);
  return {refs,notes,attachments,transcribe:hasAudio&&['speech','both'].includes(sound),
    classify:hasAudio&&['sounds','both'].includes(sound)};
}
