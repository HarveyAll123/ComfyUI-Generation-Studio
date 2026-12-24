import {splitDuration as exactDurations} from './chat-render-settings.mjs?v=04af7d25379c';
import {limits} from './graph.mjs?v=cd21934b8756';

// Pure timeline planning. "length" is what stays on the timeline. Some
// workflows require a longer minimum generation for the final clip.
export function splitDuration(seconds,allowed){
  const options=[...new Set(allowed||[])].filter(x=>Number.isFinite(x)&&x>0).sort((a,b)=>a-b);
  if(!Number.isFinite(seconds)||seconds<=0||seconds>600||!options.length)throw Error('Select a supported duration up to 600 seconds.');
  const parts=[];
  while(seconds>0){
    if(parts.length>=120)throw Error('Split the project into shorter sections.');
    const duration=options.find(x=>x>=seconds)||options.at(-1);
    const length=Math.min(duration,seconds);
    parts.push({duration,length});seconds-=length;
  }
  return parts;
}
export function pieces(scene,model){
  const seconds=Number(scene.seconds);
  const allowed=model?.seconds;
  if(scene.fromChat&&scene.partSeconds?.length>1&&scene.partSeconds.length<=120&&
     scene.partSeconds.every(n=>allowed?.includes(n))&&scene.partSeconds.reduce((a,b)=>a+b,0)===seconds)
    return scene.partSeconds.map(duration=>({duration,length:duration}));
  if((scene.kind==='video'||scene.kind==='audio')&&allowed?.length&&seconds>Math.max(...allowed)){
    if(!scene.fromChat&&seconds>600)throw Error('Choose a duration up to 600 seconds.');
    try{
      return exactDurations(seconds,allowed).map(duration=>({duration,length:duration}));
    }catch(error){
      // A manually trimmed video may end partway through a supported clip.
      if(scene.kind!=='video'||scene.fromChat)throw error;
    }
  }
  if(scene.kind==='video')return splitDuration(seconds,model?.seconds);
  if(!Number.isFinite(seconds)||seconds<.1||seconds>600)throw Error('Check shot duration.');
  if(scene.kind==='audio'&&!model?.seconds?.includes(seconds))throw Error('Choose a supported audio duration.');
  return [{length:seconds,duration:seconds}];
}
export function compilePrompt(project,scene,prompt=scene.prompt){
  return [prompt,scene.pin&&project.continuity,scene.direction,scene.dialogue,scene.sound].filter(Boolean).join('\n');
}
export function priorShot(scenes,scene){
  return scenes.slice(0,scenes.indexOf(scene)).reverse().find(s=>s.kind!=='audio');
}
const chatOmni=s=>s.fromChat&&['pika','h3','hyperflow'].includes(s.model)&&s.mode==='omni';
const imageCount=refs=>refs.filter(r=>r.type==='image').length;
export function needsFrame(scene,index,profile){
  if(scene.kind!=='video'||(!index&&scene.transition!=='continue'))return false;
  if(index&&scene.fromChat&&scene.mode==='text'&&profile&&
     (!profile.modes?.includes('frames')||profile.first===false))return false;
  if(index&&chatOmni(scene)&&!profile?.guides){
    const refs=scene.refs||[];
    // Some video profiles lack guides. User references take priority.
    return refs.length<(profile?.maxRefs??12)&&imageCount(refs)<limits.image;
  }
  return true;
}
export function dependsOn(list,scene,index,profile){
  if(!needsFrame(scene,index,profile))return null;
  if(index)return scene.parts[index-1];
  return priorShot(list,scene)?.parts.at(-1);
}
function partPrompt(s,index,count,profile){
  if(s.prompt===s.originalPrompt&&Array.isArray(s.partPrompts)&&s.partPrompts.length===count){
    const prompt=s.partPrompts[index];
    if(typeof prompt==='string'&&prompt.trim())return prompt.trim();
  }
  if(!s.fromChat||!index)return s.prompt;
  const continuation=s.kind==='audio'?'Continue the same sound, ambience and dynamics into the next section.':
    needsFrame(s,index,profile)?'Continue the action from the preceding clip, keeping the subject, lighting and motion consistent.':
    'Cut to the next moment, keeping the subject and lighting consistent.';
  const next=s.prompt+'\n'+continuation;
  return s.kind==='audio'&&next.length>4000?s.prompt:next;
}
export function recipeFor(project,s,part,index,count,frame,profile){
  const options={...s.settings,seconds:part.duration,autoDuration:false};
  const prompt=compilePrompt(project,s,partPrompt(s,index,count,profile));
  const request={kind:s.kind,model:s.model,mode:s.mode,prompt,seconds:part.duration,settings:options,
    refs:s.refs||[],guides:s.guides||[],first:s.first||null,last:s.last||null};
  if(count>1&&index!==count-1)request.last=null;
  if(frame&&s.kind==='video'){
    if(s.mode==='omni'&&profile.guides){
      request.guides=[frame,...request.guides.filter(g=>g.index!==0)].map((g,i)=>i?g:{...g,index:0});
    }else if(index&&chatOmni(s)){
      if(needsFrame(s,index,profile)){
        // Append instead of prepending so every original numbered tag still resolves.
        request.refs=[...request.refs,frame];
        request.prompt+='\nStart from the final pose and composition in @Image-'+imageCount(request.refs)+'.';
      }
    }else{
      if(!profile.modes.includes('frames')||profile.first===false)throw Error('This model cannot continue from a frame. Select another model or use a cut.');
      if(s.mode==='omni'&&s.refs.length)throw Error('Choose a model with Omni timeline guides to keep these references across clips, or use Frames.');
      request.mode='frames';request.first=frame;request.refs=[];
      if(index)request.guides=[];
    }
  }
  return request;
}
export function editList(project){
  const clips=[];
  for(const scene of project.scenes){
    if(!scene.parts.length||scene.parts.some(p=>!p?.file||p.kind!==scene.kind))throw Error('Finish each shot before exporting the film.');
    let position=Number(scene.position||0);
    scene.parts.forEach((part,i)=>{
      const last=i===scene.parts.length-1;
      const trim=i?0:Number(scene.trim||0),end=last?Number(scene.tail||0):0;
      const duration=(part.kind==='image'?Number(scene.seconds):part.length)-trim-end;
      if(!(duration>=.05))throw Error('Trim points exceed the length of a clip in '+scene.title+'.');
      clips.push({filename:part.file.filename,kind:scene.kind,duration,trim,fade:i?0:Number(scene.fade||0),
        position,volume:Number(scene.volume??1)});
      // timeline.py mixes audio on a 24 fps grid. Match its rounded clip ends.
      if(scene.kind==='audio')position=(Math.round(position*24)+Math.round(duration*24))/24;
    });
  }
  return clips;
}
export function runningTime(clips){
  let duration=0;
  for(const c of clips)if(c.kind!=='audio')duration+=Math.round(c.duration*24)-(duration?Math.round(c.fade*24):0);
  return duration/24;
}
