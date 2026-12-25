import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {editSize,editPresets,largeImage} from '../local_generation_studio/web/edit-size.mjs';
import {createGraph,dimensions,issue} from '../local_generation_studio/web/graph.mjs';
import {matchCatalog} from '../local_generation_studio/web/catalog.mjs';

const graph=name=>JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/'+name+'.json',import.meta.url)));
const h3=graph('h3-image'),qwen=graph('qwen-edit');
const source={type:'image',width:1920,height:1080,path:'source.png'};
const style={...source,width:800,height:1200,path:'style.png'};
const base={kind:'image',mode:'edit',model:'h3',prompt:'Keep the lighting',random:true,
  refs:[source,style],guides:[],pixels:2048,editResolution:0,autoRatio:true,ratio:'1:1'};
const manual={...base,autoRatio:false,ratio:'16:9',editResolution:1024};
const custom={...base,editResolution:'custom',editWidth:'1281',editHeight:'729'};
const shape=({width,height})=>[width,height];
const nodes=(g,type)=>Object.values(g).filter(n=>n.class_type===type).map(n=>n.inputs);

test('H3 defaults to the native reference dimensions and can readjust the canvas without cropping refs',()=>{
  assert.deepEqual(editSize(base).output,[1920,1088]);
  assert.deepEqual(shape(createGraph(h3,base,42)[32].inputs),[0,0]);
  const small={...base,refs:[{...source,width:400,height:300}]};
  assert.deepEqual(editSize(small).output,[1376,1024]);
  const state={...manual,prompt:'Vertical image of @Image-2'};
  const g=createGraph(h3,state,42),n=g[32].inputs;
  assert.deepEqual(shape(n),[1376,768]);
  assert.equal(n.prompt,'Vertical image of <Picture 2>');
  assert.equal(g[n['images.image_0'][0]].inputs.image,source.path);
  assert.equal(g[n['images.image_1'][0]].inputs.image,style.path);
  assert.equal(nodes(g,'ImageScale').length,0);
  assert.equal(editSize(state).cropped,false);
});

test('Auto follows explicit sizing, with aspect ratio and resolution independently overridable',()=>{
  const state={...base,prompt:'Use a 1536 × 1024 canvas'};
  assert.deepEqual(dimensions(state),[1536,1024]);
  assert.deepEqual(dimensions({...state,editResolution:1024}),[1248,832]);
  assert.deepEqual(dimensions({...state,autoRatio:false,ratio:'1:1'}),[1248,1248]);
  assert.deepEqual(dimensions({...base,prompt:'Vertical poster',autoRatio:false,ratio:'source'}),[0,0]);
  assert.deepEqual(dimensions({...base,prompt:'Use 4:5',editResolution:1024}),[928,1152]);
  assert.deepEqual(dimensions({...base,prompt:'A portrait in a mountainous landscape'}),[0,0]);
});

test('Auto applies output and size requests before the source while honoring manual fields',()=>{
  const attached={...source,width:1080,height:1920};
  const state={...base,refs:[attached],prompt:'Change this 9:16 image to 16:9 at max resolution'};
  assert.equal(editSize(state).promptPixels,4096);
  assert.equal(editSize(state).ratio,'16:9');
  assert.deepEqual(shape(createGraph(h3,state,14)[32].inputs),[5472,3072]);
  const small={...state,prompt:'Output 16:9 from 9:16 at minimum resolution'};
  assert.equal(editSize(small).promptPixels,512);
  assert.deepEqual(editSize(small).output,[672,384]);
  assert.deepEqual(editSize({...state,editResolution:1024}).output,[1376,768]);
  assert.deepEqual(editSize({...state,autoRatio:false,ratio:'1:1'}).output,[4096,4096]);
  const q={...state,model:'qwen',profile:{canScale:false},prompt:'16:9 maximum resolution'};
  assert.equal(editSize(q).qwenResolution,2048);
  assert.equal(editSize(q).ratio,'source');
});

