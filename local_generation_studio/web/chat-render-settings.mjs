import {timingRequest,promptSeconds,durationLimit} from './prompt-time.mjs?v=1cee71302fbf';
import {limits,mapMentions,normalizeMentions} from './graph.mjs?v=b70cf29b3396';
import {promptRatio,ratios,requestedResolution,supportedResolution,videoDraft,imagePresets,editPresets} from './edit-size.mjs?v=5a853429a74b';
import {hyperFlowName,ltxName,isMingRequest,outputRequest,modelAlternatives} from './chat-intent.mjs?v=22b1f71a996e';

// Use only durations the selected workflow supports. Prefer the fewest
// clips, filling earlier ones first while leaving a valid final clip.
// E.g. 16s on a 5–15s model becomes 11 + 5, with no excess to trim.
const maxParts=120;
export function splitDuration(total,allowedSeconds){
  const options=[...new Set(allowedSeconds||[])].filter(n=>Number.isSafeInteger(n)&&n>0).sort((a,b)=>b-a);
  if(!Number.isSafeInteger(total)||total<1||!options.length)throw Error('Choose a supported duration in whole seconds.');
  if(total>maxParts*options[0])throw Error('This request needs more than '+maxParts+' parts. Split it into shorter sections.');
  if(options.includes(total))return [total];
  // Sparse duration lists also work, including cases where greedy splitting fails.
  const count=new Uint8Array(total+1).fill(maxParts+1);
  count[0]=0;
  for(let t=1;t<=total;t++){
    for(const n of options)if(n<=t&&count[t-n]<count[t])count[t]=count[t-n]+1;
  }
  if(count[total]>maxParts)throw Error('This model cannot render '+total+'s exactly. Choose another duration.');
  const parts=[];
  for(let t=total;t>0;){
    const n=options.find(x=>x<=t&&count[t-x]===count[t]-1);
    parts.push(n);t-=n;
  }
  return parts;
}

// Read settings from the user's request, never from the generated prompt,
// filenames, previous editor contents or a model-supplied workflow.
const normalized=text=>String(text).toLowerCase().replace(/[._·*-]+/g,' ').replace(/\s+/g,' ').trim();
// A request for Studio to choose a model isn't an unknown model name.
// Accept only a bounded list of qualifiers. Keep "using the X model"
// and "model: X" errors for names outside that list.
const autoModel=/\b(?:(?:using|use|via|with|choose|pick|pakai|gunakan|dengan) (?:the |a |an |your )?|model\s*[:=]\s*(?:the )?)((?:(?:and|but|a|the|or|most|for|installed|available|supported|compatible|optimized|optimised|suitable|local|best|quality|highest|high|top|rated|fastest|fast|quickest|quick|balanced|recommended|default|auto|automatic|image|editing|edit|video|omni|audio|sound|generation|ai|terbaik|tercepat|dan|gambar|suara|&)\s+){1,12})model\b(?! train\b)/g;
function preferences(text){
  const words=normalized(text).replace(/, */g,' ');
  const fast=/\b(?:fastest|quickest|fast|quick|speed|tercepat)\b/;
  const quality=/\b(?:best|highest|high quality|top rated|terbaik)\b/;
  const labels=[...words.matchAll(autoModel)].map(m=>m[1]).join(' ');
  const speed=fast.test(labels)||/\b(?:fast|quick|fastest|quickest) (?:and|but|&) (?:high quality|highest quality|best)\b|\b(?:high quality|highest quality|best) (?:and|but|&) (?:fast|quick|fastest|quickest)\b/.test(words)||/\b(?:fastest|quickest|fast|quick) (?:available |compatible )?(?:image |video |audio )?model\b|\b(?:for speed|prioriti[sz]e speed|as fast as possible|model tercepat)\b/.test(words);
  const detail=quality.test(labels)||/\b(?:(?:best|highest|high|max(?:imum)?) quality|best (?:image |video |audio )?model|model terbaik)\b/.test(words);
  return {speed,detail};
}
export function videoDescription(id,mode,settings={}){
  if(id==='ltx-2.5')return 'LTX-2.5 Distilled generates motion and sound from text or first and last frames.';
  if(id==='hyperflow')return (settings.flashSteps||6)+' steps. A compact H3 model for quick iterations with text or still images.';
  if(id==='pika')return mode==='omni'?'6 steps. An H3 adapter for combining visual references, including video.':
    '6 steps. An adapter that speeds up the standard H3 workflow.';
  if(id==='h3')return (settings.steps?settings.steps+' steps. ':'')+'The full H3 workflow. More sampling steps give you finer control and usually take longer.';
  return 'Supports this video request on your computer.';
}

