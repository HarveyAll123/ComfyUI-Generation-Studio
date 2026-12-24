import {limits,mapMentions,normalizeMentions} from './graph.mjs?v=cd21934b8756';
import {promptRatio,ratios} from './edit-size.mjs?v=b179717573b6';
import {hyperFlowName,isMingRequest} from './chat-intent.mjs?v=b0c26c8f04b4';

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
export function namedModel(text,models=[]){
  const raw=String(text).toLowerCase().replace(/\b0_2\b|0_2(?=_)/g,'0.2').replace(/[_·*-]+/g,' ').replace(/\s+/g,' ');
  const words=normalized(raw);
  const unknown=()=>Error('I couldn’t match that model. Check Models and use the full name of an installed model.');
  // Do not silently reinterpret a different release as its installed sibling.
  if(/\b(?:pika|mini ?max|hyper ?flow) *h *(?!3(?:\b|flex|flash)(?!\.\d))\d+/.test(raw))throw unknown();
  if(/\b(?:pika|mini ?max|hyper ?flow) *\d+\.\d+\b(?! *(?:s|secs?|seconds?|detik|m|mins?|minutes?|menit)\b)/.test(raw))throw unknown();
  const version=raw.match(/\b(qwen(?: ?image)?|ming(?: ?image)?(?: ?design)?|stable ?audio(?: open)?) *v?(\d+(?:\.\d+)?)\b(?![.]\d|\s*[:x×]|\s*(?:s|secs?|seconds?|detik|m|mins?|minutes?|menit)\b)/);
  if(version&&version[2]!==(/^ming/.test(version[1])?'0.2':/^qwen/.test(version[1])?'2.1':/open/.test(version[1])?'1.0':'3'))throw unknown();
  if(/\bming ?image(?: *v?0\.2)? (?:base|turbo|pro)\b/.test(raw))throw unknown();
  const choices=[];
  if(hyperFlowName.test(words))choices.push('hyperflow');
  if(isMingRequest(raw))choices.push('ming');
  if(/\bpika *(?:h *3(?: *flex)?|flex|model|video)\b|\bh *3 *flex\b|\b(?:use|using|with|via|on|in|for|model|pakai|gunakan|dengan)[:=]? *(?:the )?pika\b/.test(words)||
    /^pika\b|\bpika(?:\s+\d+|\s*$)/.test(words)&&!/\b(?:a|the) pika\b/.test(words))choices.push('pika');
  if(/\bmini ?max\b(?! *h *3 *flash\b)|\bmini ?maxh *3\b(?! *flash\b)/.test(words))choices.push('h3');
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
  if(/\bmodel\s*[:=]|\b(?:using|via|pakai|gunakan) (?:the |a )?(?!default\b)(?:[\w ]{1,35} )?model\b(?! train\b)/.test(words))throw unknown();
  if(/\b(?:use|using|via|with|for|pakai|gunakan|dengan) (?:sora|veo|kling|midjourney|dall e|flux|wan|sdxl|stable diffusion|runway|hailuo|suno|udio|ltx|hunyuan|seedance)\b/.test(words))throw unknown();
}

