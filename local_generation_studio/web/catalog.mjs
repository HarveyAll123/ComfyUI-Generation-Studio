import {appleProfiles} from './apple-engines.mjs?v=9df7ced1c86d';
import {editSize} from './edit-size.mjs?v=5a853429a74b';
import {extraModels} from './extra.mjs?v=fca2d6147c57';

const folders=['diffusion_models','checkpoints','text_encoders','vae','loras','clip_vision','latent_upscale_models'];
const base=x=>x.split(/[\\/]/).pop().toLowerCase();
const short=(x,n=39)=>x.length>n?x.slice(0,n-1)+'…':x;
const uniq=a=>[...new Set(a.filter(Boolean))];
export function deviceInfo(stats,details={}){
  const raw=stats.devices?.[0]||{},machine=details.machine||'',system=stats.system||{};
  const full=[raw.name,system.pytorch_version].join(' ');
  const d=String(raw.type||'other').toLowerCase();
  const device=/rocm|radeon|amd instinct|hip/i.test(full)&&d!=='cpu'?'rocm':
    /mps|metal/.test(d)?'mps':/xpu/.test(d)?'xpu':/cuda/.test(d)?'cuda':
    d==='cpu'?'cpu':/privateuseone|directml|dml/.test(d)?'directml':'other';
  const arm=/arm64|aarch64|snapdragon/i.test(machine+' '+(details.processor||'')),snap=arm&&/^win/i.test(details.platform||system.os);
  const labels={cuda:'NVIDIA CUDA',rocm:'AMD ROCm',xpu:'Intel XPU',cpu:snap?'Windows Arm CPU':'CPU',mps:'Apple Metal',directml:'DirectML',other:raw.type||'Unknown'};
  const name=String(raw.name||'').replace(/^(?:cuda|xpu):\d+\s+/i,'').split(' : ')[0].trim();
  const hardware=name.length>5?name:labels[device];
  const badge=name.match(/RTX [A-Z]*\d{4}(?: Ti)?/i)?.[0]||labels[device];
  return {device,label:labels[device],badge,hardware,ram:system.ram_total||0,vram:raw.vram_total||0,arm,snap,
    supportsFP4:device==='cuda'&&(details.fp4??/RTX (?:50\d\d|PRO [0-9]+ Blackwell)|\bB(?:100|200|300)\b/i.test(name)),
    supportsInt8:details.int8??['cuda','rocm'].includes(device),supportsFP8:details.fp8??device==='cuda',
    comfy:system.comfyui_version,torch:system.pytorch_version};
}
function standardCheckpoint(name,sdxl,id){
  const stepCount=sdxl?28:24;
  return {id,name:short(name.split(/[\\/]/).pop().replace(/\.safetensors$/i,'')),kind:'image',files:[name],weights:[name],family:sdxl?'sdxl':'sd1',
    maxPixels:sdxl?1024:512,modes:['text','edit'],missing:[],stepCount,maxRefs:1,tag:'source',
    nodes:['CheckpointLoaderSimple','CLIPTextEncode','KSampler','VAEDecode','SaveImage','EmptyLatentImage','VAEEncode','ImageScaleToTotalPixels','LoadImage'],
    build(s,seed){
      const edit=s.mode==='edit',g={};
      const node=(id,class_type,inputs)=>{g[id]={class_type,inputs};return [String(id),0]};
      const model=node(1,'CheckpointLoaderSimple',{ckpt_name:name}),clip=['1',1],vae=['1',2];
      const positive=node(2,'CLIPTextEncode',{clip,text:s.prompt.trim()}),negative=node(3,'CLIPTextEncode',{clip,text:''});
      let latent_image;
      if(edit){
        const size=editSize(s);
        const image=node(11,'LoadImage',{image:s.refs[0].path});
        const pixels=size.native
          ?node(10,'ImageScaleToTotalPixels',{image,upscale_method:'lanczos',megapixels:sdxl?1:0.25,resolution_steps:8})
          :node(10,'ImageScale',{image,upscale_method:'lanczos',width:size.canvas[0],height:size.canvas[1],crop:'center'});
        latent_image=node(4,'VAEEncode',{pixels,vae});
      }else{
        const [a,b]=s.ratio.split(':').map(Number),r=a/b;
        const [width,height]=[Math.sqrt(r),1/Math.sqrt(r)].map(x=>Math.max(64,Math.round(x*s.pixels/32)*32));
        latent_image=node(4,'EmptyLatentImage',{width,height,batch_size:1});
      }
      const samples=node(5,'KSampler',{model,positive,negative,latent_image,seed,steps:stepCount,cfg:6,sampler_name:'euler',scheduler:'normal',denoise:edit?s.denoise:1});
      node(9,'SaveImage',{images:node(8,'VAEDecode',{samples,vae}),filename_prefix:'H3_Studio/'+(sdxl?'sdxl':'sd1')+'-'+s.mode});
      return g;
    }};
}
function compatible(names,hw){
  const warnings=[];
  for(const path of names){
    const name=base(path);
    if(/nvfp4|_fp4/.test(name)&&!hw.supportsFP4)warnings.push('NVFP4 is not enabled on this device. Use an INT8 or BF16 alternative.');
    if(/int8_convrot|w[46]a8/.test(name)&&!hw.supportsInt8)warnings.push('This backend may have to convert INT8 weights. Prefer FP16 or BF16 if available.');
    if(/fp8/.test(name)&&!hw.supportsFP8)warnings.push('FP8 may need conversion. Try FP16 or BF16 if loading fails.');
  }
  return uniq(warnings);
}
// Node names alone cannot distinguish older ComfyUI builds that lack the
// sizing inputs. Inspect the schema returned by the existing Models scan.
function inputFields(types,name){
  const info=types?.[name]?.input;
  return info?{...info.required,...info.optional}:null;
}
function hasFields(fields,...names){
  return !fields||names.every(name=>Object.hasOwn(fields,name));
}
function supportsChoice(field,choice){
  const choices=Array.isArray(field?.[0])?field[0]:field?.[1]?.options;
  return !Array.isArray(choices)||choices.includes(choice);
}
export function matchCatalog(source,nodeTypes,stats,details={},types){
  const hw=deviceInfo(stats,details),definitions=details.headers||{},invalid=[];
  const files={};
  for(const f of folders){
    files[f]=(source[f]||[]).filter(path=>{
      if(typeof path!=='string'||/[:\0]|^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path))return false;
      if(definitions[f+'/'+path]==='partial'){invalid.push(path);return false}
      return true;
    }).sort((a,b)=>a.length-b.length||a.localeCompare(b));
  }
  const entries=[],taken=new Set(),has=n=>nodeTypes.has(n);
  const h3Fields=inputFields(types,'MiniMaxH3ImageConditioning');
  const qwenFields=inputFields(types,'TextEncodeQwenImage21');
  const scaleFields=inputFields(types,'ImageScale');
  const canScale=has('ImageScale')&&hasFields(scaleFields,'width','height','crop','image','upscale_method')
    &&supportsChoice(scaleFields?.crop,'center')&&supportsChoice(scaleFields?.upscale_method,'lanczos');
  const missingNodes=a=>a.filter(n=>!has(n)).map(n=>'ComfyUI node '+n);
  const create=(kind,id,name,modes,settings={})=>{
    const p={kind,id,name,modes:[],available:modes,blocked:{},missing:[],weights:[],variants:{},audio:false,guides:false,first:false,last:false,...settings};
    entries.push(p);return p;
  };
  const locate=(category,list)=>{
    const choices=list.map(x=>x+'.safetensors');
    const found=files[category].filter(x=>choices.includes(base(x)));
    if(category==='diffusion_models')found.forEach(f=>taken.add(f));
    return choices.map(x=>found.find(f=>base(f)===x)).find(Boolean);
  };
  const prefer=(full,compact)=>hw.supportsInt8?[...compact,...full]:[...full,...compact];
  const h3encoder=locate('text_encoders',[...(hw.supportsFP4?['qwen3vl_32b_minimax_h3_nvfp4_awq']:[]),...prefer(['qwen3vl_32b_minimax_h3_bf16'],['qwen3vl_32b_minimax_h3_int8_convrot'])]);
  const h3encLabel=hw.supportsInt8?'qwen3vl_32b_minimax_h3_int8_convrot':'qwen3vl_32b_minimax_h3_bf16';
  const encoderMessage=files.text_encoders.some(f=>base(f).includes('minimax_h3_nvfp4'))&&!hw.supportsFP4?' (installed NVFP4 needs a different backend)':'';
  const apply=(p,mode,components,nodes)=>{
    const missing=missingNodes(nodes),bindings={};
    for(const [key,weight,description] of components){
      if(!weight)missing.push(description);else{p.weights.push(weight);bindings[key]=weight}
    }
    if(missing.length)p.blocked[mode]=uniq(missing);else p.modes.push(mode);
    p.variants[mode]=bindings;
  };
  const common=['UNETLoader','CLIPLoader','VAELoader','VAEDecode'];
  // The decoder can run in tiles while ComfyUI streams the larger encoders from RAM.
  const tiledDecode=has('VAEDecodeTiled')&&hw.device==='cuda'&&hw.vram>0&&hw.vram<16*1024**3;
  const photoQuality=tiledDecode&&hw.vram>=11*1024**3&&hw.ram>=48*1024**3;
  const photoNodes=tiledDecode?['UNETLoader','CLIPLoader','VAELoader','VAEDecodeTiled']:common;
  const image=create('image','h3','MiniMax H3 Image',['text','edit'],{stepCount:6,maxPixels:4096,maxRefs:16,tag:'picture',tiledDecode});
  if(photoQuality&&hw.supportsFP4)image.defaultPixels=2048;
  const img=locate('diffusion_models',prefer(['minimax_h3_image_pruned_bf16'],['minimax_h3_image_pruned_int8_convrot',...(hw.supportsFP4?['minimax_h3_image_pruned_nvfp4']:[]),'minimax_h3_image_pruned_w4a8']));
  const imgvae=locate('vae',['minimax_h3_image_vae_fp16']);
  const he=['clip',h3encoder,'text_encoders/'+h3encLabel+'.safetensors'+encoderMessage];
  for(const mode of image.available){
    apply(image,mode,[he,['main',img,'diffusion_models/minimax_h3_image_pruned_'+(hw.supportsInt8?'int8_convrot':'bf16')+'.safetensors'],['vae',imgvae,'vae/minimax_h3_image_vae_fp16.safetensors']],
      [...photoNodes,'SaveImage','ConditioningZeroOut','KSampler','MiniMaxH3ImageConditioning',...(mode==='edit'?['LoadImage']:[])]);
  }
  for(const turbo of [false,true]){
    const stem='qwen_image_2.1'+(turbo?'_turbo':'');
    const formats=tiledDecode&&hw.supportsInt8?['int8_convrot','bf16']:['bf16','int8_convrot'];
    const main=locate('diffusion_models',formats.map(f=>stem+'_'+f));
    if(turbo&&!main)continue;
    const q=create('image',turbo?'qwen-turbo':'qwen','Qwen Image 2.1'+(turbo?' Turbo':''),['text','edit'],{tag:'qwen',maxRefs:10,stepCount:turbo?8:25,maxPixels:2048,tiledDecode});
    if(photoQuality&&!turbo)q.defaultPixels=2048;
    const enc=locate('text_encoders',[...formats,'w4a8'].map(f=>'qwen3vl_8b_'+f));
    const vae=locate('vae',['qwen_image_2.1_vae_bf16']);
    for(const mode of q.available){
      apply(q,mode,[['main',main,'diffusion_models/'+stem+'_'+formats[0]+'.safetensors'],['clip',enc,'text_encoders/qwen3vl_8b_'+formats[0]+'.safetensors'],['vae',vae,'vae/qwen_image_2.1_vae_bf16.safetensors']],
        [...photoNodes,'SaveImageAdvanced','TextEncodeQwenImage21','QwenImage21Cache',mode==='edit'?'LoadImage':'EmptyLatentImage',...(turbo?['SamplerCustomAdvanced','KSamplerSelect','CFGGuider','ManualSigmas','RandomNoise']:['KSampler'])]);
    }
  }
  const vae=locate('vae',prefer(['minimax_h3_video_vae_fp16'],['minimax_h3_video_vae_int8_convrot']));
  const audioVae=locate('vae',['minimax_h3_audio_vae_fp32']);
  for(const pika of [false,true]){
    const audio=!!audioVae&&has('VAEDecodeAudio')&&details.videoSound!==false;
    const p=create('video',pika?'pika':'h3',pika?'Pika H3 Flex':'MiniMax H3',['text','frames','omni'],{
      audio,audioRefs:!!audioVae&&has('LoadAudio'),audioIssue:!audioVae?'vae/minimax_h3_audio_vae_fp32.safetensors':!has('VAEDecodeAudio')?'ComfyUI node VAEDecodeAudio':'audio support in ComfyUI CreateVideo',
      nativeDefault:!pika&&hw.vram>=16*1024**3,
      maxRefs:12,guides:!pika&&has('MiniMaxH3AddGuide'),first:true,last:true,stepCount:pika?6:0,fps:24,seconds:Array.from({length:pika?11:12},(_,i)=>i+(pika?5:4))});
    for(const mode of p.available){
      const omni=mode==='omni',stem=omni?'ref2va':'fl2va',prefix='minimax_h3_'+stem+'_';
      const main=locate('diffusion_models',prefer([prefix+'pruned_bf16',prefix+'bf16'],[prefix+'pruned_int8_convrot',prefix+'pruned_fp8_scaled',prefix+'int8_convrot',prefix+'pruned_w6a8']));
      const inputs=[he,['main',main,'diffusion_models/'+prefix+(hw.supportsInt8?'pruned_int8_convrot':'pruned_bf16')+'.safetensors'],['vae',vae,'vae/minimax_h3_video_vae_fp16.safetensors']];
      if(audioVae)inputs.push(['audioVae',audioVae,'']);
      if(pika){
        const label='pika_h3_flex_'+stem+'_v1_bf16';
        inputs.push(['adapter',locate('loras',[label]),'loras/'+label+'.safetensors']);
      }
      const nodes=[...common,'KSamplerSelect','SamplerCustomAdvanced','BasicGuider','RandomNoise','CreateVideo','SaveVideo','ModelAttentionBackend',
        ...(pika?['LoraLoaderModelOnly','ManualSigmas']:['BasicScheduler']),...(omni?['MiniMaxH3ReferenceToVideo','LoadImage','LoadVideo','GetVideoComponents']:['MiniMaxH3ImageToVideo']),...(mode==='frames'?['LoadImage','ImageScale']:[])];
      apply(p,mode,inputs,nodes);
    }
  }
  // HyperFlow publishes distinct compressed transformers. Loading them as
  // normal MiniMax weights or stacking Pika on top would use the wrong model.
  const flashName=mode=>'minimax_h3_'+(mode==='omni'?'ref2va':'fl2va')+'_hyperflow_flash_14b-int8_convrot';
  if(files.diffusion_models.some(path=>['text','omni'].some(m=>base(path)===flashName(m)+'.safetensors'))){
    const decoder=locate('vae',['minimax_h3_video_vae_fp16','minimax_h3_video_vae_int8_convrot']);
    const audio=!!audioVae&&has('VAEDecodeAudio')&&details.videoSound!==false;
    const flash=create('video','hyperflow','HyperFlow H3 Flash',['text','frames','omni'],{
      family:'hyperflow',stepCount:6,stepOptions:[4,6,8],fps:24,seconds:Array.from({length:11},(_,i)=>i+5),
      maxRefs:9,videoRefs:false,audioRefs:false,first:true,last:true,requiresFirst:true,
      audio,audioIssue:!audioVae?'vae/minimax_h3_audio_vae_fp32.safetensors':!has('VAEDecodeAudio')?'ComfyUI node VAEDecodeAudio':'audio support in ComfyUI CreateVideo'});
    const loader=inputFields(types,'HyperFlowLoader');
    for(const mode of flash.available){
      const stem=flashName(mode),main=locate('diffusion_models',[stem]);
      const ready=main&&supportsChoice(loader?.unet_name,main);
      const components=[he,['main',ready?main:null,main?'Refresh HyperFlow Loader or restart ComfyUI':'diffusion_models/'+stem+'.safetensors'],
        ['vae',decoder,'vae/minimax_h3_video_vae_fp16.safetensors']];
      if(audioVae)components.push(['audioVae',audioVae,'']);
      apply(flash,mode,components,['HyperFlowLoader','HyperFlowSigmas','CLIPLoader','VAELoader','VAEDecode',
        'KSamplerSelect','SamplerCustomAdvanced','BasicGuider','RandomNoise','CreateVideo','SaveVideo',
        ...(mode==='omni'?['MiniMaxH3ReferenceToVideo','LoadImage']:['MiniMaxH3ImageToVideo']),
        ...(mode==='frames'?['LoadImage','ImageScale']:[])]);
    }
  }
  const extra=extraModels(files,{...hw,videoSound:details.videoSound!==false&&has('LTXVAudioVAEDecode'),mingAttention:has('ModelAttentionBackend')&&
    supportsChoice(inputFields(types,'ModelAttentionBackend')?.attention,'comfy kitchen attention')});
  for(const name of files.checkpoints){
    if(/(?:^|[\\/])stable[-_]audio[-_]/i.test(name)){taken.add(name);continue}
    const family=definitions['checkpoints/'+name];
    if(['sdxl','sd1'].includes(family))extra.push(standardCheckpoint(name,family==='sdxl','sd-'+encodeURIComponent(name)));
  }
  for(const p of extra){
    p.files.forEach(name=>taken.add(name));p.available=p.modes.slice();p.blocked={};
    p.modes=p.available.filter(mode=>{
      const missing=uniq([...p.missing,...missingNodes(p.modeNodes?.[mode]??p.nodes)]);
      if(p.id==='ming'&&mode==='edit'){
        if(!canScale)missing.push('Ming edits require ImageScale with Lanczos resizing.');
        if(!hasFields(inputFields(types,'TextEncodeMingImageEdit'),'clip','vae','prompt','images'))
          missing.push('Update ComfyUI for Ming image references.');
      }
      if(missing.length)p.blocked[mode]=missing;
      return !missing.length;
    });
    entries.push(p);
  }
  for(const p of entries){
    if(p.kind==='image'){
      if(p.id==='h3')p.canSetCanvas=hasFields(h3Fields,'width','height');
      if(p.tag==='qwen')p.canSetResolution=hasFields(qwenFields,'resolution');
      const fields=p.id==='h3'?h3Fields:p.tag==='qwen'?qwenFields:null;
      if(p.modes.includes('edit')&&!hasFields(fields,'images')){
        p.modes=p.modes.filter(mode=>mode!=='edit');
        p.blocked.edit=['This ComfyUI node cannot accept image references.'];
      }
      if(p.modes.includes('edit'))p.canScale=canScale;
    }
    p.weights=uniq(p.weights);p.missing=uniq(Object.values(p.blocked).flat());
    p.warnings=compatible(p.weights,hw);
    if(!p.build&&p.kind==='video'&&!p.audio)p.warnings.push('Sound unavailable. Add '+p.audioIssue+'.');
    if(p.weights.some(v=>/nvfp4|_fp4/.test(base(v)))&&!hw.supportsFP4){
      p.missing.push('A supported encoder for '+hw.label);p.modes=[];
    }
  }
  if(hw.device==='mps')appleProfiles(entries,details,has,editSize);
  const unknown=[...files.checkpoints,...files.diffusion_models].filter(f=>!taken.has(f));
  const ready=entries.filter(e=>e.modes.length);
  const packages=details.packages||{checked:false,missing:(stats.system?.comfy_package_versions||[]).filter(x=>!x.installed).map(x=>x.name),old:[]};
  return {entries,ready,unknown,invalid,hw,packages,files,details};
}
const get=async url=>{
  const r=await fetch('/api/'+url,{cache:'no-store',signal:AbortSignal.timeout(18000)});
  if(!r.ok)throw Error('ComfyUI could not read '+url+' ('+r.status+').');
  return r.json();
};
export async function inspectFiles(){
  const records=await Promise.all(folders.map(async f=>[f,await get('models/'+f)]));
  return Object.fromEntries(records);
}
export async function scan(files){
  const [source,stats,types,details]=await Promise.all([files||inspectFiles(),get('system_stats'),get('object_info'),get('generation-studio/capabilities').catch(()=>({}))]);
  const video=types.CreateVideo?.input;
  if(video)details.videoSound=!!(video.optional?.audio||video.required?.audio);
  return matchCatalog(source,new Set(Object.keys(types)),stats,details,types);
}