test('Custom dimensions take priority and are validated before submission',()=>{
  const state={...custom,prompt:'Vertical, 2048x2048'};
  assert.deepEqual(editSize(state).output,[1280,736]);
  assert.deepEqual(shape(createGraph(h3,state,2)[32].inputs),[1280,736]);
  for(const editWidth of ['',0,-1,127,256.2,8193,Infinity]){
    assert.throws(()=>createGraph(h3,{...custom,editWidth},2),/width and height/);
  }
  assert.match(issue({...custom,model:'qwen',editWidth:3000,editHeight:3000}),/MP limit/);
  assert.equal(issue({...custom,refs:[]}), 'Choose the picture you want to edit.');
  assert(largeImage({...base,editResolution:4096}));
  assert(!largeImage({...base,pixels:4096,editResolution:1024}));
  assert.equal(editPresets(base).at(-1),4096);
  assert.equal(editPresets({...base,model:'qwen'}).at(-1),2048);
});

test('Qwen preserves its native latent link and uses its own resolution setting for the source ratio',()=>{
  const s={...base,model:'qwen'};
  assert.equal(createGraph(qwen,s,42)[474].inputs.resolution,0);
  const state={...s,editResolution:1024};
  const g=createGraph(qwen,state,42);
  assert.equal(g[474].inputs.resolution,1024);
  assert.deepEqual(g[458].inputs.latent_image,['474',2]);
  assert.equal(nodes(g,'ImageScale').length,0);
  assert.deepEqual(editSize(state).output,[1376,768]);
  assert.deepEqual(editSize({...s,refs:[{...source,width:1040,height:1008}]}).output,[1024,1024]);
});

for(const model of ['qwen','qwen-turbo'])test(model+' scales only the first input when the output shape changes',()=>{
  const profile={kind:'image',id:model,modes:['edit'],maxPixels:2048};
  const state={...manual,model,profile,ratio:'9:16'};
  const g=createGraph(qwen,state,1),n=g[474].inputs;
  const scaled=g[n['images.image_1'][0]];
  assert.equal(scaled.class_type,'ImageScale');
  assert.equal(scaled.inputs.crop,'center');
  assert.deepEqual(shape(scaled.inputs),[768,1376]);
  assert.equal(g[scaled.inputs.image[0]].inputs.image,source.path);
  assert.equal(g[n['images.image_2'][0]].inputs.image,style.path);
  assert.equal(n.resolution,0);
  assert.deepEqual(g[458].inputs.latent_image,['474',2]);
  assert(editSize(state).cropped);
  profile.canScale=false;
  assert.match(issue(state),/ImageScale/);
  assert.equal(issue({...state,ratio:'source'}),'');
});

const all={has:()=>true},hardware={devices:[],system:{}};
const weights={
  diffusion_models:['minimax_h3_image_pruned_bf16.safetensors','qwen_image_2.1_bf16.safetensors'],
  text_encoders:['qwen3vl_32b_minimax_h3_bf16.safetensors','qwen3vl_8b_bf16.safetensors'],
  vae:['minimax_h3_image_vae_fp16.safetensors','qwen_image_2.1_vae_bf16.safetensors']
};
const schema=fields=>({input:{required:fields}});
const fields={clip:['CLIP'],prompt:['STRING'],images:['IMAGE']};
const profileFor=(model,types,has=all)=>matchCatalog(weights,has,hardware,{},types).ready.find(p=>p.id===model);

test('Detect missing reference fields without losing Create or disabling another model',()=>{
  const types={MiniMaxH3ImageConditioning:schema({width:['INT'],height:['INT']}),
    TextEncodeQwenImage21:schema({...fields,resolution:['INT']})};
  assert.deepEqual(profileFor('h3',types).modes,['text']);
  assert.deepEqual(profileFor('qwen',types).modes,['text','edit']);
});

