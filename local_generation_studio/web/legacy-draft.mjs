// Read older Studio prompts without running or reusing any nodes from history.
// Only known settings and references reachable from the exact saved output survive.
import {dimensions,displayTags,frameCount,limits,ratios,tags} from './graph.mjs?v=671692c1ecb6';

import {mingCanvas} from './edit-size.mjs?v=a4e79d0a022d';
import {ltxSize} from './extra.mjs?v=8fe88327ee2b';

const folder='H3_Studio';
const inputTypes={image:/\.(png|jpe?g|webp)$/i,video:/\.(mp4|webm|mov|m4v)$/i,audio:/\.(mp3|wav|ogg|flac|m4a|aac)$/i};
const outputTypes={image:/\.(png|jpe?g|webp|avif|gif|bmp|tiff?)$/i,video:/\.(mp4|webm|mov|mkv|m4v|avi)$/i};
const loader={image:['LoadImage','image'],video:['LoadVideo','file'],audio:['LoadAudio','audio']};
function requireValue(valid){
  if(!valid)throw Error('Incompatible Studio history');
}
function outputNode(entry,record,graph){
  const {filename,subfolder}=record.file;
  requireValue(subfolder===folder&&typeof filename==='string'&&/^[\w. ()-]{1,255}$/.test(filename));
  requireValue(record.file.type==null||record.file.type==='output');
  const matches=[];
  for(const [id,output] of Object.entries(entry.outputs)){
    for(const key of ['images','videos','gifs']){
      const files=output?.[key];
      if(Array.isArray(files)&&files.some(f=>f?.type==='output'&&f.filename===filename&&f.subfolder===subfolder)){
        requireValue(/^\d+$/.test(id)&&Object.hasOwn(graph,id));
        matches.push(graph[id]);
      }
    }
  }
  requireValue(matches.length===1);
  return matches[0];
}
function readLink(graph,link,type,port=0){
  requireValue(Array.isArray(link)&&link.length===2&&typeof link[0]==='string'&&/^\d+$/.test(link[0])&&
    link[1]===port&&Object.hasOwn(graph,link[0]));
  const node=graph[link[0]];
  requireValue(node?.class_type===type&&node.inputs&&typeof node.inputs==='object');
  return node.inputs;
}
function inputFile(graph,link,type){
  const [node,key]=loader[type];
  const path=readLink(graph,link,node)[key];
  // Uploads use one dedicated, flat input folder. Reject URLs, path separators,
  // annotated ComfyUI paths, control characters and mismatched media types.
  requireValue(typeof path==='string'&&/^H3_Studio\/[\w. ()-]{1,255}$/.test(path)&&
    !path.includes('..')&&inputTypes[type].test(path));
  return {path,type};
}
function numbered(inputs,prefix,start,max){
  const keys=Object.keys(inputs).filter(key=>key.startsWith(prefix));
  requireValue(keys.length<=max);
  return keys.map((_,i)=>{
    const key=prefix+(i+start);
    requireValue(Object.hasOwn(inputs,key));
    return inputs[key];
  });
}
function seed(settings,value){
  if(Number.isSafeInteger(value)&&value>=0&&value<1e15)settings.seed=value;
}
function sizeSettings(draft,shape,pixelChoices){
  const {model,kind,mode,settings}=draft;
  const {width,height}=shape;
  if(width==null&&height==null&&model==='h3'&&kind==='image')return;
  // Invert Studio's size presets exactly. Resolved dimensions do not reveal
  // whether Auto was selected, so pin the recovered shape for the next edit.
  const options=kind==='video'?[{draft:false},{draft:true}]:
    (pixelChoices??(model==='h3'?[1024,2048,3072,4096]:[1024,1536,2048])).map(pixels=>({pixels}));
  for(const choice of options)for(const ratio of ratios){
    const [x,y]=ratio.split(':').map(Number);
    const [w,h]=model==='ming'?mingCanvas(Math.sqrt(x/y)*choice.pixels,Math.sqrt(y/x)*choice.pixels):
      dimensions({kind,mode,ratio,...choice});
    if(width===w&&height===h){
      Object.assign(settings,{autoRatio:false,ratio,...choice});
      return;
    }
  }
  requireValue(false);
}
function editSettings(draft,canvas,resolution=0,max=draft.model==='h3'?4096:2048){
  const {width,height}=canvas;
  const settings=draft.settings;
  Object.assign(settings,{autoRatio:false,ratio:'source',editResolution:resolution});
  if(!width&&!height){
    requireValue((width===0&&height===0||width==null&&height==null)&&[0,512,768,1024,1536,2048].includes(resolution));
    return;
  }
  requireValue(resolution===0&&[width,height].every(n=>Number.isInteger(n)&&n>=128&&n<=max*2&&n%32===0)&&width*height<=max*max);
  Object.assign(settings,{editResolution:'custom',editWidth:width,editHeight:height});
}
function restoreMing(graph,save,draft){
  requireValue(save.class_type==='SaveImage'&&['text','edit'].includes(draft.mode));
  const sampler=readLink(graph,readLink(graph,save.inputs.images,'VAEDecode').samples,'SamplerCustomAdvanced');
  const shape=readLink(graph,sampler.latent_image,'EmptyLatentImage');
  const guider=readLink(graph,sampler.guider,'BasicGuider');
  const model=readLink(graph,guider.model,'ModelSamplingFlux');
  requireValue(shape.width===model.width&&shape.height===model.height);
  seed(draft.settings,readLink(graph,sampler.noise,'RandomNoise').noise_seed);
  if(draft.mode==='text'){
    sizeSettings(draft,shape);
    return readLink(graph,guider.conditioning,'CLIPTextEncode').text;
  }
  const edit=readLink(graph,guider.conditioning,'TextEncodeMingImageEdit');
  const images=numbered(edit,'images.image_',1,8);
  const scale=readLink(graph,images[0],'ImageScale');
  requireValue(scale.width===shape.width&&scale.height===shape.height&&scale.crop==='center');
  editSettings(draft,shape);
  images[0]=scale.image;
  draft.refs=images.map(link=>inputFile(graph,link,'image'));
  return edit.prompt;
}
function restoreImage(graph,save,draft){
  if(draft.model==='ming')return restoreMing(graph,save,draft);
  const {model,mode,settings,refs}=draft;
  if(model==='sd1'||model==='sdxl'||model.startsWith('flux')||model.startsWith('z-image')){
    return restoreExtraImage(graph,save,draft);
  }
  const edit=mode==='edit',qwen=model.startsWith('qwen'),turbo=model==='qwen-turbo';
  requireValue((model==='h3'||qwen)&&(mode==='text'||edit)&&save.class_type===(qwen?'SaveImageAdvanced':'SaveImage'));
  const decode=readLink(graph,save.inputs.images,'VAEDecode');
  const sampler=readLink(graph,decode.samples,turbo?'SamplerCustomAdvanced':'KSampler');
  const condition=turbo?readLink(graph,sampler.guider,'CFGGuider'):sampler;
  const encoder=qwen?'TextEncodeQwenImage21':'MiniMaxH3ImageConditioning';
  const inputs=readLink(graph,condition.positive,encoder);
  const canvas=qwen&&!edit?readLink(graph,sampler.latent_image,'EmptyLatentImage'):inputs;
  if(!qwen||edit)requireValue(readLink(graph,sampler.latent_image,encoder,qwen?2:1)===inputs);
  seed(settings,turbo?readLink(graph,sampler.noise,'RandomNoise').noise_seed:sampler.seed);
  const images=numbered(inputs,'images.image_',qwen?1:0,qwen?10:16);
  requireValue(edit===!!images.length);
  if(edit){
    let scale;
    if(qwen&&graph[images[0]?.[0]]?.class_type==='ImageScale'){
      scale=readLink(graph,images[0],'ImageScale');
      requireValue(scale.crop==='center');
      images[0]=scale.image;
    }
    for(const link of images)refs.push(inputFile(graph,link,'image'));
    editSettings(draft,qwen?scale||{}:canvas,qwen?inputs.resolution:0);
  }else sizeSettings(draft,canvas);
  return inputs.prompt;
}
function restoreExtraImage(graph,save,draft){
  const {model,mode,settings,refs}=draft;
  const edit=mode==='edit',klein=model.startsWith('flux2-klein-'),sd=model==='sdxl'||model==='sd1';
  requireValue(save.class_type==='SaveImage'&&(mode==='text'||edit&&(sd||klein)));
  const samples=readLink(graph,save.inputs.images,'VAEDecode').samples;
  const sampler=readLink(graph,samples,klein?'SamplerCustomAdvanced':'KSampler');
  seed(settings,klein?readLink(graph,sampler.noise,'RandomNoise').noise_seed:sampler.seed);
  let positive=sampler.positive;
  if(sd){
    const {ckpt_name}=readLink(graph,sampler.model,'CheckpointLoaderSimple');
    requireValue(typeof ckpt_name==='string'&&/\.safetensors$/i.test(ckpt_name)&&
      !/[:\x00-\x1f]|^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(ckpt_name));
    draft.model='sd-'+encodeURIComponent(ckpt_name);
    const max=model==='sd1'?512:1024;
    if(edit){
      const pixels=readLink(graph,sampler.latent_image,'VAEEncode').pixels;
      const scaled=graph[pixels?.[0]]?.class_type==='ImageScale';
      const resize=readLink(graph,pixels,scaled?'ImageScale':'ImageScaleToTotalPixels');
      refs.push(inputFile(graph,resize.image,'image'));
      requireValue([.35,.65,.85,1].includes(sampler.denoise));
      settings.denoise=sampler.denoise;
      editSettings(draft,scaled?resize:{},0,max);
    }else sizeSettings(draft,readLink(graph,sampler.latent_image,'EmptyLatentImage'),[max]);
  }else if(klein){
    const canvas=readLink(graph,sampler.latent_image,'EmptyFlux2LatentImage');
    positive=readLink(graph,sampler.guider,'CFGGuider').positive;
    if(edit){
      while(graph[positive?.[0]]?.class_type==='ReferenceLatent'){
        requireValue(refs.length<2);
        const ref=readLink(graph,positive,'ReferenceLatent');
        const pixels=readLink(graph,ref.latent,'VAEEncode').pixels;
        refs.unshift(inputFile(graph,readLink(graph,pixels,'ImageScaleToTotalPixels').image,'image'));
        positive=ref.conditioning;
      }
      requireValue(refs.length>0);
      const native=Array.isArray(canvas.width);
      if(native)requireValue(readLink(graph,canvas.width,'GetImageSize')===readLink(graph,canvas.height,'GetImageSize',1));
      editSettings(draft,native?{}:canvas,0,1024);
    }else sizeSettings(draft,canvas,[1024]);
  }else{
    sizeSettings(draft,readLink(graph,sampler.latent_image,'EmptySD3LatentImage'),[1024]);
    if(model==='flux1-schnell'){
      const text=readLink(graph,positive,'CLIPTextEncodeFlux');
      requireValue(text.clip_l===text.t5xxl);
      return text.clip_l;
    }
  }
  return readLink(graph,positive,'CLIPTextEncode').text;
}
function restoreWan(graph,save,draft){
  const {model,mode,settings}=draft;
  const small=model==='wan22-ti2v-5b',fps=small?24:16,frames=mode==='frames';
  requireValue((mode==='text'||frames)&&(small||frames===(model==='wan22-i2v-14b')));
  const output=readLink(graph,save.inputs.video,'CreateVideo');
  requireValue(output.fps===fps&&!output.audio);
  const samples=readLink(graph,output.images,'VAEDecode').samples;
  const sampler=small?readLink(graph,samples,'KSampler'):
    readLink(graph,readLink(graph,samples,'KSamplerAdvanced').latent_image,'KSamplerAdvanced');
  seed(settings,small?sampler.seed:sampler.noise_seed);
  const link=sampler.latent_image;
  const ends=graph[link?.[0]]?.class_type==='WanFirstLastFrameToVideo';
  const type=small?'Wan22ImageToVideoLatent':!frames?'EmptyHunyuanLatentVideo':ends?'WanFirstLastFrameToVideo':'WanImageToVideo';
  const canvas=readLink(graph,link,type,!small&&frames?2:0);
  if(canvas.start_image)draft.first=inputFile(graph,canvas.start_image,'image');
  if(canvas.end_image)draft.last=inputFile(graph,canvas.end_image,'image');
  requireValue(frames===!!(draft.first||draft.last)&&(!draft.last||ends));
  const seconds=(canvas.length-1)/fps;
  requireValue(Number.isInteger(seconds)&&seconds>=1&&seconds<=5);
  Object.assign(settings,{autoDuration:false,seconds,audio:false});
  for(const low of [false,true])for(const ratio of ratios){
    const [a,b]=ratio.split(':').map(Number);
    const pixels=Math.sqrt(low?832*480:1280*704);
    const [w,h]=[a/b,b/a].map(r=>Math.round(Math.sqrt(r)*pixels/32)*32);
    if(w===canvas.width&&h===canvas.height)Object.assign(settings,{draft:low,ratio,autoRatio:false});
  }
  requireValue(settings.ratio);
  return readLink(graph,!small&&frames?canvas.positive:sampler.positive,'CLIPTextEncode').text;
}
function restoreLtx(graph,save,draft){
  const {settings,mode}=draft;
  requireValue(save.class_type==='SaveVideo'&&['text','frames'].includes(mode));
  const read=(link,node,port=0)=>readLink(graph,link,node,port);
  const picture=link=>inputFile(graph,read(read(link,'LTXVPreprocess').image,'ImageScale').image,'image');
  const output=read(save.inputs.video,'CreateVideo');
  requireValue(output.fps===24);
  let latent=read(output.images,'VAEDecodeTiled').samples;
  const both=graph[latent?.[0]]?.class_type==='LTXVCropGuides';
  if(both)latent=read(latent,'LTXVCropGuides',2).latent;
  const av=read(latent,'LTXVSeparateAVLatent');
  if(output.audio)requireValue(read(read(output.audio,'LTXVAudioVAEDecode').samples,'LTXVSeparateAVLatent',1)===av);
  let sampler=read(av.av_latent,'SamplerCustomAdvanced',both?1:0);
  let conditioning=read(sampler.guider,'LTXVDualCFGGuider').positive;
  latent=read(sampler.latent_image,'LTXVConcatAVLatent').video_latent;
  if(both){
    for(const [slot,index] of [['last',-1],['first',0]]){
      const guide=read(latent,'LTXVAddGuide',2);
      requireValue(guide.frame_idx===index&&read(conditioning,'LTXVAddGuide')===guide);
      draft[slot]=picture(guide.image);
      latent=guide.latent;conditioning=guide.positive;
    }
  }else{
    if(mode==='frames')latent=read(latent,'LTXVImgToVideoInplace').latent;
    const firstPass=read(read(latent,'LTXVLatentUpsampler').samples,'LTXVSeparateAVLatent');
    sampler=read(firstPass.av_latent,'SamplerCustomAdvanced');
    latent=read(sampler.latent_image,'LTXVConcatAVLatent').video_latent;
    if(mode==='frames'){
      const start=read(latent,'LTXVImgToVideoInplace');
      draft.first=picture(start.image);
      latent=start.latent;
    }
  }
  requireValue((mode==='frames')===!!draft.first);
  const canvas=read(latent,'EmptyLTXVLatentVideo'),factor=both?1:2;
  const seconds=(canvas.length-1)/24;
  requireValue(Number.isInteger(seconds)&&seconds>=1&&seconds<=20);
  Object.assign(settings,{seconds,autoDuration:false,audio:!!output.audio});
  seed(settings,read(sampler.noise,'RandomNoise').noise_seed);
  for(const low of [false,true])for(const ratio of ratios){
    const [w,h]=ltxSize({ratio,draft:low});
    if(w===factor*canvas.width&&h===factor*canvas.height)Object.assign(settings,{draft:low,ratio,autoRatio:false});
  }
  requireValue(settings.ratio);
  return read(read(conditioning,'LTXVConditioning').positive,'CLIPTextEncode').text;
}
function restoreOmni(graph,inputs,draft){
  requireValue(['match','max'].includes(inputs.ref_image_size));
  draft.settings.detail=inputs.ref_image_size==='max';
  const sounds=new Set(Object.keys(inputs).filter(key=>key.startsWith('ref_video_audios.')));
  for(const type of ['image','video','audio']){
    const links=numbered(inputs,'ref_'+type+'s.ref_'+type+'_',0,limits[type]);
    for(const [i,link] of links.entries()){
      if(type!=='video'){
        draft.refs.push(inputFile(graph,link,type));
        continue;
      }
      const source=readLink(graph,link,'GetVideoComponents');
      const key='ref_video_audios.ref_video_audio_'+i;
      const sound=sounds.delete(key);
      if(sound)requireValue(readLink(graph,inputs[key],'GetVideoComponents',1)===source);
      draft.refs.push({...inputFile(graph,source.video,'video'),sound});
    }
  }
  requireValue(!sounds.size&&draft.refs.length<=12&&draft.refs.some(f=>f.type!=='audio'));
}
function restoreVideo(graph,save,draft){
  const {mode,model,settings,guides}=draft;
  if(model.startsWith('wan22-'))return restoreWan(graph,save,draft);
  if(model==='ltx-2.5')return restoreLtx(graph,save,draft);
  const pika=model==='pika',flash=model==='hyperflow',omni=mode==='omni',frames=mode==='frames';
  requireValue((pika||flash||model==='h3')&&(mode==='text'||frames||omni)&&save.class_type==='SaveVideo');
  const output=readLink(graph,save.inputs.video,'CreateVideo');
  requireValue(output.fps===24);
  const samples=readLink(graph,output.images,'VAEDecode').samples;
  const sampler=readLink(graph,samples,'SamplerCustomAdvanced');
  const guider=readLink(graph,sampler.guider,'BasicGuider');
  const type=omni?'MiniMaxH3ReferenceToVideo':'MiniMaxH3ImageToVideo';
  const inputs=readLink(graph,sampler.latent_image,type,1);
  settings.audio=output.audio!=null;
  if(settings.audio){
    const audio=readLink(graph,output.audio,'VAEDecodeAudio');
    requireValue(readLink(graph,audio.samples,'SamplerCustomAdvanced')===sampler);
  }
  seed(settings,readLink(graph,sampler.noise,'RandomNoise').noise_seed);
  if(flash){
    const schedule=readLink(graph,sampler.sigmas,'HyperFlowSigmas');
    const model=readLink(graph,guider.model,'HyperFlowLoader');
    requireValue(readLink(graph,schedule.model,'HyperFlowLoader')===model&&[4,6,8].includes(schedule.steps));
    requireValue(readLink(graph,sampler.sampler,'KSamplerSelect').sampler_name==='euler');
    settings.flashSteps=schedule.steps;
  }else if(pika){
    readLink(graph,sampler.sigmas,'ManualSigmas');
    readLink(graph,readLink(graph,guider.model,'ModelAttentionBackend').model,'LoraLoaderModelOnly');
  }else{
    const steps=readLink(graph,sampler.sigmas,'BasicScheduler').steps;
    requireValue([16,20,25,50].includes(steps));
    settings.steps=steps;
  }
  sizeSettings(draft,inputs);
  for(let seconds=pika||flash?5:4;seconds<=15;seconds++){
    if(frameCount({seconds})===inputs.length)Object.assign(settings,{seconds,autoDuration:false});
  }
  requireValue(!!settings.seconds);
  if(omni)restoreOmni(graph,inputs,draft);
  if(flash&&omni)requireValue(draft.refs.every(f=>f.type==='image'));
  const occupied=new Set();
  for(const key of ['first','last']){
    const link=inputs[key+'_frame'];
    if(link==null)continue;
    requireValue(frames);
    const scale=readLink(graph,link,'ImageScale');
    requireValue(scale.width===inputs.width&&scale.height===inputs.height&&scale.crop==='center');
    draft[key]=inputFile(graph,scale.image,'image');
    occupied.add(key==='first'?0:inputs.length-1);
  }
  let link=guider.conditioning;
  while(Array.isArray(link)&&graph[link[0]]?.class_type==='MiniMaxH3AddGuide'){
    const guide=readLink(graph,link,'MiniMaxH3AddGuide');
    const index=guide.frame_idx;
    requireValue(!pika&&!flash&&(frames||omni)&&Number.isInteger(index)&&index>=0&&index<inputs.length&&!occupied.has(index));
    requireValue(readLink(graph,guide.latent,type,1)===inputs);
    occupied.add(index);
    guides.push({...inputFile(graph,guide.image,'image'),index});
    link=guide.positive;
  }
  requireValue(readLink(graph,link,type)===inputs);
  requireValue(!frames||draft.first||draft.last||guides.length);
  if(flash&&frames)requireValue(draft.first);
  guides.reverse();
  return inputs.prompt;
}
function displayPrompt(prompt,draft){
  requireValue(typeof prompt==='string'&&prompt.trim()&&!prompt.includes('\0'));
  if(draft.model==='ming'&&draft.mode==='edit'){
    return prompt.replace(/\bimage (\d+)\b/g,(tag,i)=>draft.refs[i-1]?'@Image-'+i:tag);
  }
  if(draft.model.startsWith('flux2-klein-')&&draft.mode==='edit'){
    return prompt.replace(/\bimage(\d+)\b/g,(tag,i)=>draft.refs[i-1]?'@Image-'+i:tag);
  }
  const native=tags(draft),aliases=new Map();
  for(const [file,labels] of displayTags(draft)){
    labels.forEach((label,i)=>aliases.set(native.get(file)[i],label));
  }
  return prompt.replace(/<(?:Picture |Video |Audio |image)\d+>/g,tag=>{
    requireValue(aliases.has(tag));
    return aliases.get(tag);
  });
}

