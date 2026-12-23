import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {matchCatalog,deviceInfo} from '../local_generation_studio/web/catalog.mjs';
const device={devices:[{type:'cuda',name:'RTX 5090'}],system:{os:'win32'}};
const all={has:()=>true};
const files={
  diffusion_models:['minimax_h3_fl2va_pruned_int8_convrot.safetensors','minimax_h3_ref2va_pruned_int8_convrot.safetensors'],
  text_encoders:['qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'],
  vae:['minimax_h3_video_vae_int8_convrot.safetensors'],
  loras:['pika_h3_flex_fl2va_v1_bf16.safetensors']
};
test('Omni and sound require their own components',()=>{
  const pika=matchCatalog(files,all,device).ready.find(p=>p.id==='pika');
  assert.deepEqual(pika.modes,['text','frames']);assert.equal(pika.audio,false);
  const full=structuredClone(files);
  full.vae.push('minimax_h3_audio_vae_fp32.safetensors');
  full.loras.push('pika_h3_flex_ref2va_v1_bf16.safetensors');
  const complete=matchCatalog(full,all,device).ready.find(p=>p.id==='pika');
  assert(complete.audio&&complete.modes.includes('omni'));
});
test('Arm CPU mode does not select an NVIDIA-specific encoder',()=>{
  const cpu={devices:[{type:'cpu',name:'CPU'}],system:{os:'win32'}};
  assert(deviceInfo(cpu,{machine:'ARM64'}).snap);
  assert.equal(matchCatalog(files,all,cpu).ready.length,0);
});