// Use the same validator as submission. The model list alone cannot tell us
// whether a profile can accept these references or deliver the requested time.
export function videoComparison(question,items,models){
  const clean=outputRequest(question);
  const {speed,detail}=preferences(clean);
  if(!speed||!detail||requestedModels(clean,models).length)return;
  const spec={kind:'video',question,items,models};
  const best=planRender(spec);
  const options=[];
  for(const {id,name,kind} of models){
    if(kind!=='video'||options.some(x=>x.id===id))continue;
    let plan;
    try{plan=planRender({...spec,modelOverride:id})}catch{continue}
    const parts=plan.parts?.length;
    const description=videoDescription(id,plan.mode,{...plan.settings,flashSteps:plan.flashSteps});
    options.push({id,name:name||id,description:parts?parts+' clips. '+description:description});
  }
  if(options.length<2)return;
  const rank=id=>id===best.model?0:id==='hyperflow'?1:id==='pika'?2:3;
  options.sort((a,b)=>rank(a.id)-rank(b.id));
  return {mode:best.mode,seconds:best.totalSeconds||best.seconds,options};
}

function imageSizes(p,mode){
  const sizes=mode==='edit'?p.editSizes:p.sizes;
  if(sizes)return sizes;
  // Some older local profiles publish only the upper bound.
  return mode==='edit'?editPresets({model:p.id,profile:p}):imagePresets(p.id,p.maxPixels,p);
}

// A heuristic, not a benchmark. Only compare fully compatible candidates.
// Prefer fewer sampling steps for speed and a larger supported canvas
// for detail. Tie-break using the editor preference and catalogue order.
function preferredProfile(compatible,mode,preferredModel,preferences){
  const {speed,detail}=preferences;
  const preferred=compatible.find(p=>p.id===preferredModel)||compatible[0];
  if(!preferred||(!speed&&!detail))return preferred;
  const speedSteps=p=>{
    if(p.kind==='video'&&p.id==='hyperflow')return detail?6:4;
    if(p.kind==='video'&&p.id==='h3')return detail?20:16;
    return p.stepCount||({h3:6,pika:6,ming:12,qwen:25,'qwen-turbo':8,
      'stable-audio-3':8,'stable-audio-3-base':50,'stable-audio-open':50})[p.id]||Infinity;
  };
  const size=p=>Math.max(0,...imageSizes(p,mode));
  const compare=(a,b)=>{
    if(detail&&a.kind==='image'&&size(a)!==size(b))return size(b)-size(a);
    if(speed&&speedSteps(a)!==speedSteps(b))return speedSteps(a)-speedSteps(b);
    if(detail&&a.kind==='video')return Number(b.id==='h3')-Number(a.id==='h3');
    return 0;
  };
  return compatible.reduce((best,p)=>compare(p,best)<0?p:best,preferred);
}

