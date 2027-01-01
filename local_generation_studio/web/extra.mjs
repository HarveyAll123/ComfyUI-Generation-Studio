import {editSize,mingCanvas} from './edit-size.mjs?v=5a853429a74b';
// Recipes adapted from ComfyUI's local Ming Image, Z-Image, FLUX.1, FLUX.2 Klein, LTX-2.5 and Wan 2.2 templates.
// Matching means "a recipe is available". Only an actual run can confirm the weights.
function catalog(files, options) {
  const cuda = options.device === 'cuda';
  const canonical = name => name.split(/[\\/]/).at(-1).toLowerCase();
  const all = Object.fromEntries(Object.entries(files).map(([category, names]) => [
    category, (Array.isArray(names) ? names : []).filter(name =>
      typeof name === 'string' && !/[:\0]|^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(name)
    ).sort((a,b) => a.length - b.length || a.localeCompare(b))
  ]));
  const match = (category, labels) => labels.flatMap(stem =>
    (all[category] || []).filter(name => canonical(name) === stem.toLowerCase()+'.safetensors'));
  const choose = (category, labels) => match(category, labels)[0];
  const prefer = (native, compact) => cuda ? [...compact, ...native] : [...native, ...compact];
  function qwen(b) {
    const root = 'qwen_3_'+b+'b', mix = b===4 ? '_mixed' : 'mixed';
    const compact = [root+'_fp8'+mix];
    if (cuda && options.supportsFP4) compact.push(root+'_fp4'+mix);
    return choose('text_encoders', prefer([root], compact));
  }
  return {cuda, match, choose, prefer, qwen};
}

function graphTools() {
  const g = {};
  let seq = 600;
  function node(class_type,inputs) {
    const id=String(++seq);
    g[id]={class_type,inputs};
    return [id,0];
  }
  const port = ([id],n) => [id,n];
  const unet = unet_name => node('UNETLoader',{unet_name,weight_dtype:'default'});
  const clip = (clip_name,type) => node('CLIPLoader',{clip_name,type,device:'default'});
  const vae = vae_name => node('VAELoader',{vae_name});
  const text = (clip,text) => node('CLIPTextEncode',{clip,text});
  const zero = conditioning => node('ConditioningZeroOut',{conditioning});
  const decode = (samples,vae) => node('VAEDecode',{samples,vae});
  const load = item => {
    if (!item?.path) throw Error('Add a source picture for this mode.');
    return node('LoadImage',{image:item.path});
  };
  return {g,node,port,unet,clip,vae,text,zero,decode,load};
}

function imageSize(s) {
  if (s.mode==='edit') return editSize(s).canvas;
  const [w,h] = (s.ratio || '1:1').split(':').map(Number);
  const pixels = Math.min(1024,Number(s.pixels)||1024);
  return [Math.sqrt(w/h),Math.sqrt(h/w)].map(x=>Math.max(32,Math.round(x*pixels/32)*32));
}

function mingSize(s) {
  if (s.mode==='edit') return editSize(s).canvas;
  const [a,b]=(s.ratio||'1:1').split(':').map(Number);
  const scale=Math.min(2048,Number(s.pixels)||1024);
  return mingCanvas(Math.sqrt(a/b)*scale,Math.sqrt(b/a)*scale);
}

