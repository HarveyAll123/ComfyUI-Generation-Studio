import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareAssistantMemory} from '../local_generation_studio/web/chat-capacity.mjs';

const GiB=2**30;
test('a split model may share RAM and free VRAM on auto while CPU mode still needs full RAM',async t=>{
  fixture(t,{loaded:false,ram:30,gpu:12});
  await prepareAssistantMemory(35*GiB,'auto',4096);
  await assert.rejects(prepareAssistantMemory(35*GiB,'cpu',4096),/Low RAM/);
  await assert.rejects(prepareAssistantMemory(38*GiB,'auto',4096),/Low RAM/);
});
function fixture(t,{loaded=true,active=false,ram=90,gpu=12,cached=0}={}){
  const requests=[];
  let freed=false;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const path=url.split('/').pop();
    requests.push({path,body:opts.body&&JSON.parse(opts.body)});
    const json=data=>Response.json(data);
    if(path==='system_stats')return json({system:{ram_free:(freed?98:ram)*GiB},
      devices:[{type:'cuda',vram_total:32*GiB,vram_free:(freed?30:gpu)*GiB,torch_vram_free:(freed?0:cached)*GiB}]});
    if(path==='capacity'){
      assert.equal(opts.headers['X-Studio-Assistant'],'1');
      return json({loaded});
    }
    if(path==='queue')return json({queue_running:active?[{}]:[],queue_pending:[]});
    assert.equal(path,'free');
    freed=true;
    return new Response();
  });
  return requests;
}

test('a fitting LLM and an explicit CPU profile leave the render cache alone',async t=>{
  const seen=fixture(t);
  await prepareAssistantMemory(5*GiB,'auto',4096);
  await prepareAssistantMemory(30*GiB,'cpu',4096);
  assert.deepEqual(seen.map(x=>x.path),['system_stats','system_stats']);
});
test('a GPU handoff checks the queue and reauthorizes before releasing idle weights',async t=>{
  const seen=fixture(t,{gpu:26,cached:10});
  let releases=0,approved=false;
  const check=()=>{};
  check.authorize=async()=>{approved=true};
  await prepareAssistantMemory(19*GiB,'auto',4096,check,()=>{assert(approved);releases++});
  assert.equal(releases,1);
  assert.deepEqual(seen.map(x=>x.path),['system_stats','capacity','queue','free','system_stats']);
  assert.deepEqual(seen.at(-2).body,{unload_models:true,free_memory:false});
});
test('low RAM can release an idle graph cache and re-check available memory',async t=>{
  const seen=fixture(t,{ram:14});
  await prepareAssistantMemory(20*GiB,'auto',4096);
  assert.deepEqual(seen.at(-2).body,{unload_models:true,free_memory:true});
});
test('no cache changes when work is active or phone permission has changed',async t=>{
  const seen=fixture(t,{active:true});
  await assert.rejects(prepareAssistantMemory(20*GiB,'auto',4096),/queue/);
  assert(!seen.some(x=>x.path==='free'));
  t.mock.restoreAll();
  const idle=fixture(t),check=()=>{};
  check.authorize=async()=>{throw Error('Device removed')};
  await assert.rejects(prepareAssistantMemory(20*GiB,'auto',4096,check),/Device removed/);
  assert(!idle.some(x=>x.path==='free'));
});
test('honor headroom and leave unrelated GPU users alone',async t=>{
  const seen=fixture(t,{loaded:false,gpu:1});
  await assert.rejects(prepareAssistantMemory(20*GiB,'auto',4096),/Low VRAM/);
  assert(!seen.some(x=>x.path==='free'));
});

test('LM Studio manages streamed weights while keeping the idle-only handoff',async t=>{
  const seen=fixture(t,{loaded:false,ram:7,gpu:12});
  await prepareAssistantMemory(35*GiB,'auto',8192,()=>{},()=>{},true);
  assert.deepEqual(seen.map(x=>x.path),['system_stats','capacity']);
  t.mock.restoreAll();
  const busy=fixture(t,{active:true,ram:7});
  await assert.rejects(prepareAssistantMemory(35*GiB,'auto',8192,()=>{},()=>{},true),/queue/);
  assert(!busy.some(x=>x.path==='free'));
});
