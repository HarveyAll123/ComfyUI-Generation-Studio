import test from 'node:test';
import assert from 'node:assert/strict';
import {extraModels} from '../local_generation_studio/web/extra.mjs';
import {editSize} from '../local_generation_studio/web/edit-size.mjs';
import {createGraph,dimensions,issue,ratios} from '../local_generation_studio/web/graph.mjs';
import {matchCatalog} from '../local_generation_studio/web/catalog.mjs';

const design='ming_image_0.2_design_',ling='ming_image_0.2_ling_mini_2.0_';
const files={
  diffusion_models:[design+'bf16.safetensors','Ming/'+design+'int8_convrot.safetensors'],
  text_encoders:[ling+'w4a8.safetensors','Ming/'+ling+'int8_convrot.safetensors'],
  vae:['ming_image_vae_bf16.safetensors']
};
const cuda={device:'cuda',supportsInt8:true,mingAttention:true};
const [profile]=extraModels(files,cuda);
const text={kind:'image',model:'ming',mode:'text',profile,prompt:'A poster titled "Arrival"',pixels:2048,ratio:'1:1',random:true};
const refs=Array.from({length:8},(_,i)=>({type:'image',path:'image-'+(i+1)+'.png',width:1920,height:1080}));
const edit={...text,mode:'edit',prompt:'Keep the colors',refs};
const shape=({width,height})=>[width,height];
const inputs=(g,type)=>Object.values(g).filter(n=>n.class_type===type).map(n=>n.inputs);
function single(g,type){
  const list=inputs(g,type);
  assert.equal(list.length,1,type);
  return list[0];
}

test('Ming Design uses matching 0.2 files and respects the device and enabled attention backend',()=>{
  assert.deepEqual(profile.modes,['text','edit']);
  assert.equal(profile.maxRefs,8);
  assert.equal(profile.maxPixels,2048);
  assert.equal(profile.stepCount,12);
  assert.equal(profile.family,'ming');
  assert.deepEqual(profile.missing,[]);
  assert.deepEqual(profile.weights,[files.diffusion_models[1],files.vae[0],files.text_encoders[1]]);
  for(const options of [{...cuda,mingAttention:false},{...cuda,supportsInt8:false},{device:'mps'},{device:'cpu'}]){
    const [p]=extraModels(files,options);
    assert(!p.nodes.includes('ModelAttentionBackend'));
    if(!options.supportsInt8)assert.equal(p.weights[0],files.diffusion_models[0]);
  }
  const [compact]=extraModels({...files,text_encoders:[files.text_encoders[0]]},cuda);
  assert.equal(compact.missing.length,0);
  const [missing]=extraModels({...files,text_encoders:['ming_image_0.1_ling_mini_2.0_int8_convrot.safetensors',
    ling+'layer_int8_convrot.safetensors'],vae:[]},cuda);
  assert.equal(missing.missing.length,2);
  assert.throws(()=>missing.build(text,42),/Missing/);
  assert.deepEqual(extraModels({...files,diffusion_models:[design+'layer_bf16.safetensors']},cuda),[]);
});

test('Ming text uses only the design encoder, positive conditioning and 12 Euler steps',()=>{
  const g=createGraph(null,text,42);
  assert.equal(single(g,'ModelAttentionBackend').attention,'comfy kitchen attention');
  assert.equal(single(g,'UNETLoader').unet_name,files.diffusion_models[1]);
  assert.deepEqual(single(g,'CLIPLoader'),{clip_name:files.text_encoders[1],type:'qwen_image',device:'default'});
  assert.equal(single(g,'CLIPTextEncode').text,text.prompt);
  assert.deepEqual(single(g,'KSamplerSelect'),{sampler_name:'euler'});
  assert.deepEqual(single(g,'EmptyLatentImage'),{width:2048,height:2048,batch_size:1});
  assert.deepEqual(single(g,'RandomNoise'),{noise_seed:42});
  const {model,conditioning}=single(g,'BasicGuider');
  assert.equal(g[conditioning[0]].class_type,'CLIPTextEncode');
  assert.equal(g[model[0]].class_type,'ModelSamplingFlux');
  assert.deepEqual(single(g,'BasicScheduler'),{model,scheduler:'simple',steps:12,denoise:1});
  assert.equal(g[single(g,'SaveImage').images[0]].class_type,'VAEDecode');
  assert.equal(inputs(g,'LoadImage').length,0);
  for(const ratio of ratios){
    const [w,h]=dimensions({...text,ratio});
    assert(w*h<=2048**2&&!(w%32)&&!(h%32));
  }
});

