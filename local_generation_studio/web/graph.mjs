import {promptSeconds} from './prompt-time.mjs?v=1cee71302fbf';
import {limits,referenceAlias,mapMentions,normalizeMentions} from './reference-tags.mjs?v=9840d662627f';
export {limits,referenceAlias,mapMentions,normalizeMentions};
import {ratios,promptRatio,editSize,imagePresets,requestedResolution,supportedResolution,videoDraft} from './edit-size.mjs?v=5a853429a74b';
import {describeReferences} from './descriptions.mjs?v=3d53b599060e';

// All content stays in the user's ComfyUI. Only connected media enter a graph.
export const modes={image:['text','edit'],video:['text','frames','omni']};
export const models={image:['h3','qwen'],video:['h3','pika']};
export const names={image:{h3:'MiniMax H3 Image',qwen:'Qwen Image 2.1'},video:{h3:'MiniMax H3',pika:'Pika H3 Flex'}};
export const types=['image','video','audio'];
export {ratios};
export const maxFiles=s=>s.profile?.maxRefs??(s.mode==='omni'?12:s.model==='qwen'?10:16);
export const frameCount=s=>s.profile?.frames?.(s)??Math.ceil((s.seconds*24-5)/17)*17+5;
export const guideMode=s=>s.kind==='video'&&s.model==='h3'&&s.profile?.guides!==false&&['frames','omni'].includes(s.mode);
export function steps(s){
  if(s.model==='hyperflow')return [4,6,8].includes(s.flashSteps)?s.flashSteps:6;
  if(s.model==='ltx-2.5'&&s.mode==='frames'&&s.last)return 8;
  return s.profile?.stepCount||(s.kind==='video'?s.model==='pika'?6:s.steps??20:s.model==='h3'?6:25);
}
export const template=s=>s.kind==='image'?s.model==='h3'?'h3-image':s.mode==='edit'?'qwen-edit':'qwen-image':(s.model==='hyperflow'?'h3':s.model)+(s.mode==='omni'?'-omni':'-text');
export const soundOut=s=>s.kind==='video'&&s.profile?.audio!==false&&s.audio!==false;
export function dimensions(s){
  if(s.mode==='edit')return editSize(s).canvas;
  if(s.profile?.size)return s.profile.size(s);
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
const logRatio=ratio=>{
  const [w,h]=ratio.split(':').map(Number);
  return Math.log(w/h);
};
const secondWords='one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen'.split(' ');
export function resolveAuto(s){
  const result={ratio:s.ratio,seconds:s.seconds,ratioSource:'Manual',durationSource:'Manual'};
  const video=s.kind==='video',text=s.prompt||'';
  if(!video&&s.mode==='edit'){
    const size=editSize(s);
    return {...result,ratioSource:size.ratioSource,editSuggestion:size.suggestion};
  }
  if(s.autoResolution&&s.profile?.canSetCanvas!==false){
    const request=requestedResolution(text);
    if(video)result.draft=videoDraft(request)??(!!s.compact&&!s.profile?.nativeDefault);
    else{
      const sizes=imagePresets(s.model,s.profile?.maxPixels,s.profile);
      result.pixels=supportedResolution(request??s.profile?.defaultPixels??(s.compact?1024:2048),sizes)??s.pixels;
    }
    result.resolutionSource=request?'Prompt':'Model default';
  }
  if(!s.autoRatio&&!(video&&s.autoDuration))return result;
  const files=active({...s,refs:s.refs??[],guides:s.guides??[]});
  if(s.autoRatio){
    const ratio=promptRatio(text);
    const visual=files.find(f=>f.type!=='audio'&&Number.isFinite(f.width)&&f.width>0&&Number.isFinite(f.height)&&f.height>0);
    if(ratio){
      result.ratio=ratio;
      result.ratioSource='Prompt';
    }else if(visual){
      const target=Math.log(visual.width/visual.height);
      const distance=r=>Math.abs(logRatio(r)-target);
      result.ratio=ratios.reduce((best,r)=>distance(r)<distance(best)?r:best);
      result.ratioSource=visual===s.first?'First frame':visual===s.last?'Last frame':
        s.guides?.includes(visual)?'Guide frame':'Visual reference';
    }else{
      result.ratio=video?'16:9':'1:1';
      result.ratioSource=video?'Video default':'Image default';
    }
  }
  if(!video||!s.autoDuration)return result;
  const allowed=s.profile?.seconds?.length?[...s.profile.seconds].sort((a,b)=>a-b):
    Array.from({length:s.model==='h3'?12:11},(_,i)=>i+(s.model==='h3'?4:5));
  const requested=promptSeconds(text,allowed[0],allowed.at(-1));
  const clips=files.filter(f=>['video','audio'].includes(f.type)&&Number.isFinite(f.duration)&&f.duration>0);
  const longest=clips.reduce((best,f)=>!best||f.duration>best.duration?f:best,null);
  const target=requested??longest?.duration??5;
  result.durationSource=requested?'Prompt':longest?longest.type==='audio'?'Audio reference':'Video reference':'Video default';
  // Temporal compression rounds durations to whole blocks. Use the actual
  // output frames to fit fractional clips without adding a full second.
  const fps=s.profile?.fps||24;
  // A request for a six-second take should never silently turn into a montage.
  if(s.profile?.family==='fastmetal' && target<15 && allowed.at(-1)===15)allowed.pop();
  const candidates=allowed.map(seconds=>({seconds,frames:frameCount({...s,seconds,ratio:result.ratio})}));
  const fit=candidates.find(c=>c.frames>=target*fps-1e-6);
  const chosen=fit||candidates.at(-1);
  result.seconds=chosen.seconds;
  if(!fit)result.durationSource='Model maximum';
  if(guideMode(s)&&s.guides?.length){
    const end=Math.max(...s.guides.map(g=>g.index))+(s.mode==='frames'&&s.last?2:1);
    if(end>chosen.frames){
      const extended=candidates.find(c=>c.frames>=end);
      result.seconds=(extended||candidates.at(-1)).seconds;
      result.durationSource=extended?'Guide frame':'Model maximum';
    }
  }
  return result;
}
// These inputs are wired to named graph slots, not numbered encoder tokens.
// Number only the connected files. A lone last frame is the first attachment.
const roleInputs=s=>s.mode==='frames'||s.mode==='edit'&&s.profile?.tag==='source';
function referenceTags(s,friendly){
  const tags=new Map(),count={image:0,video:0,audio:0};
  const alias=(type,i)=>'@'+({image:'Image',video:'Video',audio:'Audio'}[type])+'-'+i;
  if(roleInputs(s)){
    const slots=s.mode==='frames'
      ?[[s.first,'first frame'],[s.profile?.last===false?null:s.last,'last frame']]
      :[[s.refs[0],'source image']];
    for(const [item,role] of slots){
      if(!item)continue;
      const labels=tags.get(item)||[];
      labels.push(friendly?alias('image',++count.image):'the '+role);
      tags.set(item,labels);
    }
    return tags;
  }
  for(const type of types){
    for(const item of s.refs.filter(x=>x.type===type)){
      const i=++count[type];
      const tag=s.profile?.tag==='ming'?'image '+i:s.profile?.tag==='image'?'image'+i:s.model.startsWith('qwen')?'<image'+i+'>':'<'+({image:'Picture',video:'Video',audio:'Audio'}[type])+' '+i+'>';
      const values=[friendly?alias(type,i):tag];
      if(type==='video'&&item.sound){
        const j=++count.audio;
        values.push(friendly?alias('audio',j):'<Audio '+j+'>');
      }
      tags.set(item,values);
    }
  }
  return tags;
}
export const tags=s=>referenceTags(s,false);
export const displayTags=s=>referenceTags(s,true);
// A file keeps its mentions when the user changes the source, removes a
// different file, or inserts audio before an existing soundtrack.
export function remapMentions(s,previous,replaced,replacement){
  const next=displayTags(s),changes=new Map();
  for(const [file,labels] of previous){
    const current=next.get(file===replaced?replacement:file);
    labels.forEach((tag,i)=>changes.set(tag.toLowerCase(),current?.[i]??'[Missing '+tag.slice(1)+']'));
  }
  return mapMentions(s.prompt,tag=>changes.get(tag.toLowerCase())??tag);
}
function aliasMap(s){
  const map=new Map();
  if(s.mode==='edit'||s.mode==='omni'||s.mode==='frames'){
    const native=tags(s);
    for(const [file,labels] of displayTags(s)){
      if(file.missing)continue;
      labels.forEach((label,i)=>map.set(label.toLowerCase(),native.get(file)[i]));
    }
  }
  return map;
}
const ordinals='first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth'.split(' ');
const orderedRef=new RegExp('\\b('+ordinals.join('|')+'|last|\\d{1,2}(?:st|nd|rd|th))\\s+(photo|picture|image|video|audio|one)(?:\\s+clip)?\\b','gi');
export function referencePlan(s){
  const aliases=aliasMap(s);
  const tagged=new Set(),ordered=new Set();
  // Leave free descriptions and timing instructions in frame prompts intact.
  // Only explicit @Image mentions need to become plain-language roles.
  if(roleInputs(s)){
    const prompt=mapMentions(s.prompt,(label,index)=>{
      const role=aliases.get(label.toLowerCase());
      if(!role)return label;
      tagged.add(label);
      return /\bthe\s+$/i.test(s.prompt.slice(0,index))?role.slice(4):role;
    });
    return {prompt,tagged:[...tagged],ordered:[]};
  }
  const byType=new Map();
  for(const key of aliases.keys()){
    const type=key.split('-')[0].slice(1);
    byType.set(type,(byType.get(type)||0)+1);
  }
  // The encoders receive every attachment. Free descriptions stay with
  // the model, including ambiguous phrases like "one" across media types.
  const prompt=s.prompt.replace(orderedRef,(phrase,order,kind,index)=>{
    order=order.toLowerCase();kind=kind.toLowerCase();
    if(kind==='one'&&byType.size!==1)return phrase;
    if(order==='second'){
      const word=s.prompt.slice(0,index).match(/([\w-]+)\s*$/)?.[1]?.toLowerCase();
      if(/\d$/.test(word)||secondWords.includes(word)||word?.endsWith('-'))return phrase;
    }
    const type=kind==='one'?[...byType.keys()][0]:/photo|picture/.test(kind)?'image':kind;
    const n=order==='last'?byType.get(type):parseInt(order,10)||ordinals.indexOf(order)+1;
    const tag='@'+type[0].toUpperCase()+type.slice(1)+'-'+n;
    if(!aliases.has(tag.toLowerCase()))return phrase;
    ordered.add(tag);
    return aliases.get(tag.toLowerCase());
  });
  const groups=aliases.size?describeReferences(prompt,displayTags(s)):[];
  let annotated=prompt;
  for(let i=groups.length-1;i>=0;i--){
    const {end,labels}=groups[i];
    const native=labels.map(tag=>aliases.get(tag.toLowerCase()));
    annotated=annotated.slice(0,end)+' ('+native.join(', ')+')'+annotated.slice(end);
  }
  const compiled=mapMentions(annotated,label=>{
    const native=aliases.get(label.toLowerCase());
    if(native)tagged.add(label);
    return native??label;
  });
  const plan={prompt:compiled,tagged:[...tagged],ordered:[...ordered]};
  if(groups.length)plan.described=groups;
  return plan;
}
export function issue(s,checkPrompt=true){
  if(s.profile?(!s.profile.modes.includes(s.mode)||s.profile.id!==s.model||s.profile.kind!==s.kind):(!modes[s.kind]?.includes(s.mode)||!models[s.kind].includes(s.model)))return 'Open Models to check which files and modes are available.';
  if(s.profile?.family==='fastmetal'&&s.seconds===15&&checkPrompt){
    const parts=(s.prompt||'').split(/^[ \t]*---[ \t]*\r?$/m);
    if(parts.length>1&&(parts.length!==5||parts.some(x=>!x.trim())))return 'Use one prompt or five shot descriptions separated by --- on its own line.';
  }
  const omni=s.mode==='omni',edit=s.mode==='edit';
  if(checkPrompt&&active(s).some(f=>f.missing))return 'Replace or remove missing attachments before generating.';
  if(edit||omni){
    if(s.refs.length>maxFiles(s))return 'Remove '+(s.refs.length-maxFiles(s))+' file(s) to fit this model.';
    if(edit&&s.refs.some(t=>t.type!=='image'))return 'Edits use images only.';
    if(edit&&checkPrompt){
      const warning=editSize(s).warning;
      if(warning)return warning;
    }
    if(omni){
      if(s.profile?.videoRefs===false&&s.refs.some(t=>t.type!=='image'))return 'HyperFlow references must be images. Use MiniMax H3 or Pika H3 Flex for video or audio references.';
      if(s.profile?.audioRefs===false&&s.refs.some(t=>t.type==='audio'||t.sound))return 'This setup has no audio reference support. Remove audio or restore the audio VAE.';
      for(const t of types){
        const items=s.refs.filter(f=>f.type===t&&!f.missing);
        if(items.length>limits[t])return 'Use up to '+limits[t]+' '+t+' references.';
        if(t==='image')continue;
        if(items.some(f=>!Number.isFinite(f.duration)||f.duration<1.995||f.duration>15.005))return 'Each '+t+' clip needs to be 2–15 seconds.';
        if(items.reduce((a,x)=>a+x.duration,0)>15.005)return 'Keep all '+t+' clips within 15 seconds combined.';
      }
      if(checkPrompt&&!s.refs.some(t=>t.type!=='audio'))return s.profile?.videoRefs===false?'Add at least one reference image.':'Add at least one picture or video for Omni.';
    }else if(!s.refs.length&&checkPrompt)return 'Choose the picture you want to edit.';
  }
  if(s.kind==='video'){
    if(s.profile?.seconds?!s.profile.seconds.includes(s.seconds):(!Number.isInteger(s.seconds)||s.seconds<(s.model==='h3'?4:5)||s.seconds>15))return 'Select a supported duration.';
    if(s.mode==='frames'&&checkPrompt&&(s.profile?.last===false||s.profile?.requiresFirst)&&!s.first)return 'Add a first frame to continue.';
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
    if(/\[Missing (?:Image|Video|Audio)-\d+\]/i.test(s.prompt))return 'Replace the missing reference in your prompt with a current tag or delete it.';
    const aliases=aliasMap(s),known=new Set(aliases.values());
    let missing;
    mapMentions(s.prompt,label=>{
      if(!aliases.has(label.toLowerCase()))missing??=label;
      return label;
    });
    if(missing)return 'Check '+missing+' in your prompt. Click a reference tag to insert its current number.';
    for(const tag of s.prompt.match(/<(?:Picture |Video |Audio |image)\d+>/g)||[]){
      if(!known.has(tag))return 'Check '+tag+' in your prompt. Click a reference tag to insert its current number.';
    }
  }
  return '';
}
export function createGraph(base,s,seed){
  const warning=issue(s);
  if(warning)throw Error(warning);
  // Keep the user's editable prompt in display form, even in saved job state.
  if(s.mode==='edit'||s.mode==='omni'||s.mode==='frames')s={...s,prompt:referencePlan(s).prompt};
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
    const size=edit?editSize(s):null;
    const input=g[q?(edit?474:452):32].inputs;
    input.prompt=prompt;
    if(q){
      input.negative_prompt='';
      if(s.profile?.canSetResolution===false)delete input.resolution;
      else if(edit)input.resolution=size.qwenResolution;
      if(!edit)Object.assign(g[456].inputs,{width,height});
    }else if(s.profile?.canSetCanvas===false){
      delete input.width;
      delete input.height;
    }else Object.assign(input,{width,height});
    if(edit)refs.forEach((file,i)=>{
      let image=load(file);
      // Qwen derives the sampling latent from its first input. Keep that
      // link intact and only reframe the source, never the other references.
      if(q&&i===0&&size.scaleSource)image=add('ImageScale',{image,width,height,crop:'center',upscale_method:'lanczos'});
      input['images.image_'+(i+Number(q))]=image;
    });
    g[q?458:38].inputs.seed=seed;
    if(s.model==='qwen-turbo'){
      const {model,positive,negative,latent_image}=g[458].inputs;
      g[458]={class_type:'SamplerCustomAdvanced',inputs:{
        noise:add('RandomNoise',{noise_seed:seed}),guider:add('CFGGuider',{model,positive,negative,cfg:1}),
        sampler:add('KSamplerSelect',{sampler_name:'euler'}),
        sigmas:add('ManualSigmas',{sigmas:'1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0'}),latent_image}};
    }
    if(s.profile?.tiledDecode){
      const decode=g[q?457:42];
      decode.class_type='VAEDecodeTiled';
      Object.assign(decode.inputs,{tile_size:768,overlap:96,temporal_size:64,temporal_overlap:8});
    }
    g[q?461:9].inputs.filename_prefix='H3_Studio/'+s.model+'-'+s.mode;
    return g;
  }
  const n=g[136].inputs;
  Object.assign(n,{prompt,width,height,length:frameCount(s)});
  g[129].inputs.noise_seed=seed;
  if(s.model==='h3')g[124].inputs.steps=steps(s);
  if(s.model==='hyperflow'){
    if(!weights?.main)throw Error('Select a complete HyperFlow model in Models.');
    // Reuse the H3 media and VAE wiring, with the publisher's own loader,
    // native attention, per-checkpoint schedule, and unguided Euler sampler.
    g[127]={class_type:'HyperFlowLoader',inputs:{unet_name:weights.main}};
    g[124]={class_type:'HyperFlowSigmas',inputs:{model:['127',0],steps:steps(s)}};
    g[123].inputs.sampler_name='euler';
    g[126].inputs.model=['127',0];
    delete g[151];
  }
  if(s.mode==='frames'){
    for(const k of ['first','last'])if(s[k]&&(k==='first'||s.profile?.last!==false)){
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
