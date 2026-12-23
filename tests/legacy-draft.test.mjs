import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createGraph,template,frameCount,dimensions} from '../local_generation_studio/web/graph.mjs';
import {legacyDraft} from '../local_generation_studio/web/legacy-draft.mjs';
import {matchCatalog} from '../local_generation_studio/web/catalog.mjs';

const image={type:'image',path:'H3_Studio/source (1).png',width:1920,height:1080};
const image2={...image,path:'H3_Studio/style.jpg'};
const video={type:'video',path:'H3_Studio/movie.mp4',sound:true,duration:4};
const sound={type:'audio',path:'H3_Studio/score.wav',duration:4};
const fileOnly=({type,path})=>({type,path});
function fixture(changes={}){
  const state={kind:'image',model:'h3',mode:'text',ratio:'3:2',pixels:2048,prompt:'Trees at dawn',
    refs:[],guides:[],random:true,seconds:7,steps:25,audio:true,draft:false,...changes};
  const {kind,model,mode}=state;
  if(model==='qwen-turbo')state.profile={kind,id:model,modes:[mode]};
  const base=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/'+template(state)+'.json',import.meta.url)));
  const graph=createGraph(base,state,914);
  const id='test-id',file={filename:model+'-'+mode+'_00001_.'+(kind==='video'?'mp4':'png'),subfolder:'H3_Studio'};
  const save=kind==='video'?'92':model.startsWith('qwen')?'461':'9';
  const entry={prompt:[2,id,graph],outputs:{[save]:{images:[{...file,type:'output'}]}},status:{completed:true,status_str:'success'}};
  return {state,graph,save,entry,record:{id,kind,model,mode,file}};
}

for(const model of ['h3','qwen','qwen-turbo']){
  test(model+' text, ratio, pixel preset and seed recover with or without a stored job ID',()=>{
    const {entry,record,graph}=fixture({model});
    const result=legacyDraft(entry,record);
    assert.deepEqual(result,{kind:'image',model,mode:'text',prompt:'Trees at dawn',
      settings:{autoRatio:false,ratio:'3:2',pixels:2048,seed:914},refs:[],first:null,last:null,guides:[]});
    assert.deepEqual(legacyDraft({...entry,prompt:[0,null,graph]},{kind:'image',file:record.file}),result);
  });
  test(model+' edit restores ordered references, labels and the actual rounded canvas',()=>{
    const {entry,record,state}=fixture({model,mode:'edit',refs:[image,image2],prompt:'Apply @Image-2 to @Image-1',
      editResolution:'custom',editWidth:1175,editHeight:740});
    const original=structuredClone(entry);
    const result=legacyDraft(entry,record);
    assert.deepEqual(result.refs,[fileOnly(image),fileOnly(image2)]);
    assert.equal(result.prompt,state.prompt);
    assert.deepEqual(result.settings,{seed:914,autoRatio:false,ratio:'source',editResolution:'custom',editWidth:1184,editHeight:736});
    assert.deepEqual(dimensions({...state,...result.settings}),dimensions(state));
    assert.deepEqual(entry,original);
  });
}

test('Source-sized edits use the source shape instead of reinterpreting a prompt hint',()=>{
  for(const [model,resolution] of [['h3',0],['qwen',0],['qwen',1536]]){
    const {entry,record}=fixture({model,mode:'edit',refs:[image],autoRatio:false,ratio:'source',editResolution:resolution,prompt:'Vertical lights'});
    assert.deepEqual(legacyDraft(entry,record).settings,{seed:914,autoRatio:false,ratio:'source',editResolution:resolution});
  }
});

for(const model of ['h3','pika']){
  for(const mode of ['text','frames','omni']){
    test(model+' '+mode+' video restores connected inputs, actual resolution and seconds',()=>{
      const frames=mode==='frames',omni=mode==='omni';
      const guides=mode!=='text'&&model==='h3'?[{...image,index:12},{...image2,index:105}]:[];
      const {record,entry,state,graph,save}=fixture({kind:'video',model,mode,draft:true,audio:frames,steps:16,
        ratio:'9:16',first:frames?image:null,last:frames?image2:null,guides,detail:true,
        refs:omni?[sound,video,image]:[],prompt:omni?'Blend @Image-1 with @Video-1, @Audio-1 and @Audio-2':'A night sky'});
      const result=legacyDraft(entry,record);
      assert.equal(result.prompt,state.prompt);
      assert.equal(result.mode,mode);
      assert.equal(result.model,model);
      assert.equal(result.kind,'video');
      assert.deepEqual(result.settings,{seed:914,autoRatio:false,ratio:'9:16',draft:true,autoDuration:false,
        seconds:7,audio:frames,...(model==='h3'?{steps:16}:{}),...(omni?{detail:true}:{})});
      assert.equal(frameCount(result.settings),graph[136].inputs.length);
      assert.deepEqual(result.first,frames?fileOnly(image):null);
      assert.deepEqual(result.last,frames?fileOnly(image2):null);
      assert.deepEqual(result.refs,omni?[fileOnly(image),{...fileOnly(video),sound:true},fileOnly(sound)]:[]);
      assert.deepEqual(result.guides,guides.map(g=>({...fileOnly(g),index:g.index})));
      for(const group of ['images','videos','gifs']){
        const metadata={prompt:[0,null,graph],outputs:{[save]:{[group]:entry.outputs[save].images}}};
        assert.deepEqual(legacyDraft(metadata,{kind:'video',file:record.file}),result);
      }
    });
  }
}