test('Ming edit uses one shared canvas and keeps the eight numbered reference inputs ordered',()=>{
  const g=createGraph(null,edit,48);
  const encoder=single(g,'TextEncodeMingImageEdit');
  assert.equal(encoder.prompt,edit.prompt);
  assert.deepEqual(encoder.vae,single(g,'VAEDecode').vae);
  assert.deepEqual(single(g,'SamplerLCM'),{s_noise:1.02,s_noise_end:1,noise_clip_std:0});
  const scaled=single(g,'ImageScale');
  assert.deepEqual(shape(scaled),[1920,1088]);
  assert.deepEqual(shape(scaled),shape(single(g,'ModelSamplingFlux')));
  assert.deepEqual(shape(scaled),shape(single(g,'EmptyLatentImage')));
  for(const [i,file] of refs.entries()){
    const node=g[encoder['images.image_'+(i+1)][0]];
    const load=i===0?g[node.inputs.image[0]]:node;
    assert.equal(load.class_type,'LoadImage');
    assert.equal(load.inputs.image,file.path);
  }
  assert.equal(inputs(g,'CLIPTextEncode').length,0);
  assert.equal(inputs(g,'KSamplerSelect').length,0);
  assert.match(issue({...edit,refs:[]}),/picture/);
  assert.match(issue({...edit,refs:[...refs,refs[0]]}),/Remove/);
  assert.match(issue({...edit,refs:[{type:'video'}]}),/images only/);
});

test('Ming resizes large sources, honors custom and prompted sizes, and reports center crops',()=>{
  const source={...edit,refs:[{...refs[0],width:5000,height:5000}]};
  assert.deepEqual(dimensions(source),[2048,2048]);
  const custom={...edit,editResolution:'custom',editWidth:1280,editHeight:832};
  assert.deepEqual(dimensions(custom),[1280,832]);
  assert(editSize(custom).cropped);
  assert.match(issue({...custom,editWidth:4096,editHeight:2048}),/MP limit/);
  const specified={...edit,prompt:'A 1024 x 1536 poster'};
  assert.deepEqual(dimensions(specified),[1024,1536]);
  const manual={...specified,autoRatio:false,ratio:'1:1',editResolution:1024};
  assert.deepEqual(dimensions(manual),[1024,1024]);
  assert.deepEqual(shape(single(createGraph(null,manual,1),'ImageScale')),[1024,1024]);
});

test('Ming text remains available when an editing node is unavailable',()=>{
  const nodes={has:name=>name!=='TextEncodeMingImageEdit'};
  const catalog=matchCatalog(files,nodes,{devices:[{type:'cuda',name:'RTX 5090'}]});
  const p=catalog.ready.find(x=>x.id==='ming');
  assert.deepEqual(p.modes,['text']);
  assert(p.blocked.edit.some(s=>s.includes('TextEncodeMingImageEdit')));
  assert.equal(single(createGraph(null,{...text,profile:p},2),'CLIPTextEncode').text,text.prompt);
});

test('Ming edits receive ordinary image numbers in the instruction, and the draft retains its tags',()=>{
  const s={...edit,prompt:'Apply the palette of @Image_2 to @image1'};
  assert.equal(single(createGraph(null,s,1),'TextEncodeMingImageEdit').prompt,'Apply the palette of image 2 to image 1');
  assert.equal(s.prompt,'Apply the palette of @Image_2 to @image1');
});
