import {detectIntent} from './chat-intent.mjs?v=5e5c964d6614';
import {namedModel,planRender} from './chat-render-settings.mjs?v=e2093c9de3c6';

// Preview an unsent brief locally. The computer validates the final request
// against its live catalogue and the uploaded files before doing any work.
export function phoneDraftPlan(text,refs=[],models=[]){
  if(!text?.trim())return {};
  const items=refs.map(ref=>({
    tag:ref.tag,type:String(ref.kind||ref.type||ref.file?.type||'').split('/')[0].toLowerCase()
  }));
  const {kind}=detectIntent(text,{items});
  if(!kind)return {};
  try{
    const plan=planRender({question:text,kind,items,models,describedAudio:true});
    const {mode,model,ratio,seconds,totalSeconds,audio,flashSteps,parts}=plan;
    return {kind,mode,model,settings:{...plan.settings,ratio,seconds:totalSeconds||seconds,audio,flashSteps},
      ...(parts?{parts:parts.length}:{})};
  }catch{
    try{return {kind,model:namedModel(text,models)}}
    catch{return {kind,chooseModel:true}}
  }
}