export function namedModel(text,models=[]){
  const ids=requestedModels(outputRequest(text),models);
  return ids.find(id=>models.some(p=>p.id===id&&p.modes?.length))||ids[0];
}
function requestedModels(text,models){
  const alternatives=modelAlternatives(text);
  if(!alternatives.length){
    const id=requestedModel(text,models);
    return id?[id]:[];
  }
  // Validate the full brief too, including versions outside a short alias.
  // Only the explicitly offered alternatives can be used as fallbacks.
  const ids=alternatives.map(m=>requestedModel(m[0],models));
  const first=alternatives[0],last=alternatives.at(-1);
  const check=text.slice(0,first.index)+last[0]+text.slice(last.index+last[0].length);
  requestedModel(check,models);
  return [...new Set(ids)];
}
function requestedModel(text,models){
  const raw=text.toLowerCase().replace(/\b0_2\b|0_2(?=_)/g,'0.2').replace(/[_·*-]+/g,' ').replace(/\s+/g,' ');
  // A combined family and adapter name describes one workflow.
  const words=normalized(raw).replace(/\bpika mini ?max h *3(?: flex)?\b|\bmini ?max h *3 pika(?: h *3)?(?: flex)?\b/g,'pika h3');
  const unknown=()=>Error('I couldn’t match that model. Check Models and use the full name of an installed model.');
  // Do not silently reinterpret a different release as its installed sibling.
  if(/\b(?:pika|mini ?max|hyper ?flow) *h *(?!3(?:\b|flex|flash)(?!\.\d))\d+/.test(raw))throw unknown();
  if(/\b(?:pika|mini ?max|hyper ?flow) *\d+\.\d+\b(?! *(?:s|secs?|seconds?|detik|m|mins?|minutes?|menit)\b)/.test(raw))throw unknown();
  const version=raw.match(/\b(qwen(?: ?image)?|ming(?: ?image)?(?: ?design)?|stable ?audio(?: open)?) *v?(\d+(?:\.\d+)?)\b(?![.]\d|\s*[:x×]|\s*(?:s|secs?|seconds?|detik|m|mins?|minutes?|menit)\b)/);
  if(version&&version[2]!==(/^ming/.test(version[1])?'0.2':/^qwen/.test(version[1])?'2.1':/open/.test(version[1])?'1.0':'3'))throw unknown();
  if(/\bming ?image(?: *v?0\.2)? (?:base|turbo|pro)\b/.test(raw))throw unknown();
  const choices=[];
  if(hyperFlowName.test(words))choices.push('hyperflow');
  if(ltxName.test(text.toLowerCase()))choices.push('ltx-2.5');
  if(isMingRequest(raw))choices.push('ming');
  if(/\bpika *(?:h *3(?: *flex)?|flex|model|video)\b|\b(?:mini ?max)?h *3 *flex\b|\b(?:use|using|with|via|on|in|for|model|pakai|gunakan|dengan)[:=]? *(?:the )?pika\b/.test(words)||
    /^pika\b|\bpika(?:\s+\d+|\s*$)/.test(words)&&!/\b(?:a|the) pika\b/.test(words))choices.push('pika');
  if(/\bmini ?max\b(?! *h *3 *(?:flash|flex)\b)|\bmini ?maxh *3\b(?! *(?:flash|flex)\b)/.test(words))choices.push('h3');
  if(/\bqwen(?: ?image)?(?: *2 1)?\b/.test(words))choices.push(/\bqwen(?: ?image)?(?: *2 1)? turbo\b/.test(words)?'qwen-turbo':'qwen');
  if(/\bstable ?audio(?:3)?\b/.test(words)){
    choices.push(/\bstable ?audio open\b/.test(words)?'stable-audio-open':
      /\bstable ?audio(?: *3)?(?: medium)? base\b/.test(words)?'stable-audio-3-base':'stable-audio-3');
  }
  if(/\bz ?image\b/.test(words))choices.push(/\bz ?image turbo\b/.test(words)?'z-image-turbo':'z-image');
  if(choices.length>1)throw Error('Choose just one generation model per message.');
  if(choices.length)return choices[0];

  // Allow additional installed recipes by their complete display name or ID.
  const padded=' '+words.replace(/[,:;!?"'()]/g,' ')+' ';
  const match=models.flatMap(p=>[p.name,p.id].filter(x=>x&&!['h3','pika','ming'].includes(x)).map(name=>({id:p.id,name:normalized(name)})))
    .filter(x=>padded.includes(' '+x.name+' ')).sort((a,b)=>b.name.length-a.name.length)[0];
  if(match)return match.id;
  if(/\bh *3\b/.test(words))return 'h3';
  const rest=words.replace(/, */g,' ').replace(autoModel,' ').replace(/\bmodel\s*[:=]\s*(?:best|fastest|default|auto|recommended)\b(?! \w)/g,' ');
  if(/\bmodel\s*[:=]|\b(?:use|using|via|pakai|gunakan) (?:the |a )?(?!default\b)(?:[\w ]{1,70} )?model\b(?! train\b)/.test(rest))throw unknown();
  if(/\b(?:use|using|via|with|for|pakai|gunakan|dengan) (?:sora|veo|kling|midjourney|dall e|flux|wan|sdxl|stable diffusion|runway|hailuo|suno|udio|ltx|hunyuan|seedance)\b/.test(words))throw unknown();
}

export const duration=text=>timingRequest(text).seconds;

function aspect(text){
  const clean=text.replace(/\b(?:at|around|by|jam|pukul)\s+\d{1,2}:[0-5]\d\b/gi,'');
  for(const [,w,h] of clean.matchAll(/\b(\d{1,2})\s*[:x×]\s*(\d{1,2})\b/gi)){
    if(!ratios.includes(w+':'+h)&&(!h.startsWith('0')||/\b(?:ratio|aspect|rasio)\b/i.test(clean)))
      throw Error('Choose a supported aspect ratio such as 16:9, 9:16 or 1:1.');
  }
  return promptRatio(clean);
}

const frameRequest=/\b(?:from (?:this|the attached) frame\b|(?:first|last|start|end|opening|closing)[ -]frames?|frames? mode|mode frames?|frame (?:awal|akhir|pertama|terakhir))\b/i;
function inputMode(kind,text,items,describedAudio,override){
  if(override){
    const modes={audio:['text'],image:['text','edit'],video:['text','frames','omni']};
    if(!modes[kind].includes(override))throw Error('Choose a compatible draft mode.');
    // A deliberate prompt-only handoff drops all files and their tag requirements.
    if(override==='text')return 'text';
    if(override==='edit'&&!items.length)throw Error('Attach an image to edit.');
  }
  if(/\[Missing (Image|Video|Audio)-\d+\]/i.test(text))throw Error('Replace or remove the missing Chat tag before generating.');
  const counts={image:0,video:0,audio:0};
  for(const item of items){
    if(item?.missing||!Object.hasOwn(counts,item?.type))throw Error('Replace the missing or unsupported file in Chat.');
    counts[item.type]++;
  }
  mapMentions(text,tag=>{
    const [type,index]=tag.slice(1).toLowerCase().split('-');
    // Removing a file doesn't necessarily renumber the surviving Chat tags.
    const group=items.filter(item=>item.type===type);
    const found=group.every(item=>item.tag)?group.some(item=>normalizeMentions(item.tag)===tag):+index<=counts[type];
    if(!+index||!found)throw Error('Attach '+tag+' in Chat or remove its tag before generating.');
    return tag;
  });
  if(kind==='audio'){
    if(items.length&&!describedAudio)throw Error('Audio generation uses text only. Choose a model that can analyze these files, or remove them and describe the sound.');
    return 'text';
  }
  if(kind==='image'){
    if(counts.image!==items.length)throw Error('Image edits need image files only. Remove video and audio from Chat first.');
    if(!items.length&&/\b(?:edit (?:an? |the |my |these |those |this |attached |source )*(?:images?|photos?|pictures?|this|these|them|it|files?|gambar|foto)|image[ -]to[ -]image|image edit|edit mode)\b/i.test(text))
      throw Error('Attach an image to edit.');
    return items.length?'edit':'text';
  }
  const frames=override?override==='frames':frameRequest.test(text);
  const omni=override?override==='omni':/\bomni\b/i.test(text);
  if(frames&&omni)throw Error('Choose either Omni references or first and last frames.');
  if(frames){
    if(!items.length||items.length>2||counts.image!==items.length)throw Error('Attach the first frame and optionally a last frame, both as images.');
    if(items.length===1&&/\b(?:(?:last|end|closing)[ -]frames?|frame (?:akhir|terakhir))\b/i.test(text))
      throw Error('Attach a first frame too, or use the Video editor for a last frame alone.');
    if(items.length===2){
      const [first,last]=items.map((item,i)=>item.tag?normalizeMentions(item.tag):'@Image-'+(i+1));
      mapMentions(text,(tag,i,raw)=>{
        const role=text.slice(i+raw.length).match(/^\s+(?:as\s+)?(?:the |a )?(first|start|last|end)\s+frame\b/i);
        if(role&&tag!==(/^(first|start)$/i.test(role[1])?first:last))
          throw Error('Attach the first frame as '+first+' and the last frame as '+last+'.');
        return tag;
      });
    }
    return 'frames';
  }
  if(!items.length&&!omni)return 'text';
  if(!counts.image&&!counts.video)throw Error('Attach at least one image or video for Omni.');
  for(const type of Object.keys(counts)){
    if(counts[type]>limits[type])throw Error('Use up to '+limits[type]+' '+type+' references for Omni.');
  }
  return 'omni';
}

function outputSound(text){
  if(/\b(?:(?:no|without|tanpa) (?:any )?(?:audio|sound|suara)|silent video|muted video|audio off)\b/i.test(text))return false;
  if(/\b(?:(?:with|include|add|dengan) (?:audio|sound|suara)|audio on)\b/i.test(text))return true;
}

function textSteps(text){
  const match=text.match(/\b(?:at|with|using|use|set|in|quality|pakai|gunakan)\s+(\d+)[ -]steps?\b|\b(\d+)[ -]steps?\s+(?:sampling|sampler|hyper[ -]?flow|mode|quality)\b|\b(?:sampling\s+)?steps\s*[:=]\s*(\d+)\b/i);
  if(!match)return;
  const count=Number(match[1]??match[2]??match[3]);
  if(![4,6,8].includes(count))throw Error('Choose 4, 6 or 8 sampling steps for HyperFlow H3 Flash.');
  return count;
}

// For a revision or "make it with ..." only carry settings from the
// previous user brief. Never parse a model's suggested scene or timecodes.
export function followupBrief(question,previous,kind,models=[]){
  question=outputRequest(question);
  previous=outputRequest(previous);
  const fields=[question];
  const preference=preferences(question);
  if(!requestedModels(question,models).length&&!preference.speed&&!preference.detail){
    const ids=requestedModels(previous,models);
    if(ids.length){
      const known={pika:'Pika H3 Flex',h3:'MiniMax H3',hyperflow:'HyperFlow H3 Flash',
        qwen:'Qwen Image 2.1','qwen-turbo':'Qwen Image 2.1 Turbo',ming:'Ming Image 0.2 Design',
        'stable-audio-3':'Stable Audio 3','stable-audio-3-base':'Stable Audio 3 Base','stable-audio-open':'Stable Audio Open'};
      const names=ids.map(id=>Object.hasOwn(known,id)?known[id]:models.find(m=>m.id===id&&m.kind===kind)?.name||id);
      fields.push('using '+names.join(' or '));
    }else{
      const {speed,detail}=preferences(previous);
      if(speed||detail)fields.push('using the '+(detail?'best ':'')+(speed?'fastest ':'')+'model');
    }
  }
  // A cue such as “fade at 5s” in an edit does not replace the total.
  if(kind!=='image'&&timingRequest(question,false,true).seconds==null&&!durationLimit(question,'min','max')){
    const {seconds,count}=timingRequest(previous);
    if(seconds)fields.push(count>1?count+' scenes of '+seconds/count+'s each':'duration '+seconds+'s');
    else fields.push(durationLimit(previous,'minimum duration','maximum duration'));
  }
  if(kind!=='audio'&&!aspect(question))fields.push(aspect(previous));
  if(kind!=='audio'&&!requestedResolution(question)){
    const res=requestedResolution(previous);
    if(res)fields.push(typeof res==='number'?Math.round(res)+' px':res+' resolution');
  }
  if(kind==='video'){
    if(!frameRequest.test(question)&&!/\bomni\b/i.test(question)){
      if(frameRequest.test(previous))fields.push('frames mode');
      else if(/\bomni\b/i.test(previous))fields.push('omni');
    }
    if(outputSound(question)===undefined&&outputSound(previous)!==undefined)
      fields.push(outputSound(previous)?'audio on':'audio off');
    if(requestedModels(fields.join(' '),models).includes('hyperflow')&&textSteps(question)==null){
      const steps=textSteps(previous);
      if(steps!=null)fields.push('use '+steps+' steps');
    }
  }
  return fields.filter(Boolean).join(' ');
}

// Return only fields understood by the local compiler. Refs stay with the
// caller until the settings and the final media metadata have been checked.
export function planRender({question,kind,items=[],models=[],preferredModel,describedAudio=false,modelOverride,modeOverride}){
  if(!['image','video','audio'].includes(kind)||typeof question!=='string'||!question.trim())
    throw Error('Describe the image, video or audio you want to create.');
  question=outputRequest(question);
  const targets=modelOverride?[modelOverride]:requestedModels(question,models);
  const target=targets.length===1?targets[0]:undefined;
  if(target==='hyperflow'&&kind==='video'&&modeOverride!=='text'){
    if(items.some(f=>f.type==='audio'||f.type==='video'))
      throw Error('HyperFlow H3 Flash accepts image references only. Remove video and audio files or choose a compatible Omni model.');
    if(!items.length&&(modeOverride==='omni'||!modeOverride&&/\bomni\b/i.test(question)))
      throw Error('Attach at least one image for HyperFlow H3 Flash Omni.');
    if(items.length===1&&modeOverride!=='omni'&&/\b(?:(?:last|end|closing)[ -]frames?|frame (?:akhir|terakhir))\b/i.test(question))
      throw Error('HyperFlow H3 Flash needs a first frame. Attach it before the last frame.');
  }
  // Ordinary stills are frame inputs for LTX. Preserve an explicit Omni
  // request so unsupported reference modes cannot be silently reinterpreted.
  if(kind==='video'&&target==='ltx-2.5'&&!modeOverride&&!/\bomni\b/i.test(question)&&
     items.length&&items.every(f=>f.type==='image'))modeOverride='frames';
  const mode=inputMode(kind,question,items,describedAudio,modeOverride);
  const {seconds,count}=kind==='image'?{}:timingRequest(question);
  const ratio=kind==='audio'?undefined:aspect(question);
  const audio=kind==='video'?outputSound(question):undefined;
  const resolution=kind!=='audio'&&requestedResolution(question);
  const preference=preferences(question);
  const choices=models.filter(p=>p.kind===kind&&p.modes?.length&&(!targets.length||targets.includes(p.id)));
  if(targets.length>1)choices.sort((a,b)=>targets.indexOf(a.id)-targets.indexOf(b.id));
  if(!choices.length)throw Error((targets.length?'Requested '+targets.join(' or ')+' model is unavailable for '+kind:'No installed '+kind+' model is ready')+'. Check Models and scan again.');
  const sequences=new Map();
  const issue=p=>{
    if(!p.modes.includes(mode))return 'does not support '+mode+' mode. Check Models or change the attachments.';
    if(kind==='image'&&resolution&&!imageSizes(p,mode).length)return 'cannot set a resolution in this mode.';
    if(kind==='video'&&p.guides===false&&/\b(?:guide[ -]frames?|timeline guides?)\b/i.test(question))
      return 'does not support guide frames. Use first and last frames or choose a model with timeline guides.';
    if(mode==='frames'&&(p.first===false||items.length>1&&p.last===false))return 'cannot use these frame slots.';
    if((mode==='edit'||mode==='omni')&&items.length>p.maxRefs)return 'accepts up to '+p.maxRefs+' references.';
    if(mode==='omni'&&items.some(item=>item.type==='video')&&p.videoRefs===false)return 'cannot use video references on this setup.';
    if(mode==='omni'&&items.some(item=>item.type==='audio')&&!p.audioRefs)return 'cannot use audio references on this setup.';
    if(audio===true&&!p.audio)return 'cannot output sound on this setup.';
    if(seconds!=null&&p.seconds?.length&&(count!==1||!p.seconds.includes(seconds))){
      const length=seconds/count;
      if(!Number.isSafeInteger(count)||count<1||count>maxParts)return 'needs a scene count between 1 and 120.';
      if(length<Math.min(...p.seconds))return 'cannot render '+length+'s. The shortest duration is '+Math.min(...p.seconds)+' seconds.';
      try{
        const scene=splitDuration(length,p.seconds);
        if(scene.length*count>maxParts)return 'needs more than 120 parts. Split it into shorter sections.';
        sequences.set(p,Array(count).fill(scene).flat());
      }catch(e){return 'cannot render '+length+'s. '+e.message}
    }
    if(ratio&&(mode==='edit'&&p.editRatio===false||p.ratios&&!p.ratios.includes(ratio)))return 'cannot set the requested aspect ratio in this mode.';
  };
  let compatible=choices.filter(p=>!issue(p));
  if(kind==='video'&&!targets.length&&compatible.length){
    // Prefer one intact shot to an unnecessary sequence. Among compatible
    // profiles use the balanced six-step workflows before full H3. A user
    // can still ask for the highest quality, fastest or a specific model.
    const clips=p=>sequences.get(p)?.length||1;
    const fewest=Math.min(...compatible.map(clips));
    compatible=compatible.filter(p=>clips(p)===fewest);
    preferredModel=['hyperflow','pika','h3'].find(id=>compatible.some(p=>p.id===id))||preferredModel;
  }
  const profile=preferredProfile(compatible,mode,targets.length?undefined:preferredModel,preference);
  if(!profile)throw Error((choices[0].name||choices[0].id)+' '+issue(choices[0]));
  const plan={kind,mode,model:profile.id};
  if(kind==='image'&&resolution){
    const pixels=supportedResolution(resolution,imageSizes(profile,mode));
    plan.settings=mode==='edit'?{editResolution:pixels}:{pixels};
  }
  if(kind==='video'&&resolution)plan.settings={draft:videoDraft(resolution)};
  const {speed,detail}=preference;
  if(kind==='video'&&profile.id==='h3'&&(speed||detail))
    plan.settings={...plan.settings,steps:detail?20:16};
  if(profile.id==='hyperflow'){
    // A sample budget refers to diffusion steps, not the clip duration.
    const specified=textSteps(question);
    if(specified!=null)plan.flashSteps=specified;
    else if(speed||detail)plan.flashSteps=speed?(detail?6:4):8;
  }
  const parts=sequences.get(profile);
  if(parts)Object.assign(plan,{parts,totalSeconds:seconds,seconds:parts[0]});
  else if(seconds!==undefined)plan.seconds=seconds;
  else if(kind!=='image'&&profile.seconds?.length){
    const requested=promptSeconds(question,Math.min(...profile.seconds),Math.max(...profile.seconds));
    if(requested!=null)plan.seconds=requested;
  }
  if(ratio)plan.ratio=ratio;
  if(audio!==undefined)plan.audio=audio;
  return plan;
}