export function legacyDraft(historyEntry,record){
  try{
    const {prompt, status}=historyEntry;
    requireValue(Array.isArray(prompt)&&(!record.id||record.id===prompt[1]));
    requireValue(status?.completed!==false&&status?.status_str!=='error');
    const graph=prompt[2];
    const save=outputNode(historyEntry,record,graph);
    const match=/^H3_Studio\/(h3|pika|hyperflow|ming|ltx25|qwen(?:-turbo)?|wan22-(?:ti2v-5b|[it]2v-14b)|flux1-(?:schnell|dev)(?:-fp8)?|flux2-klein-(?:base-)?[49]b|z-image(?:-turbo)?|sd1|sdxl)-(text|edit|frames|omni)$/.exec(save.inputs.filename_prefix);
    requireValue(match);
    const [,prefix,mode]=match,model=prefix==='ltx25'?'ltx-2.5':prefix,kind=save.class_type==='SaveVideo'?'video':'image';
    requireValue(outputTypes[kind].test(record.file.filename));
    requireValue((!record.kind||record.kind===kind)&&(!record.mode||record.mode===mode));
    const draft={kind,model,mode,prompt:'',settings:{},refs:[],first:null,last:null,guides:[]};
    const text=kind==='image'?restoreImage(graph,save,draft):restoreVideo(graph,save,draft);
    requireValue(!record.model||record.model===draft.model);
    draft.prompt=displayPrompt(text,draft);
    return draft;
  }catch{
    return null;
  }
}

