import test from 'node:test';
import assert from 'node:assert/strict';
import {parallel,pressure} from '../local_generation_studio/web/capacity.mjs';
const unit=1024**3;
function host(ram=128,free=90,gpu=32,headroom=30,name='GPU'){
  return {system:{ram_total:ram*unit,ram_free:free*unit},devices:[{type:'cuda',name,vram_total:gpu*unit,vram_free:headroom*unit}]};
}
const image={kind:'image'},video={kind:'video'};
test('No telemetry or low memory holds a job',()=>{
  assert(pressure(null,image));
  assert.match(pressure(host(128,.5),image),/Low RAM/);
  assert.match(pressure(host(128,80,32,.1),video),/Low VRAM/);
  assert.equal(pressure(host(),video),'');
});
test('Parallel eligibility requires compatible devices with headroom',()=>{
  assert(parallel(host(),host(),image,video));
  assert(!parallel(host(),host(),video,video));
  assert(!parallel(host(),host(128,68),video,image));
  assert(!parallel(host(),host(128,98,32,30,'different'),image,video));
  assert(!parallel(host(),host(),{...video,solo:true},image));
  assert(!parallel(host(),host(128,90,32,2),image,image));
  assert(!parallel(host(),null,video,image));
  assert(parallel(host(256,160,48,45),host(256,160,48,46),video,video));
});
