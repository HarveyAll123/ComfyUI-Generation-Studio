import test from 'node:test';
import assert from 'node:assert/strict';
import {audioCatalog,audioRecords,prepareAudio} from '../local_generation_studio/web/audio.mjs';

const model='stable-audio-3';
const checkpoint='stable_audio_3_medium.safetensors';
const encoder='t5gemma_b_b_ul2.safetensors';
const prompt='Wet footsteps in a stone hallway.';
const request={kind:'audio',model,mode:'text',prompt,seconds:10,seed:7};
const node=required=>({input:{required}});
function fixture(){
  return {
    CheckpointLoaderSimple:node({ckpt_name:[['audio/'+checkpoint,'stable_audio_3_medium_base.safetensors','stable-audio-open-1.0.safetensors']]}),
    CLIPLoader:node({clip_name:['COMBO',{options:['nested\\'+encoder,'t5-base.safetensors']}],type:[['stable_audio','sd3']]}),
    CLIPTextEncode:node({}),VAEDecodeAudio:node({}),
    EmptyLatentAudio:node({seconds:['FLOAT',{min:1,max:1000}]}),
    KSampler:node({sampler_name:[['dpmpp_3m_sde','dpmpp_3m_sde_gpu','lcm']],scheduler:[['exponential','simple']]}),
    SaveAudioAdvanced:node({format:['COMFY_DYNAMICCOMBO_V3',{options:['flac','mp3','opus'].map(key=>({key}))}]}),
    SaveAudio:node({})
  };
}

test('Auto duration derives minutes and seconds locally and on Remote, with manual override',()=>{
  const catalog=audioCatalog(fixture());
  for(const [prompt,seconds] of [['Light rain, 45s',45],['Two minutes and thirty seconds of waves',150],
    ['A minute of wind',60],['1m20s',80],['max duration',150],['minimum duration',1],
    ['Bunyi hujan 20 detik',20],['Footsteps',10],['Four minutes',150]]){
    const spec=prepareAudio(catalog,{...request,prompt,seconds:'auto'});
    assert.equal(spec.graph[5].inputs.seconds,seconds,prompt);
    assert.equal(prepareAudio(catalog,{...request,prompt}).graph[5].inputs.seconds,10,prompt);
  }
});