// Comfy-Org's Ming Image 0.2 Design templates, with the user prompt passed
// through directly. The separate Qwen prompt enhancer is optional.
function makeMing(recipe,weights,s,seed) {
  const {g,node,unet,clip,vae,text,decode,load}=graphTools();
  const edit=s.mode==='edit',prompt=s.prompt.trim();
  if (edit&&(!s.refs?.length||s.refs.length>recipe.maxRefs||s.refs.some(f=>f.type!=='image')))
    throw Error('Choose one to eight pictures for Ming Image editing.');
  const size=edit?editSize(s):null;
  if (size?.warning) throw Error(size.warning);
  const [width,height]=size?.canvas||recipe.size(s);
  if (![width,height].every(n=>Number.isInteger(n)&&n>=128))
    throw Error('Choose a valid Ming Image canvas.');
  const encoder=clip(weights.encoder,'qwen_image'),decoder=vae(weights.vae);
  let model=unet(weights.model);
  if (recipe.kitchen) model=node('ModelAttentionBackend',{model,attention:'comfy kitchen attention'});
  model=node('ModelSamplingFlux',{model,max_shift:1.15,base_shift:0.5,width,height});
  let conditioning,sampler;
  if (edit) {
    const inputs={clip:encoder,vae:decoder,prompt};
    // The native node resizes subsequent latent references to image_1 and
    // supplies all original images to its vision encoder in numbered order.
    for (const [i,ref] of s.refs.entries()) {
      const image=load(ref);
      inputs['images.image_'+(i+1)]=i===0
        ?node('ImageScale',{image,upscale_method:'lanczos',width,height,crop:'center'})
        :image;
    }
    conditioning=node('TextEncodeMingImageEdit',inputs);
    sampler=node('SamplerLCM',{s_noise:1.02,s_noise_end:1,noise_clip_std:0});
  } else {
    conditioning=text(encoder,prompt);
    sampler=node('KSamplerSelect',{sampler_name:'euler'});
  }
  const samples=node('SamplerCustomAdvanced',{
    noise:node('RandomNoise',{noise_seed:seed}),
    guider:node('BasicGuider',{model,conditioning}),
    sampler,
    sigmas:node('BasicScheduler',{model,scheduler:'simple',steps:recipe.stepCount,denoise:1}),
    latent_image:node('EmptyLatentImage',{width,height,batch_size:1})
  });
  node('SaveImage',{images:decode(samples,decoder),filename_prefix:'H3_Studio/'+recipe.id+'-'+s.mode});
  return g;
}

function makeImage(recipe,weights,s,seed) {
  const {g,node,port,unet,clip,vae,text,zero,decode,load} = graphTools();
  const {family,stepCount} = recipe;
  let [width,height] = recipe.size(s);
  let model,encoder,decoder;
  if (weights.checkpoint) {
    model=node('CheckpointLoaderSimple',{ckpt_name:weights.checkpoint});
    encoder=port(model,1);
    decoder=port(model,2);
  } else {
    model=unet(weights.model);
    decoder=vae(weights.vae);
    encoder = family==='flux1'
      ? node('DualCLIPLoader',{clip_name1:weights.clipL,clip_name2:weights.encoder,type:'flux',device:'default'})
      : clip(weights.encoder,family==='z'?'lumina2':'flux2');
  }
  const prompt=s.prompt.trim();
  let positive = (family==='flux1' && !weights.checkpoint && stepCount===4)
    ? node('CLIPTextEncodeFlux',{clip:encoder,clip_l:prompt,t5xxl:prompt,guidance:3.5})
    : text(encoder,prompt);
  let samples;
  if (family==='klein') {
    const base=stepCount===20;
    let negative=base?text(encoder,''):zero(positive);
    if (s.mode==='edit') {
      if (!s.refs?.length || s.refs.length>recipe.maxRefs) throw Error('Choose one or two pictures for FLUX.2 Klein.');
      for (const [i,ref] of s.refs.entries()) {
        const pixels=node('ImageScaleToTotalPixels',{image:load(ref),upscale_method:'lanczos',megapixels:1,resolution_steps:16});
        if (i===0&&!width) {
          const size=node('GetImageSize',{image:pixels});
          width=size;
          height=port(size,1);
        }
        const latent=node('VAEEncode',{pixels,vae:decoder});
        positive=node('ReferenceLatent',{conditioning:positive,latent});
        negative=node('ReferenceLatent',{conditioning:negative,latent});
      }
    }
    samples=node('SamplerCustomAdvanced',{
      noise:node('RandomNoise',{noise_seed:seed}),
      guider:node('CFGGuider',{model,positive,negative,cfg:base?5:1}),
      sampler:node('KSamplerSelect',{sampler_name:'euler'}),
      sigmas:node('Flux2Scheduler',{steps:stepCount,width,height}),
      latent_image:node('EmptyFlux2LatentImage',{width,height,batch_size:1})
    });
  } else {
    const z=family==='z',base=z && stepCount===25;
    if (z) model=node('ModelSamplingAuraFlow',{model,shift:3});
    samples=node('KSampler',{
      model,seed,steps:stepCount,cfg:base?4:1,sampler_name:z?'res_multistep':'euler',scheduler:'simple',denoise:1,
      positive,negative:base?text(encoder,''):zero(positive),latent_image:node('EmptySD3LatentImage',{width,height,batch_size:1})
    });
  }
  node('SaveImage',{images:decode(samples,decoder),filename_prefix:'H3_Studio/'+recipe.id+'-'+s.mode});
  return g;
}

