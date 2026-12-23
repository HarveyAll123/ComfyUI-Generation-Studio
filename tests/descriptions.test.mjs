import test from 'node:test';
import assert from 'node:assert/strict';
import {referencePlan,createGraph} from '../local_generation_studio/web/graph.mjs';
import {readFileSync} from 'node:fs';

const image=(name,nickname)=>({type:'image',file:{name},nickname,path:'upload/'+name});
const photos=[image('boy-close-up.jpg'),image('scenery.png'),image('boy-standing.png')];
const blank=photos.map((_,i)=>image('IMG_'+(i+1)+'.png'));
const plan=(prompt,refs=photos,options={})=>referencePlan({mode:'edit',model:'h3',prompt,refs,...options});
const text='Follow the scenery image I attached and use these attached 2 images of the boy.';
test('Subject descriptions resolve in prompt order without moving the source',()=>{
  const p=plan(text);
  assert.deepEqual(p.described.map(x=>x.labels),[['@Image-2'],['@Image-1','@Image-3']]);
  assert.equal(p.prompt,'Follow the scenery image I attached (<Picture 2>) and use these attached 2 images of the boy (<Picture 1>, <Picture 3>).');
  assert.equal(plan('Use both photos of the boy').prompt,'Use both photos of the boy (<Picture 1>, <Picture 3>)');
  assert.match(plan('Use the two attached photos of the boy in a studio').prompt,/boy \(<Picture 1>, <Picture 3>\) in a studio/);
  assert.match(plan('Follow the photo of the scenery that I uploaded').prompt,/uploaded \(<Picture 2>\)$/);
  assert.match(plan('Use the attached landscape photo').prompt,/<Picture 2>/);
});
test('Exact counts can resolve anonymous files, ambiguous sets stay with the model',()=>{
  const pair='Use these attached 2 images of the boy';
  assert.equal(plan(pair,blank.slice(0,2)).prompt,pair+' (<Picture 1>, <Picture 2>)');
  assert.equal(plan(pair,blank).prompt,pair);
  for(const prompt of ['Follow the scenery image I attached','Use the image of the boy','Use the attached images of the boy','Follow the references']){
    assert.equal(plan(prompt,blank).prompt,prompt);
  }
  assert.equal(plan('Use the attached photo of the boy').described,undefined);
  assert.equal(plan('Use these 3 images of the boy',photos.slice(0,2)).described,undefined);
  assert.equal(plan('Use the scenery image I attached',[blank[0]]).described[0].reason,'count');
});
test('Draft names follow files through reordering and compile to each workflow’s tags',()=>{
  const labeled=blank.map((f,i)=>({...f,nickname:i===1?'scenery':'boy'}));
  const refs=[labeled[1],labeled[2],labeled[0]];
  const s={kind:'image',mode:'edit',model:'qwen',refs,prompt:text,random:true,editResolution:0};
  const graph=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/qwen-edit.json',import.meta.url)));
  const submitted=createGraph(graph,s,1)[474].inputs.prompt;
  assert.equal(submitted,'Follow the scenery image I attached (<image1>) and use these attached 2 images of the boy (<image2>, <image3>).');
  assert.equal(s.prompt,text);
  const profile={tag:'image'};
  assert.match(plan(text,refs,{model:'klein',profile}).prompt,/attached \(image1\).*boy \(image2, image3\)/);
  assert.equal(plan(text,refs,{profile:{tag:'source'}}).prompt,text);
  assert.equal(plan(text,refs,{mode:'text'}).prompt,text);
});
test('Explicit and positional references keep priority over filename guesses',()=>{
  assert.equal(plan('Use @Image-3 as the scenery image I attached').prompt,'Use <Picture 3> as the scenery image I attached');
  assert.equal(plan('Use the attached scenery image (@image_1)').prompt,'Use the attached scenery image (<Picture 1>)');
  assert.equal(plan('Use the first photo and the scenery image I attached').prompt,'Use the <Picture 1> and the scenery image I attached (<Picture 2>)');
  assert.equal(plan('Use @Image-1 and both photos of the boy').prompt,'Use <Picture 1> and both photos of the boy (<Picture 1>, <Picture 3>)');
  assert.equal(plan('Use the attached image_1.').prompt,'Use the attached image_1.');
  assert.equal(plan('Use a 6 second video').prompt,'Use a 6 second video');
});
test('Names match by media type, including audio numbered after a clip soundtrack',()=>{
  const refs=[...photos,{type:'video',file:{name:'dance.webm'},sound:true},{type:'audio',file:{name:'drums.wav'}}];
  const prompt='Use the dance video I attached with the attached drums audio clip.';
  assert.equal(plan(prompt,refs,{mode:'omni'}).prompt,'Use the dance video I attached (<Video 1>) with the attached drums audio clip (<Audio 2>).');
  assert.equal(plan(text,refs,{mode:'omni'}).prompt,plan(text).prompt);
});

