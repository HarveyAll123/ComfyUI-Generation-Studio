import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMentions} from '../local_generation_studio/web/graph.mjs';

// Only the shared icon initializer runs at import. Parsing needs no page or media.
globalThis.document={querySelectorAll:()=>[]};
const {mentionRanges}=await import('../local_generation_studio/web/mentions.mjs');
delete globalThis.document;

const image=()=>({type:'image'});
const edit={kind:'image',mode:'edit',model:'h3',refs:[image()]};
const omni={kind:'video',mode:'omni',model:'h3',refs:[image(),{type:'video',sound:true}]};
function missing(state,prompt){
  return mentionRanges({...state,prompt}).filter(r=>!r.matched).map(({start,end})=>prompt.slice(start,end));
}

test('Green and red spans preserve the typed spelling and order for every media type',()=>{
  const text='🎞️ @image_1, @Video-1 + @audio1\n@IMAGE1 @Image2 [Missing Video-1] @Audio-2';
  const ranges=mentionRanges(omni,text);
  assert.deepEqual(ranges.map(({start,end,matched})=>[text.slice(start,end),matched]),[
    ['@image_1',true],['@Video-1',true],['@audio1',true],['@IMAGE1',true],
    ['@Image2',false],['[Missing Video-1]',false],['@Audio-2',false]
  ]);
});

test('Attaching, replacing and removing a file only changes the matching tag status',()=>{
  const flags=refs=>mentionRanges({...omni,refs},'@Image1 @Video1 @Audio1').map(r=>r.matched);
  const video={type:'video',sound:false},audio={type:'audio'};
  assert.deepEqual(flags([image(),video,audio]),[true,true,true]);
  assert.deepEqual(flags([image(),{...video,missing:true},audio]),[true,false,true]);
  assert.deepEqual(flags([video,audio]),[false,true,true]);
  assert.deepEqual(flags([image(),video]),[true,true,false]);
  assert.deepEqual(mentionRanges(edit,'@ @Image- contact@image1.org /@Image1.jpg'),[]);
});

test('Original character offsets survive emoji, mixed-case aliases and pasted canonical text',()=>{
  const text='🎞️ use @image_1, @image2, @Video-10 and\n@AUDIO_1, then @Image2.';
  assert.deepEqual(missing(edit,text),['@image2','@Video-10','@AUDIO_1','@Image2']);
  const pasted=normalizeMentions(text);
  assert.deepEqual(missing(edit,pasted),['@Image-2','@Video-10','@Audio-1','@Image-2']);
  assert.equal(edit.refs.length,1);
});

test('Only the active mode and attached files supply numbered aliases',()=>{
  const text='@Image1 @Video-1 @audio_1 @Audio-2';
  assert.deepEqual(missing(omni,text),['@Audio-2']);
  assert.deepEqual(missing({...omni,refs:[...omni.refs,{type:'audio'}]},text),[]);
  for(const state of [{...edit,mode:'text'},{...omni,mode:'text'},{...omni,mode:'frames',guides:[image()]},{...edit,refs:[]}]){
    assert.deepEqual(missing(state,text),text.split(' '));
  }
  for(const state of [{...edit,profile:{tag:'source'}},{...omni,mode:'frames',first:image()}]){
    assert.deepEqual(missing(state,text),text.split(' ').slice(1));
  }
  const frames={...omni,mode:'frames',first:image(),last:image()};
  assert.deepEqual(missing(frames,'@image1 @Image_2 @Image3'),['@Image3']);
  assert.deepEqual(missing({...frames,first:null},'@IMAGE_1 @Image2'),['@Image2']);
  assert.deepEqual(missing({...frames,first:{missing:true}},'@Image1 @Image_2'),['@Image1']);
});

test('Missing Reuse files reserve their old numbers but cannot fulfill a reference',()=>{
  const refs=[{type:'image',missing:true},image(),{type:'video',missing:true,sound:true},{type:'audio'}];
  const text='@Image-1 @Image-2 @Video1 @Audio1 @Audio2';
  assert.deepEqual(missing({...omni,refs},text),['@Image-1','@Video1','@Audio1']);
  assert.deepEqual(missing({...omni,refs:refs.map(r=>({...r,missing:false}))},text),[]);
});

test('Deletion markers stay red even if another attachment has the same number',()=>{
  const text='[Missing Image-1] @Image-1 @Video2 [Missing Audio-1] [Missing Video-1]';
  assert.deepEqual(missing(omni,text),['[Missing Image-1]','@Video2','[Missing Audio-1]','[Missing Video-1]']);
});

test('Respect graph boundaries and leave incomplete aliases, filenames, URLs and email alone',()=>{
  const text='@ @Imag @Image- image_2 a@image2.org word@image2 /@video1.jpg @Audio1.wav @image2_extra @image2-test @Video8abc';
  assert.deepEqual(missing(edit,text),[]);
  assert.deepEqual(missing(edit,'See (@Image-2), then @video2!'),['@Image-2','@video2']);
});