function wanSize(s) {
  // Multiples of 32 suit both VAEs. Use 1280 by 704, or 832 by 480 for drafts.
  const [a,b]=(s.ratio||'16:9').split(':').map(Number);
  const scale=s.draft?Math.sqrt(832*480):Math.sqrt(1280*704);
  return [Math.sqrt(a/b),Math.sqrt(b/a)].map(r=>Math.max(32,Math.round((scale*r)/32)*32));
}

export function ltxSize(s) {
  // Half-resolution first pass needs 32-pixel alignment in both dimensions.
  const [a,b]=(s.ratio||'16:9').split(':').map(Number);
  const scale=s.draft?Math.sqrt(832*448):Math.sqrt(1344*768);
  return [Math.sqrt(a/b),Math.sqrt(b/a)].map(r=>Math.round(scale*r/64)*64);
}

// ComfyUI video_ltx2_5_t2v / i2v / flf2v. Use the user's prompt directly and
// keep audio in the joint latent even when the final clip should be silent.
function makeLtx(recipe,weights,s,seed) {
  const {g,node,port,unet,clip,vae,text,load}=graphTools();
  if(!recipe.seconds.includes(Number(s.seconds)))throw Error('Choose a supported LTX-2.5 duration.');
  const [width,height]=recipe.size(s),length=recipe.frames(s),fps=recipe.fps;
  const frames=s.mode==='frames',both=frames&&!!s.last;
  const model=unet(weights.model),encoder=clip(weights.encoder,'ltxv');
  const decoder=vae(weights.vae),audio_vae=vae(weights.audioVae);
  const prep=file=>node('LTXVPreprocess',{img_compression:18,image:node('ImageScale',{
    image:load(file),width,height,crop:'center',upscale_method:'lanczos'
  })});
  const first=frames?prep(s.first):null;
  const condition=node('LTXVConditioning',{positive:text(encoder,s.prompt.trim()),
    negative:text(encoder,'pc game, console game, video game, cartoon, childish, ugly'),frame_rate:fps});
  let positive=condition,negative=port(condition,1);
  let samples=node('EmptyLTXVLatentVideo',{width:both?width:width/2,height:both?height:height/2,length,batch_size:1});
  const sound=node('LTXVEmptyLatentAudio',{audio_vae,frames_number:length,frame_rate:fps,batch_size:1});
  const anchor=(latent,strength)=>node('LTXVImgToVideoInplace',{vae:decoder,image:first,latent,strength,bypass:false});
  if(both){
    // The official first/last recipe runs one full-size pass. Both guide
    // latents travel with the conditioning and are removed before decode.
    for(const [image,frame_idx] of [[first,0],[prep(s.last),-1]]){
      const guide=node('LTXVAddGuide',{positive,negative,vae:decoder,latent:samples,image,frame_idx,strength:0.7});
      positive=guide;negative=port(guide,1);samples=port(guide,2);
    }
  }else if(first)samples=anchor(samples,0.7);
  const guider=node('LTXVDualCFGGuider',{model,positive,negative,video_cfg:1,audio_cfg:1});
  const sampler=both?node('SamplerEulerAncestral',{eta:0,s_noise:1}):node('KSamplerSelect',{sampler_name:'euler_ancestral'});
  function sample(video_latent,audio_latent,noise_seed,sigmas){
    const latent_image=node('LTXVConcatAVLatent',{video_latent,audio_latent});
    const out=node('SamplerCustomAdvanced',{noise:node('RandomNoise',{noise_seed}),
      guider,sampler,sigmas:node('ManualSigmas',{sigmas}),latent_image});
    return node('LTXVSeparateAVLatent',{av_latent:port(out,both?1:0)});
  }
  let av=sample(samples,sound,seed,'1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0');
  if(both){
    samples=port(node('LTXVCropGuides',{positive,negative,latent:av}),2);
  }else{
    const upscale_model=node('LatentUpscaleModelLoader',{model_name:weights.upscaler});
    const enlarged=node('LTXVLatentUpsampler',{samples:av,upscale_model,vae:decoder});
    av=sample(first?anchor(enlarged,1):enlarged,port(av,1),42,'0.85, 0.7250, 0.4219, 0.0');
    samples=av;
  }
  const images=node('VAEDecodeTiled',{samples,vae:decoder,tile_size:512,overlap:64,temporal_size:64,temporal_overlap:16});
  const videoInputs={images,fps,bit_depth:8,color_space:'sRGB',chroma_subsampling:'auto',codec:'none'};
  if(recipe.audio&&s.audio!==false)videoInputs.audio=node('LTXVAudioVAEDecode',{samples:port(av,1),audio_vae});
  const video=node('CreateVideo',videoInputs);
  // Studio's metadata recovery accepts only letters, numbers, _ and - in a prefix.
  node('SaveVideo',{video,format:'auto','format.codec':'auto',codec:'auto',filename_prefix:'H3_Studio/ltx25-'+s.mode});
  return g;
}

