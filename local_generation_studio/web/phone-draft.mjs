import {mapMentions} from './reference-tags.mjs?v=9840d662627f';
import {timingRequest} from './prompt-time.mjs?v=1cee71302fbf';
import {detectIntent,outputRequest} from './chat-intent.mjs?v=22b1f71a996e';
import {namedModel,planRender,videoDescription} from './chat-render-settings.mjs?v=b9facbacb95e';

// Tapping Draft already tells us the user wants a prompt. This includes
// terse shot descriptions that would be ambiguous in ordinary conversation.
function destination(text,items,models){
  const brief=mapMentions(outputRequest(text),()=>' ').replace(/^[\s,:]+/,'').trim();
  const direct=detectIntent(brief);
  if(direct.greeting)return;
  const explicit=direct.kind||detectIntent('Draft '+brief).kind;
  if(explicit)return explicit;
  try{
    const model=namedModel(brief,models);
    const targets=new Set(models.filter(m=>m.id===model).map(m=>m.kind));
    if(targets.size===1)return [...targets][0];
  }catch{/* Keep the brief editable when its model is unavailable. */}
  if(/\b(?:animate|animasikan|omni|from (?:this|the attached) frame|(?:first|last|start|end)[ -]frame|camera (?:moves?|pans?|tracks?)|push[ -]in|dolly|timelapse)\b/i.test(brief))return 'video';
  if(timingRequest(brief,true).seconds)return items.length&&items.every(r=>r.type==='audio')?'audio':'video';
  return detectIntent(text,{items}).kind;
}

// Preview an unsent brief locally. The computer validates the final request
// against its live catalogue and the uploaded files before doing any work.
export function phoneDraftPlan(text,refs=[],models=[],manual){
  if(!text?.trim())return {};
  const items=refs.map(ref=>({
    tag:ref.tag,type:String(ref.kind||ref.type||ref.file?.type||ref.tag?.slice(1).split('-')[0]||'').split('/')[0].toLowerCase()
  }));
  const kind=manual?.kind||destination(text,items,models);
  if(!kind)return {};
  try{
    const plan=planRender({question:text,kind,items,models,describedAudio:true,
      modelOverride:manual?.model,modeOverride:manual?.mode});
    const {mode,model,ratio,seconds,totalSeconds,audio,flashSteps,parts}=plan;
    return {kind,mode,model,settings:{...plan.settings,ratio,seconds:totalSeconds||seconds,audio,flashSteps},
      ...(parts?{parts:parts.length}:{})};
  }catch{
    const fallback={kind};
    if(kind==='video'){
      if(/\b(?:from (?:this|the attached) frame|(?:first|last|start|end|opening|closing)[ -]frames?|frames? mode|mode frames?|frame (?:awal|akhir|pertama|terakhir))\b/i.test(text))fallback.mode='frames';
      else if(/\bomni\b/i.test(text))fallback.mode='omni';
    }
    if(kind==='image'&&/\b(?:edit|image[ -]to[ -]image)\b/i.test(text))fallback.mode='edit';
    try{return {...fallback,model:namedModel(text,models)}}
    catch{return {...fallback,chooseModel:true}}
  }
}

// Keep the native Remote bundle on the desktop model descriptions.
phoneDraftPlan.videoDescription=videoDescription;
