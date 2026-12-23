import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {captureDraft,draftSettings,resolveDraft} from '../local_generation_studio/web/drafts.mjs';
import {createGraph,issue} from '../local_generation_studio/web/graph.mjs';

const photo={path:'H3_Studio/sun.png',type:'image',width:1300,height:900,nickname:'cove',
  file:{name:'sun.png',bytes:'private'},url:'blob:local',uploading:true};
const state={kind:'image',mode:'edit',model:'h3',prompt:'  @image_1 in blue\n<sky> & gold.  ',
  refs:[photo],guides:[],first:photo,last:photo,autoRatio:false,ratio:'4:5',editResolution:1024,
  random:false,seed:510,profile:{id:'h3',modes:['edit'],kind:'image',build(){}}};
const file={filename:'h3-edit_00001_.png',subfolder:'H3_Studio'};
const record={id:'uuid-1',kind:'image',model:'h3',mode:'edit',file,finished:10000};
const signal=()=>new AbortController().signal;

test('saved prompt preserves original tags, seed of this variation and portable media attributes',async()=>{
  const recipe=captureDraft(state,511);
  assert.equal(recipe.prompt,state.prompt);
  assert.equal(recipe.settings.seed,511);
  assert.equal(recipe.settings.random,false);
  assert.deepEqual(recipe.refs,[{name:'sun.png',path:photo.path,type:'image',width:1300,height:900,nickname:'cove'}]);
  assert.deepEqual([recipe.first,recipe.last,recipe.guides],[null,null,[]]);
  assert.deepEqual(draftSettings({...recipe.settings,profile:{},kind:'video',refs:[],prompt:'bad'}),recipe.settings);
  const saved=JSON.parse(JSON.stringify({...record,recipe}));
  assert.deepEqual(await resolveDraft(saved,signal()),{recipe,recovered:false});
});
test('only active frame slots and guides are saved',()=>{
  const frames={...state,kind:'video',mode:'frames',guides:[{...photo,index:26}],profile:{last:false}};
  const d=captureDraft(frames,99);
  assert.equal(d.first.path,photo.path);
  assert.equal(d.last,null);
  assert.equal(d.guides[0].index,26);
  assert.equal(d.refs.length,0);
  const quiet=captureDraft({...frames,mode:'text'},99);
  assert.deepEqual([quiet.guides,quiet.refs,quiet.first,quiet.last],[[],[],null,null]);
});
test('missing media cannot generate even when untagged, but other files can be repaired first',()=>{
  const missing={missing:true,type:'video',duration:0};
  const omni={kind:'video',mode:'omni',model:'h3',refs:[missing,missing],guides:[],prompt:'waves',seconds:6,random:true};
  assert.match(issue(omni),/missing attachments/);
  assert.equal(issue(omni,false),'');
  assert.match(issue({...omni,mode:'frames',first:{...photo,missing:true}}),/missing attachments/);
  assert.match(issue({...state,refs:[{...photo,missing:true}],prompt:'Clouds'}),/missing attachments/);
});
function legacyFixture(){
  const base=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/h3-image.json',import.meta.url)));
  const graph=createGraph(base,{...state,profile:undefined},510);
  const history={prompt:[1,record.id,graph],outputs:{9:{images:[{...file,type:'output'}]}}};
  return {graph,history};
}
test('older results resolve from the matching history row, including the worker',async t=>{
  const {history}=legacyFixture();
  const calls=[];
  t.mock.method(globalThis,'fetch',async path=>{
    calls.push(path);
    return {ok:true,json:async()=>({[record.id]:history})};
  });
  const result=await resolveDraft({...record,worker:true},signal());
  assert.deepEqual(calls,['/api/generation-studio/worker/history/uuid-1']);
  assert.equal(result.recovered,true);
  assert.equal(result.recipe.prompt,state.prompt.trim().replace('@image_1','@Image-1'));
});
test('old output with no job id can use embedded metadata without executing its graph',async t=>{
  const {graph}=legacyFixture(),calls=[];
  t.mock.method(globalThis,'fetch',async path=>{
    calls.push(path);
    return {ok:true,json:async()=>({graph,saveNodeId:'9'})};
  });
  const result=await resolveDraft({file,kind:'image',id:'H3_Studio/'+file.filename},signal());
  assert.deepEqual(calls,['/api/generation-studio/library-metadata?filename='+file.filename]);
  assert.equal(result.recipe.refs[0].path,photo.path);
  assert.equal(result.recipe.settings.seed,510);
});
test('a stale filename, cancelled selection and invalid subfolder do not reveal cached prompts',async t=>{
  const controller=new AbortController();
  controller.abort();
  const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected request')});
  const saved={...record,recipe:captureDraft(state,510)};
  assert.equal(await resolveDraft({...saved,modified:20000},controller.signal),null);
  assert.equal(await resolveDraft({...saved,file:{...file,subfolder:'elsewhere'}},signal()),null);
  assert.equal(mock.mock.callCount(),0);
});
