import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {matchCatalog} from '../local_generation_studio/web/catalog.mjs';
import {createGraph,dimensions,frameCount,issue,ratios,resolveAuto,steps,template} from '../local_generation_studio/web/graph.mjs';
import {namedModel,planRender} from '../local_generation_studio/web/chat-render-settings.mjs';
import {legacyDraft} from '../local_generation_studio/web/legacy-draft.mjs';

const stats={devices:[{type:'cuda',name:'NVIDIA GeForce RTX 5070 Ti Laptop GPU',vram_total:12*1024**3}]};
const nodes={has:()=>true};
const ltx=name=>'LTX-2.5\\'+name+'.safetensors';
const files={
  diffusion_models:['minimax_h3_fl2va_pruned_int8_convrot.safetensors','minimax_h3_ref2va_pruned_int8_convrot.safetensors',
    ltx('ltx-2.5-22b-distilled-transformer-nvfp4')],
  text_encoders:['qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',ltx('gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot')],
  vae:['minimax_h3_video_vae_int8_convrot.safetensors','minimax_h3_audio_vae_fp32.safetensors',
    ltx('ltx-2.5-video-vae-bf16'),ltx('ltx-2.5-audio-vae-bf16')],
  latent_upscale_models:[ltx('ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0')]
};
const models=matchCatalog(files,nodes,stats).ready.filter(p=>p.kind==='video');
const first={path:'H3_Studio/start.png',type:'image'},last={path:'H3_Studio/end.png',type:'image'};
function state(model,mode,settings={}){
  const profile=models.find(p=>p.id===model);
  const s={kind:'video',mode,model,profile,prompt:'A leaf falls.',seconds:5,ratio:'16:9',random:true,
    autoResolution:true,compact:true,audio:true,first:null,last:null,guides:[],refs:[],...settings};
  return Object.assign(s,resolveAuto(s));
}
const byType=(graph,type)=>Object.values(graph).filter(n=>n.class_type===type).map(n=>n.inputs);
function build(s){
  const base=s.profile.build?null:JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/'+template(s)+'.json',import.meta.url)));
  const g=createGraph(base,s,12345);
  for(const n of Object.values(g))for(const [field,v] of Object.entries(n.inputs)){
    assert.notEqual(v,undefined,n.class_type+'.'+field);
    if(Array.isArray(v))assert.ok(g[v[0]],'dangling '+n.class_type+'.'+field);
  }
  assert.equal(byType(g,'SaveVideo').length,1);
  return g;
}

test('H3 selects FL2VA or Ref2VA and keeps the native base schedule for all input modes',()=>{
  for(const [mode,media] of [['text',{}],['frames',{first,last}],['omni',{refs:[first]}]]){
    const s=state('h3',mode,media),g=build(s);
    assert.deepEqual(dimensions(s),[864,480]);
    assert.deepEqual(dimensions({...s,draft:false}),[1344,768]);
    assert.equal(frameCount(s),124);
    assert.equal(g[127].inputs.unet_name,files.diffusion_models[Number(mode==='omni')]);
    assert.equal(g[128].inputs.clip_name,files.text_encoders[0]);
    assert.equal(g[119].inputs.vae_name,files.vae[0]);
    assert.equal(g[120].inputs.vae_name,files.vae[1]);
    assert.equal(g[124].inputs.steps,20);
    assert.equal(g[123].inputs.sampler_name,'res_multistep');
    assert.equal(byType(g,'LoraLoaderModelOnly').length,0);
    if(mode==='frames')assert.ok(g[136].inputs.first_frame&&g[136].inputs.last_frame);
    if(mode==='omni')assert.ok(g[136].inputs['ref_images.ref_image_0']);
  }
  const silent=build(state('h3','text',{audio:false,steps:25}));
  assert.equal(silent[124].inputs.steps,25);
  assert.equal(silent[130].inputs.audio,undefined);
});

test('LTX text and first frame use the distilled two-stage schedule and matching audio',()=>{
  for(const mode of ['text','frames']){
    const s=state('ltx-2.5',mode,{first:mode==='frames'?first:null,seconds:10});
    const g=build(s);
    assert.deepEqual(dimensions(s),[832,448]);
    assert.deepEqual(dimensions({...s,draft:false}),[1344,768]);
    assert.equal(steps(s),11);
    assert.equal(byType(g,'UNETLoader')[0].unet_name,files.diffusion_models[2]);
    assert.equal(byType(g,'CLIPLoader')[0].clip_name,files.text_encoders[1]);
    assert.equal(byType(g,'CLIPLoader')[0].type,'ltxv');
    assert.deepEqual(byType(g,'EmptyLTXVLatentVideo'),[{width:416,height:224,length:241,batch_size:1}]);
    assert.equal(byType(g,'LTXVEmptyLatentAudio')[0].frames_number,241);
    assert.deepEqual(byType(g,'RandomNoise').map(n=>n.noise_seed),[12345,42]);
    assert.deepEqual(byType(g,'ManualSigmas').map(n=>n.sigmas.split(',').length-1),[8,3]);
    assert.deepEqual(byType(g,'LTXVImgToVideoInplace').map(n=>n.strength),mode==='frames'?[0.7,1]:[]);
    assert.equal(byType(g,'LatentUpscaleModelLoader')[0].model_name,files.latent_upscale_models[0]);
    assert.equal(byType(g,'VAEDecodeTiled').length,1);
    const movie=byType(g,'CreateVideo')[0];
    assert.equal(movie.fps,24);
    assert.equal(g[movie.audio[0]].class_type,'LTXVAudioVAEDecode');
  }
});