test('Source-only nodes ignore framing cues and never receive unsupported dimensions',()=>{
  const types={MiniMaxH3ImageConditioning:schema(fields),TextEncodeQwenImage21:schema(fields)};
  for(const model of ['h3','qwen']){
    const profile=profileFor(model,types);
    const state={...base,model,profile,prompt:'Vertical layout, 640x960'};
    const size=editSize(state);
    assert.equal(size.caps.ratio,false);
    assert.equal(size.caps.resolution,false);
    assert.equal(size.ratio,'source');
    const g=createGraph(model==='h3'?h3:qwen,state,42);
    const inputs=g[model==='h3'?32:474].inputs;
    for(const key of ['width','height','resolution'])assert(!(key in inputs));
    assert.equal(nodes(g,'ImageScale').length,0);
    assert.throws(()=>createGraph(model==='h3'?h3:qwen,{...state,editResolution:1024},42));
  }
});

test('A missing or incompatible ImageScale keeps only native Qwen presets while H3 still accepts dimensions',()=>{
  const scale={image:['IMAGE'],width:['INT'],height:['INT'],upscale_method:[['lanczos']],crop:[['disabled']]};
  const types={TextEncodeQwenImage21:schema({...fields,resolution:['INT']}),ImageScale:schema(scale)};
  for(const available of [all,{has:n=>n!=='ImageScale'}]){
    const profile=profileFor('qwen',types,available);
    const state={...base,profile,model:'qwen',prompt:'Vertical layout',editResolution:1024};
    assert.equal(editSize(state).caps.ratio,false);
    assert.equal(editSize(state).caps.resolution,true);
    const g=createGraph(qwen,state,23);
    assert.equal(g[474].inputs.resolution,1024);
    assert.equal(nodes(g,'ImageScale').length,0);
    assert.equal(editSize({...custom,profile:profileFor('h3',types,available)}).warning,'');
  }
  scale.crop=[['center','disabled']];
  assert.equal(profileFor('qwen',types).canScale,true);
});

test('Klein uses identical dimensions in the sampler and scheduler and retains both reference latents',()=>{
  const [profile]=matchCatalog({diffusion_models:['flux-2-klein-4b.safetensors'],
    text_encoders:['qwen_3_4b.safetensors'],vae:['flux2-vae.safetensors']},all,hardware).ready;
  const s={...base,model:profile.id,profile};
  assert.equal(nodes(createGraph(null,s,7),'GetImageSize').length,1);
  const g=createGraph(null,{...manual,profile,model:profile.id},7);
  for(const type of ['EmptyFlux2LatentImage','Flux2Scheduler']){
    assert.deepEqual(shape(nodes(g,type)[0]),[1376,768]);
  }
  assert.equal(nodes(g,'GetImageSize').length,0);
  assert.equal(nodes(g,'VAEEncode').length,2);
});

test('Qwen warns for small real center crops and rejects an empty crop',()=>{
  const s={...custom,model:'qwen',editWidth:1920,editHeight:1088};
  assert(editSize(s).cropped);
  assert(!editSize({...s,refs:[{...source,height:1088}]}).cropped);
  assert.match(issue({...s,editWidth:128,editHeight:4096,refs:[{...source,height:8}]}),/closer to the source/);
});

for(const family of ['sdxl','sd1'])test(family+' scales the source before encoding and retains edit strength',()=>{
  const [profile]=matchCatalog({checkpoints:['custom.safetensors']},all,hardware,
    {headers:{'checkpoints/custom.safetensors':family}}).ready;
  const state={...base,model:profile.id,profile,refs:[source],denoise:0.65};
  const side=family==='sdxl'?1024:512;
  const tagged=createGraph(null,{...state,prompt:'Recolor @image_1 with subtle golden light'},42);
  assert.equal(tagged[2].inputs.text,'Recolor the source image with subtle golden light');
  assert.equal(tagged[11].inputs.image,source.path);
  assert.match(issue({...state,prompt:'Edit @Image2'}),/@Image-2/);
  assert.equal(editPresets(state).at(-1),side);
  assert.equal(createGraph(null,state,42)[10].class_type,'ImageScaleToTotalPixels');
  const g=createGraph(null,{...state,autoRatio:false,ratio:'1:1',editResolution:side},42);
  assert.deepEqual(shape(g[10].inputs),[side,side]);
  assert.equal(g[10].class_type,'ImageScale');
  assert.deepEqual(g[4].inputs.pixels,['10',0]);
  assert.equal(g[5].inputs.denoise,0.65);
});
