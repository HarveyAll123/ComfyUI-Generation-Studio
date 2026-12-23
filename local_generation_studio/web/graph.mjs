// All content stays in the user's ComfyUI. Only connected media enter a graph.
export const modes={image:['text','edit'],video:['text','frames','omni']};
export const models={image:['h3','qwen'],video:['h3','pika']};
export const names={image:{h3:'MiniMax H3 Image',qwen:'Qwen Image 2.1'},video:{h3:'MiniMax H3',pika:'Pika H3 Flex'}};
export const types=['image','video','audio'];
export const ratios=['16:9','9:16','1:1','4:3','3:4','3:2','2:3','21:9'];
export const limits={image:9,video:3,audio:3};
export const maxFiles=s=>s.profile?.maxRefs??(s.mode==='omni'?12:s.model==='qwen'?10:16);
export const frameCount=s=>s.profile?.frames?.(s)??Math.ceil((s.seconds*24-5)/17)*17+5;
export const guideMode=s=>s.kind==='video'&&s.model==='h3'&&s.profile?.guides!==false&&['frames','omni'].includes(s.mode);
export const steps=s=>s.profile?.stepCount||(s.kind==='video'?s.model==='pika'?6:s.steps:s.model==='h3'?6:40);
export const template=s=>s.kind==='image'?s.model==='h3'?'h3-image':s.mode==='edit'?'qwen-edit':'qwen-image':s.model+(s.mode==='omni'?'-omni':'-text');
export const soundOut=s=>s.kind==='video'&&s.profile?.audio!==false&&s.audio!==false;
export function dimensions(s){
  if(s.profile?.size)return s.profile.size(s);
  if (s.mode==='edit') return [0,0];
  let [a,b]=s.ratio.split(':').map(Number), r=a/b;
  if(s.kind==='video'){
    // Stay at or below the trained area and respect the 768 px shorter edge.
    const sizes={'16:9':[1344,768],'9:16':[768,1344],'1:1':[768,768],'3:4':[768,1024],'4:3':[1024,768],'3:2':[1152,768],'2:3':[768,1152],'21:9':[1536,672]};
    if(!s.draft)return sizes[s.ratio];
    return sizes[s.ratio].map(x=>Math.round(x*.637/32)*32);
  }
  return [Math.sqrt(r),1/Math.sqrt(r)].map(x=>Math.round(x*s.pixels/32)*32);
}
export function active(s){
  let files=[];
  if(s.mode==='edit'||s.mode==='omni')files.push(...s.refs);
  if(s.mode==='frames')files.push(s.first,s.profile?.last===false?null:s.last);
  if(guideMode(s))files.push(...s.guides);
  return files.filter(Boolean);
}
export function tags(s){
  const tags=new Map(),count={image:0,video:0,audio:0};
  for(const type of types){
    for(const item of s.refs.filter(x=>x.type===type)){
      const i=++count[type];
      const tag=s.profile?.tag==='image'?'image'+i:s.model.startsWith('qwen')?'<image'+i+'>':'<'+({image:'Picture',video:'Video',audio:'Audio'}[type])+' '+i+'>';
      let values=s.profile?.tag==='source'?[]:[tag];
      if(type==='video'&&item.sound)values.push('<Audio '+(++count.audio)+'>');
      tags.set(item,values);
    }
  }
  return tags;
}
export function issue(s,checkPrompt=true){
  if(s.profile?(!s.profile.modes.includes(s.mode)||s.profile.id!==s.model||s.profile.kind!==s.kind):(!modes[s.kind]?.includes(s.mode)||!models[s.kind].includes(s.model)))return 'Open Models to check which files and modes are available.';
  const omni=s.mode==='omni',edit=s.mode==='edit';
  if(edit||omni){
    if(s.refs.length>maxFiles(s))return 'Remove '+(s.refs.length-maxFiles(s))+' file(s) to fit this model.';
    if(edit&&s.refs.some(t=>t.type!=='image'))return 'Edits use images only.';
    if(omni){
      if(s.profile?.audioRefs===false&&s.refs.some(t=>t.type==='audio'||t.sound))return 'This setup has no audio reference support. Remove audio or restore the audio VAE.';
      for(const t of types){
        const items=s.refs.filter(f=>f.type===t);
        if(items.length>limits[t])return 'Use up to '+limits[t]+' '+t+' references.';
        if(t==='image')continue;
        if(items.some(f=>!Number.isFinite(f.duration)||f.duration<1.995||f.duration>15.005))return 'Each '+t+' clip needs to be 2–15 seconds.';
        if(items.reduce((a,x)=>a+x.duration,0)>15.005)return 'Keep all '+t+' clips within 15 seconds combined.';
      }
      if(checkPrompt&&!s.refs.some(t=>t.type!=='audio'))return 'Add at least one picture or video for Omni.';
    }else if(!s.refs.length&&checkPrompt)return 'Choose the picture you want to edit.';
  }
  if(s.kind==='video'){
    if(s.profile?.seconds?!s.profile.seconds.includes(s.seconds):(!Number.isInteger(s.seconds)||s.seconds<(s.model==='h3'?4:5)||s.seconds>15))return 'Select a supported duration.';
    if(s.mode==='frames'&&checkPrompt&&s.profile?.last===false&&!s.first)return 'Add a first frame to continue.';
    if(s.mode==='frames'&&checkPrompt&&!s.first&&!s.last&&!(guideMode(s)&&s.guides.length))return 'Choose a first frame, a last frame or switch to Text.';
    if(guideMode(s)){
      const frames=new Set();
      if(s.mode==='frames'&&s.first)frames.add(0);
      if(s.mode==='frames'&&s.last)frames.add(frameCount(s)-1);
      for(const g of s.guides){
        if(!Number.isInteger(g.index)||g.index<0||g.index>=frameCount(s))return 'Choose a guide frame from 0 to '+(frameCount(s)-1)+'.';
        if(frames.has(g.index))return 'Frame '+g.index+' already has a picture. Choose another frame.';
        frames.add(g.index);
      }
    }
  }
  if(checkPrompt&&!s.prompt.trim())return 'Write a prompt or use an idea from the preview.';
  if(checkPrompt&&!s.random&&(!/^\d{1,15}$/.test(String(s.seed))||!Number.isSafeInteger(Number(s.seed))))return 'Use a fixed seed of 1–15 digits.';
  if(checkPrompt){
    const known=new Set(edit||omni?Array.from(tags(s).values()).flat():[]);
    for(const tag of s.prompt.match(/<(?:Picture |Video |Audio |image)\d+>/g)||[]){
      if(!known.has(tag))return 'Check '+tag+' in your prompt. Click a reference tag to insert its current number.';
    }
  }
  return '';
}
export function createGraph(base,s,seed){
  const warning=issue(s);
  if(warning)throw Error(warning);
  if(s.profile?.build)return s.profile.build(s,seed);
  const g=structuredClone(base);
  const weights=s.profile?.variants?.[s.mode];
  if(weights){
    for(const n of Object.values(g)){
      if(n.class_type==='UNETLoader')n.inputs.unet_name=weights.main;
      if(n.class_type==='CLIPLoader')n.inputs.clip_name=weights.clip;
      if(n.class_type==='VAELoader'&&!n.inputs.vae_name.includes('_audio_'))n.inputs.vae_name=weights.vae;
      if(n.class_type==='LoraLoaderModelOnly')n.inputs.lora_name=weights.adapter;
    }
    if(g[120]&&weights.audioVae)g[120].inputs.vae_name=weights.audioVae;
  }
  let next=1000;
  function add(class_type,inputs){
    const n=String(next++);
    g[n]={class_type,inputs};
    return [n,0];
  }
  function load(item){
    if(!item.path)throw Error('A reference has not finished uploading.');
    if(item.type==='video')return add('LoadVideo',{file:item.path});
    if(item.type==='audio')return add('LoadAudio',{audio:item.path});
    return add('LoadImage',{image:item.path});
  }
  const [width,height]=dimensions(s),prompt=s.prompt.trim();
  const refs=s.refs;
  if(s.kind==='image'){
    const edit=s.mode==='edit',q=s.model.startsWith('qwen');
    const input=g[q?(edit?474:452):32].inputs;
    input.prompt=prompt;
    if(q){
      input.negative_prompt='';
      if(edit)input.resolution=s.editResolution;
      else Object.assign(g[456].inputs,{width,height});
    }else Object.assign(input,{width,height});
    if(edit)refs.forEach((file,i)=>input['images.image_'+(i+Number(q))]=load(file));
    g[q?458:38].inputs.seed=seed;
    if(s.model==='qwen-turbo'){
      const {model,positive,negative,latent_image}=g[458].inputs;
      g[458]={class_type:'SamplerCustomAdvanced',inputs:{
        noise:add('RandomNoise',{noise_seed:seed}),guider:add('CFGGuider',{model,positive,negative,cfg:1}),
        sampler:add('KSamplerSelect',{sampler_name:'euler'}),
        sigmas:add('ManualSigmas',{sigmas:'1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0'}),latent_image}};
    }
    g[q?461:9].inputs.filename_prefix='H3_Studio/'+s.model+'-'+s.mode;
    return g;
  }
  const n=g[136].inputs;
  Object.assign(n,{prompt,width,height,length:frameCount(s)});
  g[129].inputs.noise_seed=seed;
  if(s.model==='h3')g[124].inputs.steps=s.steps;
  if(s.mode==='frames'){
    for(const k of ['first','last'])if(s[k]){
      n[k+'_frame']=add('ImageScale',{image:load(s[k]),width,height,crop:'center',upscale_method:'lanczos'});
    }
  }
  if(s.mode==='omni'){
    n.ref_image_size=s.detail?'max':'match';
    for(const type of types){
      refs.filter(f=>f.type===type).forEach((f,i)=>{
        let ref=load(f);
        if(type==='video'){
          ref=add('GetVideoComponents',{video:ref});
          if(f.sound)n['ref_video_audios.ref_video_audio_'+i]=[ref[0],1];
        }
        n['ref_'+type+'s.ref_'+type+'_'+i]=ref;
      });
    }
  }
  if(guideMode(s)){
    for(const file of [...s.guides].sort((a,b)=>a.index-b.index)){
      g[126].inputs.conditioning=add('MiniMaxH3AddGuide',{
        positive:g[126].inputs.conditioning,vae:n.vae,latent:['136',1],image:load(file),frame_idx:file.index
      });
    }
  }
  // H3 denoises audio jointly with video. Skip audio decoding and muxing for silent exports.
  if(!soundOut(s)){
    delete g[130].inputs.audio;delete g[121];
    if(s.mode!=='omni'||!refs.some(f=>f.type==='audio'||f.sound)){
      delete n.audio_vae;delete g[120];
    }
  }
  g[92].inputs.filename_prefix='H3_Studio/'+s.model+'-'+s.mode;
  return g;
}
