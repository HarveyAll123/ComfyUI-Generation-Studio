// Pure configuration checks with fictional inputs. No engine, files or GPU required.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {matchCatalog} from '../local_generation_studio/web/catalog.mjs';
import {createGraph,steps,template,issue} from '../local_generation_studio/web/graph.mjs';
import {planRender} from '../local_generation_studio/web/chat-render-settings.mjs';
import {legacyDraft} from '../local_generation_studio/web/legacy-draft.mjs';
import {captureDraft} from '../local_generation_studio/web/drafts.mjs';
import {needsFrame,recipeFor} from '../local_generation_studio/web/storyboard.mjs';

const fl='minimax_h3_fl2va_hyperflow_flash_14b-int8_convrot.safetensors';
const ref=fl.replace('fl2va','ref2va');
const vae='minimax_h3_video_vae_fp16.safetensors',compact='minimax_h3_video_vae_int8_convrot.safetensors';
const files={diffusion_models:[fl,ref,'minimax_h3_fl2va_pruned_int8_convrot.safetensors','ming_image_0.2_design_int8_convrot.safetensors'],
  text_encoders:['qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors','ming_image_0.2_ling_mini_2.0_int8_convrot.safetensors'],
  vae:[compact,vae,'minimax_h3_audio_vae_fp32.safetensors','ming_image_vae_bf16.safetensors']};
const stats={devices:[{name:'RTX 5090',type:'cuda'}],system:{os:'win32'}};
const list=(filesOverride={},missing=[],types)=>matchCatalog({...files,...filesOverride},
  {has:n=>!missing.includes(n)},stats,{},types);
const profile=list().ready.find(p=>p.id==='hyperflow');
const picture=i=>({path:'H3_Studio/input-'+i+'.png',type:'image',width:1920,height:1080});
const s={kind:'video',mode:'text',model:'hyperflow',ratio:'16:9',seconds:5,steps:50,profile,
  random:true,prompt:'A winter lake',refs:[],guides:[],audio:true};
function build(state){
  const g=state.profile.build?null:JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/'+template(state)+'.json',import.meta.url)));
  return createGraph(g,state,749);
}
function restore(state,g){
  const file={subfolder:'H3_Studio',type:'output',filename:state.kind==='video'?'new.mp4':'new.png'};
  const id=Object.keys(g).find(i=>g[i].class_type.startsWith('Save'));
  const history={outputs:{[id]:{images:[file]}},prompt:[1,'abc',g]};
  return legacyDraft(history,{file,model:state.model,kind:state.kind,mode:state.mode});
}
test('Flash is discovered per node and transformer without altering base H3',()=>{
  assert.deepEqual(profile.modes,['text','frames','omni']);
  assert.equal(profile.variants.omni.vae,vae);
  assert.equal(list().ready.find(p=>p.id==='h3'&&p.kind==='video').variants.text.vae,compact);
  assert.equal(list({},['HyperFlowSigmas']).ready.some(p=>p.id==='hyperflow'),false);
  assert.deepEqual(list({diffusion_models:[fl]}).ready.find(p=>p.id==='hyperflow').modes,['text','frames']);
  assert.deepEqual(list({diffusion_models:[ref]}).ready.find(p=>p.id==='hyperflow').modes,['omni']);
  assert.deepEqual(list({},[],{HyperFlowLoader:{input:{required:{unet_name:[[ref]]}}}}).ready.find(p=>p.id==='hyperflow').modes,['omni']);
  assert.equal(profile.maxRefs,9);
  assert.equal(profile.videoRefs,false);
  assert.equal(profile.audio,true);
  assert.equal(profile.audioRefs,false);
  assert.deepEqual(list().unknown,[]);
});
test('Flash uses only native HyperFlow weights, schedule, Euler and compatible frame counts',()=>{
  for(const flashSteps of [undefined,4,6,8]){
    const state={...s,flashSteps},g=build(state);
    assert.equal(steps(state),flashSteps||6);
    assert.deepEqual(g[127],{class_type:'HyperFlowLoader',inputs:{unet_name:fl}});
    assert.deepEqual(g[124],{class_type:'HyperFlowSigmas',inputs:{model:['127',0],steps:flashSteps||6}});
    assert.equal(g[123].inputs.sampler_name,'euler');
    assert.deepEqual(g[126].inputs.model,['127',0]);
    assert.equal(g[136].inputs.length,124);
    assert.equal(g[130].inputs.chroma_subsampling,'auto');
    assert(!Object.values(g).some(n=>['LoraLoaderModelOnly','BasicScheduler','UNETLoader','ModelAttentionBackend'].includes(n.class_type)));
    assert.equal(restore(state,g).settings.flashSteps,flashSteps||6);
    assert.equal(captureDraft(state,749).settings.flashSteps,flashSteps);
  }
  const frames={...s,mode:'frames',first:picture(1),last:picture(2),seconds:15,audio:false};
  const g=build(frames);
  assert.equal(g[136].inputs.length,362);
  assert.equal(g[120],undefined);
  assert.equal(g[130].inputs.audio,undefined);
  assert.equal(restore(frames,g).last.path,frames.last.path);
  assert.match(issue({...frames,first:null}),/first frame/);
});
test('Flash Omni preserves picture order and refuses unsupported references',()=>{
  const state={...s,mode:'omni',refs:Array.from({length:9},(_,i)=>picture(i)),prompt:'Keep @Image-9'};
  const g=build(state);
  assert.equal(g[127].inputs.unet_name,ref);
  assert.equal(g[136].inputs.prompt,'Keep <Picture 9>');
  assert.equal(g[g[136].inputs['ref_images.ref_image_8'][0]].inputs.image,picture(8).path);
  assert.equal(restore(state,g).prompt,state.prompt);
  for(const type of ['audio','video'])assert.throws(()=>build({...state,refs:[{type}]}),/must be images/);
  const scene={...state,fromChat:true,settings:{flashSteps:8}};
  assert.equal(needsFrame(scene,1,profile),false);
  scene.refs=state.refs.slice(0,8);
  assert.equal(needsFrame(scene,1,profile),true);
  const next=recipeFor({continuity:''},scene,{duration:8},1,2,picture(11),profile);
  assert.equal(next.refs[8].path,picture(11).path);
  assert.equal(next.settings.flashSteps,8);
});
test('Chat selects Flash quality without changing duration and rejects invalid steps',()=>{
  const plan=question=>planRender({question,kind:'video',models:[profile]});
  assert.equal(plan('Generate a video with HyperFlow H3 Flash with 8 steps').flashSteps,8);
  assert.deepEqual(plan('Make a 20s HyperFlow video at 4 steps').parts,[15,5]);
  assert.throws(()=>plan('Make a HyperFlow video with 50 steps'),/4, 6 or 8/);
});
test('Ming can recover text and edit prompts if the local recipe is missing',()=>{
  const profile=list().ready.find(p=>p.id==='ming');
  for(const mode of ['text','edit']){
    const state={...s,kind:'image',mode,profile,model:'ming',pixels:2048,ratio:'3:2',
      refs:mode==='edit'?[picture(1),picture(2)]:[],prompt:mode==='edit'?'Keep @Image-2':'Sea foam'};
    const recovered=restore(state,build(state));
    assert.equal(recovered.prompt,state.prompt);
    assert.equal(recovered.settings.seed,749);
    if(mode==='edit')assert.equal(recovered.refs[1].path,picture(2).path);
    else assert.equal(recovered.settings.pixels,2048);
  }
});
