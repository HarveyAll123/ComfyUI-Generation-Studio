import test from 'node:test';
import assert from 'node:assert/strict';
import {matchCatalog} from '../local_generation_studio/web/catalog.mjs';
import {createGraph,resolveAuto,dimensions,frameCount} from '../local_generation_studio/web/graph.mjs';
import {editSize} from '../local_generation_studio/web/edit-size.mjs';
const types=new Set(['SaveVideo','SaveImage','LoadImage','StudioH3Image','StudioFastMetalVideo']);
const pack=(device='mps',ready=true)=>matchCatalog({},types,{devices:[{type:device}]},{appleEngines:{
  fastmetal:{files:['local/model.safetensors'],ready},h3image:{files:['local/image.safetensors'],ready}
}});
const state=kind=>({kind,profile:pack().ready.find(x=>x.kind===kind),model:kind==='image'?'h3':'fastmetal-5b',
 mode:'text',seed:12,random:false,prompt:'A lighthouse',ratio:kind==='image'?'1:1':'16:9',seconds:5,draft:false,pixels:2048,refs:[],guides:[],autoDuration:true,autoRatio:true,autoResolution:true});
test('MLX requires complete local workers and native Apple Metal',()=>{
  assert.deepEqual(pack('cuda').ready,[]);assert.deepEqual(pack('mps',false).ready,[]);
  assert.equal(pack().ready.length,2);
});
test('FastMetal creates a local 121-frame shot and saves through Comfy',()=>{
  const s=state('video');Object.assign(s,resolveAuto(s));
  assert.deepEqual(dimensions(s),[1280,720]);assert.equal(frameCount(s),121);
  const g=createGraph({},s,123);
  assert.equal(g[1].class_type,'StudioFastMetalVideo');assert.equal(g[1].inputs.seed,123);
  assert.equal(g[2].class_type,'SaveVideo');assert.equal(g[1].inputs.seconds,5);
});
test('MiniMax 2K and an edit keep ordered local references',()=>{
  let s=state('image');Object.assign(s,resolveAuto(s));
  assert.deepEqual(dimensions(s),[2048,2048]);
  let g=createGraph({},s,12);
  assert.equal(g[1].class_type,'StudioH3Image');assert.equal(g[1].inputs.width,2048);
  assert.equal(g[2].class_type,'SaveImage');
  Object.assign(s,{mode:'edit',ratio:'source',editResolution:'custom',editWidth:1536,editHeight:1024,
    refs:['a.png','b.png'].map(path=>({type:'image',path,width:2048,height:2048}))});
  assert.deepEqual(editSize(s).canvas,[1536,1024]);
  g=createGraph({},s,42);
  assert.equal(g[3].inputs.image,'a.png');assert.equal(g[4].inputs.image,'b.png');
  assert.deepEqual(g[1].inputs.reference_2,['4',0]);
});
test('Quick edit keeps the 2K canvas, preserves aspect and allows full inputs',()=>{
  types.add('ImageScale');
  const s=state('image');
  types.delete('ImageScale');
  Object.assign(s,{mode:'edit',editResolution:'custom',editWidth:2048,editHeight:2048,refs:[
    {type:'image',path:'one.png',width:3000,height:2000},
    {type:'image',path:'two.png',width:512,height:512}
  ]});
  const g=createGraph({},s,42);
  assert.deepEqual(g[1].inputs.reference_1,['5',0]);
  assert.deepEqual(g[1].inputs.reference_2,['4',0]);
  assert.equal(g[1].inputs.width,2048);
  assert.equal(g[5].class_type,'ImageScale');
  assert.deepEqual(g[5].inputs,{image:['3',0],width:1536,height:1024,upscale_method:'lanczos',crop:'disabled'});
  assert.equal(g[6],undefined);
  const full=createGraph({},{...s,referenceDetail:'full'},42);
  assert.deepEqual(full[1].inputs.reference_1,['3',0]);
  assert.equal(full[5],undefined);
});
test('Automatic MLX quick edit targets 1.5K, honors explicit 2K and preserves full-input sizing',()=>{
  types.add('ImageScale');
  const s=state('image');
  types.delete('ImageScale');
  Object.assign(s,{mode:'edit',ratio:'source',refs:[{type:'image',path:'tower.png',width:2048,height:2048}]});
  assert.deepEqual(dimensions(s),[1536,1536]);
  assert.deepEqual(dimensions({...s,editResolution:2048}),[2048,2048]);
  assert.deepEqual(dimensions({...s,prompt:'Paint it red at 2K'}),[2048,2048]);
  assert.deepEqual(dimensions({...s,referenceDetail:'full'}),[2048,2048]);
});
test('15 seconds is five unique shots at 24fps and only used when requested',()=>{
  const s=state('video');
  assert.equal(resolveAuto(s).seconds,5);
  assert.equal(resolveAuto({...s,prompt:'A lighthouse for 7 seconds'}).seconds,5);
  s.prompt='A lighthouse for 15 seconds';
  assert.equal(resolveAuto(s).seconds,15);
  s.autoDuration=false;s.seconds=15;
  s.prompt=['Dawn','Surf','Cliff','Tower','Night'].join('\n---\n');
  const g=createGraph({},s,42);
  assert.equal(frameCount(s),360);
  assert.deepEqual(dimensions(s),[1280,720]);
  assert.equal(g[1].inputs.sequence_15s,true);
  assert.equal(g[1].inputs.seconds,3);
  assert.throws(()=>createGraph({},{...s,prompt:'Dawn\n---\nNight'},42),/five shot/);
  assert.equal(createGraph({},{...s,seconds:5},42)[1].inputs.sequence_15s,undefined);
});
test('Local area editing composites a full resolution crop into the untouched original',()=>{
  const extra=['ImageScale','ImageCrop','ImageCompositeMasked','SolidMask','FeatherMask'];
  extra.forEach(k=>types.add(k));
  const s=state('image');
  extra.forEach(k=>types.delete(k));
  Object.assign(s,{mode:'edit',referenceDetail:'area',areaPosition:2,refs:[
    {path:'tower.png',type:'image',width:2048,height:2048}
  ]});
  assert.deepEqual(dimensions(s),[2048,2048]);
  const g=createGraph({},s,42);
  assert.deepEqual(g[4].inputs,{image:['3',0],width:1024,height:1024,x:1024,y:0});
  assert.equal(g[1].inputs.width,1024);
  assert.equal(g[6].inputs.right,0);
  assert.equal(g[6].inputs.left,64);
  assert.equal(g[7].inputs.resize_source,false);
  assert.deepEqual(g[2].inputs.images,['7',0]);
  assert.throws(()=>createGraph({ ...g },{...s,refs:[...s.refs,...s.refs]},42),/exactly one/);
});