test('A guide alone is sufficient for H3 Frames, and muted reference videos stay muted',()=>{
  const guideOnly=fixture({kind:'video',mode:'frames',guides:[{...image,index:0}]});
  assert.equal(legacyDraft(guideOnly.entry,guideOnly.record).guides[0].index,0);
  const muted=fixture({kind:'video',mode:'omni',refs:[{...video,sound:false}],audio:false});
  const restored=legacyDraft(muted.entry,muted.record);
  assert.equal(restored.refs[0].sound,false);
  assert.equal(restored.settings.audio,false);
});

test('A mismatch in the job, output, save node, mode or media kind prevents reuse',()=>{
  const {entry,record}=fixture();
  for(const changes of [
    {id:'some-other-job'},{model:'qwen'},{mode:'edit'},{kind:'video'},
    {file:{...record.file,filename:'another.png'}},{file:{...record.file,subfolder:'elsewhere'}}
  ])assert.equal(legacyDraft(entry,{...record,...changes}),null);
  assert.equal(legacyDraft({...entry,status:{completed:false}},record),null);
  assert.equal(legacyDraft({...entry,outputs:{'38':entry.outputs[9]}},record),null);
  assert.equal(legacyDraft({...entry,outputs:{9:entry.outputs[9],38:entry.outputs[9]}},record),null);
  for(const invalid of [null,{},[],{prompt:[1,record.id,{}]}, {...entry,prompt:null}]){
    assert.equal(legacyDraft(invalid,record),null);
  }
  entry.outputs[9].images[0].type='temp';
  assert.equal(legacyDraft(entry,record),null);
});

test('Reject all unsafe inputs instead of partially restoring a prompt',()=>{
  const {entry,record,graph}=fixture({mode:'edit',refs:[image,image2]});
  for(const path of ['https://host/input.png','H3_Studio/../../secret.png','H3_Studio/%2fhidden.png',
    'H3_Studio/sub/file.png','H3_Studio/a.png [output]','H3_Studio/secret.exe','H3_Studio/test.mp4',
    'C:\\fake.png','H3_Studio/..\\hidden.png','other/image.png','H3_Studio/img.png\n']){
    graph[1001].inputs.image=path;
    assert.equal(legacyDraft(entry,record),null,path);
  }
});

test('Disconnected files are ignored, disconnected conditioning and cyclic guide inputs fail closed',()=>{
  const {entry,record,graph}=fixture({kind:'video',mode:'frames',guides:[{...image,index:1}]});
  graph[2000]={class_type:'LoadImage',inputs:{image:'out-of-scope.png'}};
  const restored=legacyDraft(entry,record);
  assert.equal(restored.guides.length,1);
  assert.equal(restored.guides[0].path,image.path);
  graph[1001].inputs.positive=['1001',0];
  assert.equal(legacyDraft(entry,record),null);
  graph[126].inputs.conditioning=['2000',0];
  assert.equal(legacyDraft(entry,record),null);
});

const weights={
  diffusion_models:['wan2.2_ti2v_5B_fp16','wan2.2_i2v_high_noise_14B_fp16','wan2.2_i2v_low_noise_14B_fp16',
    'wan2.2_t2v_high_noise_14B_fp16','wan2.2_t2v_low_noise_14B_fp16','flux-2-klein-4b','flux1-schnell','z_image_turbo_bf16'],
  checkpoints:['custom model','flux1-dev-fp8'],
  text_encoders:['qwen_3_4b','clip_l','t5xxl_fp16','umt5_xxl_fp16'],
  vae:['flux2-vae','ae','wan_2.1_vae','wan2.2_vae']
};
const files=Object.fromEntries(Object.entries(weights).map(([k,names])=>[k,names.map(n=>n+'.safetensors')]));
const profiles=matchCatalog(files,{has:()=>true},{devices:[],system:{}},
  {headers:{'checkpoints/custom model.safetensors':'sdxl'}}).ready;
test('Additional Studio recipe fixtures are present',()=>assert.equal(profiles.length,8));
for(const profile of profiles)for(const mode of profile.modes){
  test('Restore '+profile.id+' '+mode+' from a connected Studio recipe',()=>{
    const {id:model,kind}=profile;
    const refs=mode==='edit'?[image]:[];
    const prompt=refs.length&&profile.family==='klein'?'Keep @Image-1':'A lighthouse';
    const state={profile,model,mode,kind,prompt,random:true,pixels:1024,draft:true,ratio:'4:3',
      autoRatio:false,editResolution:768,seconds:3,denoise:.65,refs,guides:[],
      first:mode==='frames'?image:null,last:mode==='frames'&&profile.last?image2:null};
    const graph=createGraph(null,state,825);
    const save=Object.keys(graph).find(k=>graph[k].class_type.startsWith('Save'));
    const file={filename:'output_00001_.'+(kind==='image'?'png':'mp4'),subfolder:'H3_Studio'};
    const entry={prompt:[0,null,graph],outputs:{[save]:{images:[{...file,type:'output'}]}}};
    const draft=legacyDraft(entry,{kind,file,model});
    assert.equal(draft.model,model);
    assert.equal(draft.prompt,prompt);
    assert.equal(draft.settings.seed,825);
    assert.equal(draft.settings.autoRatio,false);
    if(mode==='edit'){
      assert.deepEqual(draft.refs,refs.map(fileOnly));
      assert.deepEqual(dimensions({...state,...draft.settings}),dimensions(state));
      if(profile.tag==='source')assert.equal(draft.settings.denoise,.65);
    }else assert.equal(draft.settings.ratio,'4:3');
    if(kind==='video'){
      assert.equal(draft.settings.draft,true);
      assert.equal(draft.settings.seconds,3);
      assert.deepEqual(draft.first,state.first&&fileOnly(state.first));
      assert.deepEqual(draft.last,state.last&&fileOnly(state.last));
    }
  });
}