function makeWan(recipe,weights,s,seed) {
  const {g,node,port,unet,clip,vae,text,decode,load}=graphTools();
  if (!recipe.seconds.includes(Number(s.seconds))) throw Error('Choose a supported Wan duration.');
  const [width,height]=recipe.size(s);
  const shape={width,height,length:recipe.frames(s),batch_size:1};
  const encoder=clip(weights.encoder,'wan'), decoder=vae(weights.vae);
  let positive=text(encoder,s.prompt.trim());
  let negative=text(encoder,'oversaturated, overexposed, frozen motion, blurry details, artifacts, subtitles, watermark, low quality, distorted hands, extra fingers, duplicate limbs, flicker');
  const shifted=(file,shift)=>node('ModelSamplingSD3',{model:unet(file),shift});
  const frames=s.mode==='frames';
  let samples;
  if (weights.model) {
    const latent_image=node('Wan22ImageToVideoLatent',{...shape,vae:decoder,...(frames?{start_image:load(s.first)}:{})});
    samples=node('KSampler',{model:shifted(weights.model,8),seed,steps:20,cfg:5,sampler_name:'uni_pc',scheduler:'simple',denoise:1,positive,negative,latent_image});
  } else {
    const ends=frames && !!s.last;
    let latent_image;
    if (frames) {
      if (!s.first && !s.last) throw Error('Choose a picture for the first or last frame.');
      const av=node(ends?'WanFirstLastFrameToVideo':'WanImageToVideo',{
        ...shape,positive,negative,vae:decoder,...(s.first?{start_image:load(s.first)}:{}),...(ends?{end_image:load(s.last)}:{})
      });
      positive=av;
      negative=port(av,1);
      latent_image=port(av,2);
    } else latent_image=node('EmptyHunyuanLatentVideo',shape);
    // The second expert continues the first sampler's noise trajectory.
    const settings={steps:20,cfg:ends?4:3.5,sampler_name:'euler',scheduler:'simple',positive,negative};
    const high=node('KSamplerAdvanced',{...settings,latent_image,model:shifted(weights.high,ends?8:5),
      add_noise:'enable',noise_seed:seed,start_at_step:0,end_at_step:10,return_with_leftover_noise:'enable'});
    samples=node('KSamplerAdvanced',{...settings,latent_image:high,model:shifted(weights.low,ends?8:5),
      add_noise:'disable',noise_seed:0,start_at_step:10,end_at_step:20,return_with_leftover_noise:'disable'});
  }
  const video=node('CreateVideo',{images:decode(samples,decoder),fps:recipe.fps,bit_depth:8,color_space:'sRGB',chroma_subsampling:'auto',codec:'none'});
  node('SaveVideo',{video,format:'auto','format.codec':'auto',codec:'auto',filename_prefix:'H3_Studio/'+recipe.id+'-'+s.mode});
  return g;
}

