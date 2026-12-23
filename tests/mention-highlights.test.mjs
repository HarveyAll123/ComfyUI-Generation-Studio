import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMentions} from '../local_generation_studio/web/graph.mjs';

// Only the shared icon initializer runs at import. Parsing needs no page or media.
globalThis.document={querySelectorAll:()=>[]};
const {missingMentions}=await import('../local_generation_studio/web/mentions.mjs');
delete globalThis.document;

const image=()=>({type:'image'});
const edit={kind:'image',mode:'edit',model:'h3',refs:[image()]};
const omni={kind:'video',mode:'omni',model:'h3',refs:[image(),{type:'video',sound:true}]};
function missing(state,prompt){
  return missingMentions({...state,prompt}).map(({start,end})=>prompt.slice(start,end));
}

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
  for(const state of [{...edit,mode:'text'},{...omni,mode:'text'},{...omni,mode:'frames',first:image()},
                      {...edit,profile:{tag:'source'}},{...edit,refs:[]}]){
    assert.deepEqual(missing(state,text),text.split(' '));
  }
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