test('only complete Stable Audio profiles are selectable',()=>{
  const nodes=fixture();
  assert.equal(audioCatalog(nodes).filter(p=>p.ready).length,3);
  nodes.CheckpointLoaderSimple.input.required.ckpt_name[0]=['../'+checkpoint,'C:\\other\\'+checkpoint,'unrelated.safetensors'];
  const [missing]=audioCatalog(nodes);
  assert.equal(missing.ready,false);
  assert.deepEqual(missing.missingFiles,['models/checkpoints/'+checkpoint]);
  assert.throws(()=>prepareAudio([missing],request),/setup/);
  assert.equal(audioCatalog({}).some(p=>p.ready),false);
});
test('node and sampler checks are per model, including pre-v3 SaveAudio fallback',()=>{
  const nodes=fixture();
  delete nodes.SaveAudioAdvanced;
  nodes.KSampler.input.required.sampler_name=[['lcm']];
  const catalog=audioCatalog(nodes);
  assert.equal(catalog[2].ready,false);
  assert.equal(catalog[0].ready,true);
  assert.deepEqual(catalog[0].formats,['flac']);
  const save=prepareAudio(catalog,request).graph[8];
  assert.equal(save.class_type,'SaveAudio');
  assert.equal(Object.hasOwn(save.inputs,'format'),false);
  assert.throws(()=>prepareAudio(catalog,{...request,format:'mp3'}),/format/);
  delete nodes.VAEDecodeAudio;
  assert.equal(audioCatalog(nodes).some(p=>p.ready),false);
});
test('uses template settings for Open, 3 Medium and 3 Medium Base',()=>{
  for(const [device,sampler] of [['cpu','dpmpp_3m_sde'],['mps','dpmpp_3m_sde'],['xpu','dpmpp_3m_sde'],['cuda','dpmpp_3m_sde_gpu']]){
    const catalog=audioCatalog(fixture(),device);
    for(const [id,steps,cfg,expected] of [[model,8,1,'lcm'],[model+'-base',50,7,'lcm'],['stable-audio-open',50,4.98,sampler]]){
      const result=prepareAudio(catalog,{...request,model:id});
      const {graph,recipe}=result;
      assert.equal(graph[6].inputs.steps,steps);
      assert.equal(graph[6].inputs.cfg,cfg);
      assert.equal(graph[6].inputs.seed,request.seed);
      assert.equal(graph[6].inputs.sampler_name,expected);
      assert.equal(graph[6].inputs.scheduler,expected==='lcm'?'simple':'exponential');
      assert.deepEqual(graph[5].inputs,{seconds:10,batch_size:1});
      assert.deepEqual(graph[7].inputs,{samples:['6',0],vae:['1',2]});
      assert.equal(recipe.kind,'audio');
      assert.equal(recipe.prompt,prompt);
      assert.equal(recipe.settings.random,false);
      assert.equal(recipe.settings.seed,result.seed);
      assert.equal(recipe.settings.format,'flac');
      assert.equal(recipe.settings.steps,steps);
    }
  }
});
test('prompt and safe model path come from different sources, saved format uses Comfy dynamic input syntax',()=>{
  const catalog=audioCatalog(fixture());
  for(const format of ['mp3','flac','opus']){
    const {graph}=prepareAudio(catalog,{...request,format,filename_prefix:'elsewhere',graph:{},checkpoint:'not-this',steps:2000});
    assert.equal(graph[1].inputs.ckpt_name,'audio/'+checkpoint);
    assert.equal(graph[2].inputs.clip_name,'nested\\'+encoder);
    assert.equal(graph[3].inputs.text,prompt);
    assert.equal(graph[4].inputs.text,'');
    assert.equal(graph[6].inputs.steps,8);
    assert.equal(graph[8].class_type,'SaveAudioAdvanced');
    assert.equal(graph[8].inputs.filename_prefix,'H3_Studio/audio-'+model);
    assert.equal(graph[8].inputs.format,format);
    assert.equal(graph[8].inputs['format.quality'],({mp3:'V0',opus:'128k'})[format]);
  }
});
test('reject unsupported durations, prompts, seeds, modes, and references before enqueue',()=>{
  const catalog=audioCatalog(fixture());
  for(const bad of [{kind:'video'},{model:'unknown'},{seed:-1},{seed:2**54},{seed:7.5},{seconds:151},{seconds:'5.2'},
    {seconds:'0'},{seconds:NaN},{model:'stable-audio-open',seconds:48},{prompt:'  '},{prompt:'x'.repeat(4001)},
    {mode:'omni'},{refs:[{}]},{first:{}},{guides:[{}]},{random:'false'}]){
    assert.throws(()=>prepareAudio(catalog,{...request,...bad}));
  }
  const zero=prepareAudio(catalog,{...request,seed:0,seconds:150});
  assert.equal(zero.seed,0);
  assert.equal(zero.graph[5].inputs.seconds,150);
  const fresh=prepareAudio(catalog,{...request,random:true});
  assert.ok(Number.isSafeInteger(fresh.seed));
  assert.equal(fresh.seed,fresh.graph[6].inputs.seed);
  assert.equal(fresh.seed,fresh.recipe.settings.seed);
});
test('a Director recipe preserves fixed seeds and format while allowing a scene duration override',()=>{
  const catalog=audioCatalog(fixture());
  const first=prepareAudio(catalog,{...request,format:'opus'});
  const restored=prepareAudio(catalog,{...first.recipe,seconds:14});
  assert.equal(restored.seed,request.seed);
  assert.equal(restored.graph[8].inputs.format,'opus');
  assert.equal(restored.graph[5].inputs.seconds,14);
  assert.equal(first.recipe.settings.seconds,10);
});
test('library filters non-audio, stale file matches and unrelated folders',()=>{
  const file={filename:'result.flac',subfolder:'H3_Studio'};
  const recent=[{file,id:'job1',kind:'audio',finished:1000,recipe:{prompt}}];
  const item={...file,kind:'audio',modified:1000};
  const disk=[item,{...item,filename:'../elsewhere.mp3'},{...item,subfolder:'Other'},
    {...item,filename:'frame.png'},{...item,kind:'image'},{...item,filename:'louder.opus',modified:4000}];
  const records=audioRecords(recent,disk);
  assert.equal(records.length,2);
  assert.equal(records[0].file.filename,'louder.opus');
  assert.equal(records[1].recipe.prompt,prompt);
  assert.equal(audioRecords(recent,[{...item,modified:15000}])[0].recipe,undefined);
  assert.equal(audioRecords(recent,[{...item,jobId:'replaced'}])[0].recipe,undefined);
  assert.equal(audioRecords(recent,[]).length,0);
  assert.equal(audioRecords(recent,undefined).length,1);
});