test('LTX first and last uses two endpoint guides and removes guide frames before decoding',()=>{
  const s=state('ltx-2.5','frames',{first,last,audio:false}),g=build(s);
  assert.equal(steps(s),8);
  assert.deepEqual(byType(g,'LTXVAddGuide').map(n=>n.frame_idx),[0,-1]);
  assert.equal(byType(g,'LTXVLatentUpsampler').length,0);
  assert.deepEqual(byType(g,'EmptyLTXVLatentVideo'),[{width:832,height:448,length:121,batch_size:1}]);
  const [crop,port]=byType(g,'VAEDecodeTiled')[0].samples;
  assert.equal(g[crop].class_type,'LTXVCropGuides');
  assert.equal(port,2);
  assert.equal(byType(g,'LTXVEmptyLatentAudio').length,1);
  assert.equal(byType(g,'LTXVAudioVAEDecode').length,0);
  assert.equal(byType(g,'CreateVideo')[0].audio,undefined);
  assert.match(issue({...s,first:null}),/first frame/);
});

test('LTX rejects incomplete or unsupported files and aligns both image scales to 32',()=>{
  const incomplete=matchCatalog({...files,latent_upscale_models:[]},nodes,stats);
  assert.ok(incomplete.entries.find(p=>p.id==='ltx-2.5').missing.some(x=>x.includes('latent_upscale_models/')));
  for(const cat of [incomplete,matchCatalog(files,nodes,stats,{fp4:false}),
    matchCatalog(files,nodes,stats,{headers:{['vae/'+files.vae[3]]:'partial'}})])
    assert.ok(!cat.ready.some(p=>p.id==='ltx-2.5'));
  const missingGuide=matchCatalog(files,{has:n=>n!=='LTXVAddGuide'},stats);
  assert.deepEqual(missingGuide.ready.find(p=>p.id==='ltx-2.5').modes,['text']);
  for(const draft of [false,true])for(const ratio of ratios){
    const s=state('ltx-2.5','text',{ratio,autoResolution:false,draft,seconds:20});
    assert.ok(dimensions(s).every(n=>n%64===0));
    assert.equal(frameCount(s),481);
  }
});

test('Chat recognizes LTX-2.5 and uses frame inputs without switching to H3 Omni',()=>{
  const plan=(question,items=[])=>planRender({kind:'video',models,items,question});
  assert.equal(namedModel('Generate a video using LTX 2.5 Distilled NVFP4',models),'ltx-2.5');
  const clip=plan('Generate a 10s video with LTX-2.5',[first]);
  assert.deepEqual([clip.model,clip.mode,clip.seconds],['ltx-2.5','frames',10]);
  assert.throws(()=>plan('Generate a video with LTX-2.5 in Omni mode',[first]),/omni/i);
  assert.throws(()=>plan('Generate a video with LTX-2.3'),/model/i);
  assert.equal(plan('Generate a 5s video using the best quality model').settings.steps,20);
});

test('LTX outputs recover their prompt and media from Studio history with a safe filename',()=>{
  for(const media of [{},{first},{first,last}]){
    const mode=media.first?'frames':'text';
    const s=state('ltx-2.5',mode,{...media,audio:!media.last,ratio:'9:16',seconds:10});
    const g=build(s);
    const [id,save]=Object.entries(g).find(([,n])=>n.class_type==='SaveVideo');
    assert.equal(save.inputs.filename_prefix,'H3_Studio/ltx25-'+mode);
    const file={filename:'ltx25-'+mode+'_00001_.mp4',subfolder:'H3_Studio',type:'output'};
    const history={prompt:[1,'test',g],outputs:{[id]:{videos:[file]}}};
    const record={kind:'video',mode,model:s.model,file};
    const draft=legacyDraft(history,record);
    assert.equal(draft.prompt,s.prompt);
    assert.deepEqual([draft.first,draft.last],[s.first,s.last]);
    assert.deepEqual(draft.settings,{seconds:10,autoDuration:false,audio:s.audio,seed:12345,ratio:'9:16',draft:s.draft,autoRatio:false});
    if(media.first){
      byType(g,'LoadImage')[0].image='../outside.png';
      assert.equal(legacyDraft(history,record),null);
    }
  }
});