export function extraModels(files={},options={}) {
  const {match,choose,prefer,qwen}=catalog(files,options);
  const recipes=[];
  const diffusion=labels=>match('diffusion_models',labels);
  function add(config,candidates,w,needs,builder) {
    if (!candidates.length) return;
    const video=config.kind==='video';
    const recipe={
      kind:'image',modes:['text'],stepCount:20,first:false,last:false,audio:false,maxRefs:0,seconds:[],
      maxPixels:1024,size:video?wanSize:imageSize,...config,
      files:candidates,weights:Object.values(w).filter(Boolean),
      missing:Object.entries(needs).filter(([k])=>!w[k]).map(([,description])=>description)
    };
    if (video) {
      recipe.seconds=config.seconds??[1,2,3,4,5];
      recipe.frames=s=>Number(s.seconds)*recipe.fps+1;
    }
    const make=builder??(video?makeWan:recipe.family==='ming'?makeMing:makeImage);
    const missingWeights=recipe.missing;
    recipe.build=(s,seed)=>{
      if (missingWeights.length) throw Error('Missing '+missingWeights.join(', '));
      if (!recipe.modes.includes(s.mode)) throw Error('Choose a mode supported by '+recipe.name+'.');
      if (!s.prompt?.trim()) throw Error('Write a prompt first.');
      return make(recipe,w,{...s,profile:recipe},seed);
    };
    // Derive the required node list from the same graph builders that queue the job.
    const file={type:'image',path:'example.png',width:1024,height:1024};
    recipe.modeNodes={};
    for(const mode of recipe.modes) {
      const nodes=new Set();
      for(const last of recipe.last?[null,file]:[null]) {
        const sample={mode,profile:recipe,prompt:'Example',refs:[file],first:file,last,seconds:5};
        for (const n of Object.values(make(recipe,w,sample,1))) nodes.add(n.class_type);
      }
      recipe.modeNodes[mode]=[...nodes];
    }
    recipe.nodes=[...new Set(Object.values(recipe.modeNodes).flat())];
    recipes.push(recipe);
  }
  const int8=options.supportsInt8??['cuda','rocm'].includes(options.device);
  const design='ming_image_0.2_design_',ling='ming_image_0.2_ling_mini_2.0_';
  const ming=diffusion((int8?['int8_convrot','bf16']:['bf16','int8_convrot']).map(s=>design+s));
  add({id:'ming',name:'Ming Image 0.2 Design',family:'ming',tag:'ming',stepCount:12,
    modes:['text','edit'],maxRefs:8,maxPixels:2048,size:mingSize,
    kitchen:int8&&['cuda','rocm'].includes(options.device)&&!!options.mingAttention},
    ming,{model:ming[0],vae:choose('vae',['ming_image_vae_bf16']),
      encoder:choose('text_encoders',[ling+'int8_convrot',ling+'w4a8'])},
    {vae:'ming_image_vae_bf16.safetensors',encoder:ling+'int8_convrot.safetensors'});
  const ae=choose('vae',['ae']);
  const q4=qwen(4);
  for (const turbo of [false,true]) {
    const stem=turbo?'z_image_turbo':'z_image';
    const found=diffusion([stem+'_bf16',stem+'_int8_convrot']);
    add({id:turbo?'z-image-turbo':'z-image',name:turbo?'Z-Image Turbo':'Z-Image',family:'z',stepCount:turbo?8:25},
      found,{model:found[0],vae:ae,encoder:q4},{vae:'ae.safetensors',encoder:'qwen_3_4b.safetensors'});
  }
  const t5=choose('text_encoders',prefer(['t5xxl_fp16'],['t5xxl_fp8_e4m3fn_scaled','t5xxl_fp8_e4m3fn']));
  const clipL=choose('text_encoders',['clip_l']);
  for (const flavor of ['dev','schnell']) {
    const id='flux1-'+flavor, name=flavor==='dev'?'FLUX.1 Dev':'FLUX.1 Schnell';
    const info={family:'flux1',stepCount:flavor==='dev'?20:4};
    const found=diffusion([id]);
    add({...info,id,name},found,{model:found[0],vae:ae,encoder:t5,clipL},
      {vae:'ae.safetensors',encoder:'t5xxl_fp16.safetensors',clipL:'clip_l.safetensors'});
    const bundle=match('checkpoints',[id+'-fp8']);
    add({...info,id:id+'-fp8',name:name+' · FP8 checkpoint'},bundle,{checkpoint:bundle[0]},{});
  }
  const fluxVae=choose('vae',['flux2-vae','full_encoder_small_decoder']);
  for (const b of [4,9]) for (const base of [true,false]) {
    const stem='flux-2-klein-'+(base?'base-':'')+b+'b';
    const found=diffusion(prefer([stem,stem+'_bf16'],[stem+'-fp8']));
    add({id:stem.replace('flux-2','flux2'),name:'FLUX.2 Klein '+b+'B'+(base?' Base':''),family:'klein',
      modes:['text','edit'],maxRefs:2,tag:'image',stepCount:base?20:4},
      found,{model:found[0],vae:fluxVae,encoder:b===4?q4:qwen(8)},
      {vae:'flux2-vae.safetensors',encoder:'qwen_3_'+b+'b.safetensors'});
  }
  const ltx=diffusion(['ltx-2.5-22b-distilled-transformer-nvfp4']);
  const ltxParts={
    encoder:['text_encoders','gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot'],
    vae:['vae','ltx-2.5-video-vae-bf16'],
    audioVae:['vae','ltx-2.5-audio-vae-bf16'],
    upscaler:['latent_upscale_models','ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0']
  };
  const ltxWeights={model:ltx[0]},ltxNeeds={};
  for(const [key,[folder,name]] of Object.entries(ltxParts)){
    ltxWeights[key]=choose(folder,[name]);
    ltxNeeds[key]=folder+'/'+name+'.safetensors';
  }
  add({id:'ltx-2.5',name:'LTX-2.5 Distilled NVFP4',kind:'video',family:'ltx',modes:['text','frames'],
    first:true,last:true,requiresFirst:true,audio:options.videoSound!==false,videoRefs:false,audioRefs:false,
    fps:24,seconds:Array.from({length:20},(_,i)=>i+1),stepCount:11,size:ltxSize,nativeDefault:options.vram>=16*1024**3},
    ltx,ltxWeights,ltxNeeds,makeLtx);
  const wanEncoder=choose('text_encoders',prefer(['umt5_xxl_fp16'],['umt5_xxl_fp8_e4m3fn_scaled']));
  const ti=diffusion(['wan2.2_ti2v_5B_fp16']);
  add({id:'wan22-ti2v-5b',name:'Wan 2.2 TI2V 5B',kind:'video',family:'wan',modes:['text','frames'],first:true,fps:24},
    ti,{model:ti[0],encoder:wanEncoder,vae:choose('vae',['wan2.2_vae'])},
    {encoder:'umt5_xxl_fp16.safetensors',vae:'wan2.2_vae.safetensors'});
  for (const mode of ['i2v','t2v']) {
    const frames=mode==='i2v';
    const stem='wan2.2_'+mode+'_';
    function expert(level) {
      const root=stem+level+'_noise_14B_';
      return diffusion(prefer([root+'fp16'],[root+'fp8_scaled']));
    }
    const high=expert('high'),low=expert('low');
    add({id:'wan22-'+mode+'-14b',name:'Wan 2.2 '+mode.toUpperCase()+' 14B',kind:'video',family:'wan',
      modes:frames?['frames']:['text'],first:frames,last:frames,fps:16},
      [...high,...low],{high:high[0],low:low[0],encoder:wanEncoder,vae:choose('vae',['wan_2.1_vae'])},
      {high:stem+'high_noise_14B expert',low:stem+'low_noise_14B expert',encoder:'umt5_xxl_fp16.safetensors',vae:'wan_2.1_vae.safetensors'});
  }
  return recipes;
}
