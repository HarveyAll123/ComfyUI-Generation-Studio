import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {promptSeconds,timingRequest} from '../local_generation_studio/web/prompt-time.mjs';
import {planRender} from '../local_generation_studio/web/chat-render-settings.mjs';

const fifteen=text=>{
  assert.deepEqual(timingRequest(text),{seconds:15,count:1},text);
  assert.equal(promptSeconds(text,5,15),15,text);
};

test('video timing survives model suffixes, reference indices, ratios and phone punctuation',()=>{
  for(const text of [
    'Generate a corridor scene video using HyperFlow H3 - 15s',
    'Pika H3—15 seconds', 'HyperFlow H3 — 15s, 16:9',
    'Make a video with @Image-1 - 15s', 'Make a video @image1 -15s',
    'Use @Video_2 — 15 s', 'Generate a 16:9 15s clip', 'Make video 16:9,15s', 'Create a 9:16 15-second scene',
    'A 15‑second video', 'A 15–second clip', 'HyperFlow H3 - fifteen seconds'
  ])fifteen(text);
  const models=[{kind:'video',id:'hyperflow',name:'HyperFlow H3 Flash',seconds:[5,10,15],modes:['text']}];
  const plan=planRender({kind:'video',question:'Generate a video using HyperFlow H3 - 15s',models});
  assert.equal(plan.seconds,15);
  assert.equal(plan.model,'hyperflow');
  assert.equal(plan.parts,undefined);
});

test('output duration wins over timestamps, scene beats and reference lengths',()=>{
  for(const text of [
    'At 5s turn right. Make a 15s video.', 'At 5s turn right. Make it 15s in 16:9.',
    'A 15-second video. At 5s the lights flicker.',
    '0s: pan, 5s: pause, 10s: turn. 15s total.',
    '15s video, 0s-5s hold still, 5s-15s pan right.',
    '15s clip. 0.0s – 5.0s stop, 5.0s – 15.0s run.',
    '15s clip. At 00:05s turn left.',
    'First five seconds in shadow. Total duration: 15s.',
    'Generate a 15s video from the 5s clip.',
    'Use a 5s video as reference for a 15s video.',
    '15s video with a 5s opening shot.',
    'Generate a video, 15s instead of 5s.',
    '5s clip. Change the duration to 15s.',
    '5s → 15s', 'from 5s to 15s', 'Last 5s pan out. 15s video.',
    'Buat video dari 5 detik menjadi 15 detik.'
  ])fifteen(text);
});

test('genuine conflicts, scene multipliers and invalid totals still require resolution',()=>{
  for(const text of ['a 5s video or a 15s video','duration 5s or 8s','7 seconds or 8 seconds',
    'Generate a 20s video with two 15s scenes','30s total, two 10s scenes'])
    assert.throws(()=>timingRequest(text),/one total/,text);
  for(const text of ['Generate a 0 second clip','Duration: 15.5s'])
    assert.throws(()=>timingRequest(text),/whole seconds/,text);
  for(const text of ['0-5s arrival, 5–10s pause, 10 – 15s walk','1/60s shutter','using HyperFlow H3, 16:9'])
    assert.equal(timingRequest(text).seconds,undefined,text);
  assert.deepEqual(timingRequest('3 scenes of 5s each, total 15s'),{seconds:15,count:3});
  assert.deepEqual(timingRequest('1m30s'),{seconds:90,count:1});
});