const small='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const ones=small.slice(1,10).join('|');
const pair='(?:(?:'+tens.join('|')+')(?:[ -](?:'+ones+'))?|'+small.join('|')+')';
const cardinal='(?:(?:'+ones+')[ -]hundred(?:[ -](?:and )?'+pair+')?|'+pair+')';
const timing=new RegExp('(?:^|[^\\w./–—-])(\\d+(?:[.,]\\d+)?|'+cardinal+')\\s*-?\\s*(seconds?|secs?|s|detik|minutes?|mins?|menit|m)\\b','gi');
function valueOfNumber(text){
  if(/^\d/.test(text))return Number(text.replace(',','.'));
  return text.toLowerCase().split(/[ -]/).reduce((n,word)=>{
    if(word==='hundred')return n*100;
    if(word==='and')return n;
    return n+(small.includes(word)?small.indexOf(word):(tens.indexOf(word)+2)*10);
  },0);
}
const sceneWords='(?:scenes?|shots?|segments?|clips?|parts?|adegan|bagian)';
const countBefore=new RegExp('\\b(\\d+|'+pair+')\\s*$','i');
const scenesBefore=new RegExp('\\b(\\d+|'+pair+')\\s+'+sceneWords+'([ ,:]*(?:of|at|each|lasting|masing-masing)?[ ,:]*)$','i');
const scenesAfter=new RegExp('^\\s*'+sceneWords+'\\b','i');
function sceneCount(before,after){
  // "two 10-second scenes" or "two scenes of 10 seconds each".
  // A bare "2 scenes, 10s" is ambiguous, so treat 10s as the total.
  const match=before.match(scenesBefore);
  if(match&&(/[a-z]/i.test(match[2])||/^\s*(?:each|apiece|per (?:scene|shot|clip))\b/i.test(after)))return valueOfNumber(match[1]);
  if(scenesAfter.test(after)&&!/\b(?:stable audio|scene|shot|part) \d+$/i.test(before)){
    const count=before.match(countBefore);
    if(count)return valueOfNumber(count[1]);
  }
  return 1;
}
function timingRequest(text){
  const requests=[];
  // Allow adjacent minutes and seconds, including "2m31s" and "two minutes and thirty seconds".
  const clean=String(text).replace(/(\d)(m|mins?|minutes?|menit)(?=\d)/gi,'$1$2 ')
    .replace(/\ba minute\b/gi,'1 minute');
  let previousMinuteEnd=-1;
  for(const match of clean.matchAll(timing)){
    const [,number,unit]=match;
    const before=clean.slice(0,match.index),after=clean.slice(match.index+match[0].length);
    if(/\d\s*[-–—/]\s*$/.test(before)||/^\s*[-–—]\s*\d+\s*(?:s|secs?|seconds?|detik)\b/i.test(after))continue;
    if(unit.toLowerCase()==='m'&&/^\s+(?:tall|high|wide|deep|away|above|below|apart|from)\b/i.test(after))continue;
    const minutes=/^m/i.test(unit);
    const value=valueOfNumber(number)*(minutes?60:1);
    const requested=Math.round(value);
    if(!Number.isSafeInteger(requested)||Math.abs(requested-value)>1e-7||requested<1)
      throw Error('Choose a duration in whole seconds.');
    if(!minutes&&previousMinuteEnd>=0&&/^[,\s]*(?:and|dan)?\s*$/i.test(clean.slice(previousMinuteEnd,match.index)))
      requests.at(-1).length+=requested;
    else requests.push({length:requested,count:sceneCount(before,after)});
    previousMinuteEnd=minutes?match.index+match[0].length:-1;
  }
  const totals=new Set(requests.map(r=>r.length*r.count));
  const counts=new Set(requests.map(r=>r.count).filter(n=>n!==1));
  if(totals.size>1||counts.size>1)throw Error('Specify one total duration for this render.');
  return {seconds:[...totals][0],count:[...counts][0]??1};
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

const frameRequest=/\b(?:(?:first|last|start|end|opening|closing)[ -]frames?|frames? mode|mode frames?|frame (?:awal|akhir|pertama|terakhir))\b/i;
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
  const fields=[question];
  if(!namedModel(question,models)){
    const id=namedModel(previous,models);
    if(id){
      const known={pika:'Pika H3 Flex',h3:'MiniMax H3',hyperflow:'HyperFlow H3 Flash',
        qwen:'Qwen Image 2.1','qwen-turbo':'Qwen Image 2.1 Turbo',ming:'Ming Image 0.2 Design',
        'stable-audio-3':'Stable Audio 3','stable-audio-3-base':'Stable Audio 3 Base','stable-audio-open':'Stable Audio Open'};
      const name=Object.hasOwn(known,id)?known[id]:models.find(m=>m.id===id&&m.kind===kind)?.name||id;
      fields.push('using '+name);
    }
  }
  if(kind!=='image'&&duration(question)==null){
    const {seconds,count}=timingRequest(previous);
    if(seconds)fields.push(count>1?count+' scenes of '+seconds/count+'s each':seconds+'s');
  }
  if(kind!=='audio'&&!aspect(question))fields.push(aspect(previous));
  if(kind==='video'){
    if(!frameRequest.test(question)&&!/\bomni\b/i.test(question)){
      if(frameRequest.test(previous))fields.push('frames mode');
      else if(/\bomni\b/i.test(previous))fields.push('omni');
    }
    if(outputSound(question)===undefined&&outputSound(previous)!==undefined)
      fields.push(outputSound(previous)?'audio on':'audio off');
    if(namedModel(fields.join(' '),models)==='hyperflow'&&textSteps(question)==null){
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
  const target=modelOverride||namedModel(question,models);
  if(target==='hyperflow'&&kind==='video'&&modeOverride!=='text'){
    if(items.some(f=>f.type==='audio'||f.type==='video'))
      throw Error('HyperFlow H3 Flash accepts image references only. Remove video and audio files or choose a compatible Omni model.');
    if(!items.length&&(modeOverride==='omni'||!modeOverride&&/\bomni\b/i.test(question)))
      throw Error('Attach at least one image for HyperFlow H3 Flash Omni.');
    if(items.length===1&&modeOverride!=='omni'&&/\b(?:(?:last|end|closing)[ -]frames?|frame (?:akhir|terakhir))\b/i.test(question))
      throw Error('HyperFlow H3 Flash needs a first frame. Attach it before the last frame.');
  }
  const mode=inputMode(kind,question,items,describedAudio,modeOverride);
  const {seconds,count}=kind==='image'?{}:timingRequest(question);
  const ratio=kind==='audio'?undefined:aspect(question);
  const audio=kind==='video'?outputSound(question):undefined;
  const choices=models.filter(p=>p.kind===kind&&p.modes?.length&&(!target||target===p.id));
  if(!choices.length)throw Error((target?'Requested '+target+' model is unavailable for '+kind:'No installed '+kind+' model is ready')+'. Check Models and scan again.');
  const sequences=new Map();
  const issue=p=>{
    if(!p.modes.includes(mode))return 'does not support '+mode+' mode. Check Models or change the attachments.';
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
  const compatible=choices.filter(p=>!issue(p));
  const profile=compatible.find(p=>p.id===preferredModel)||compatible[0];
  if(!profile)throw Error((choices[0].name||choices[0].id)+' '+issue(choices[0]));
  const plan={kind,mode,model:profile.id};
  if(profile.id==='hyperflow'){
    // A sample budget refers to diffusion steps, not the clip duration.
    const specified=textSteps(question);
    if(specified!=null)plan.flashSteps=specified;
  }
  const parts=sequences.get(profile);
  if(parts)Object.assign(plan,{parts,totalSeconds:seconds,seconds:parts[0]});
  else if(seconds!==undefined)plan.seconds=seconds;
  if(ratio)plan.ratio=ratio;
  if(audio!==undefined)plan.audio=audio;
  return plan;
}
