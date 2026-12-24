import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {chatRanges} from '../local_generation_studio/web/chat-highlight.mjs';

test('Chat aliases preserve original offsets and check file type as well as number',()=>{
  const text='🎥 @image_1 and @Image-1, @VIDEO1 with @Audio_1.';
  const refs=[{tag:'@Image-1'},{tag:'@Audio-1'},{tag:'@Video-2'}];
  const actual=chatRanges(text,refs).map(({start,end,tag,matched})=>[text.slice(start,end),tag,matched]);
  assert.deepEqual(actual,[
    ['@image_1','@Image-1',true],['@Image-1','@Image-1',true],
    ['@VIDEO1','@Video-1',false],['@Audio_1','@Audio-1',true]
  ]);
});

test('only the current Chat attachments can satisfy a tag',()=>{
  const text='Use @Image1';
  assert.equal(chatRanges(text,[])[0].matched,false);
  assert.equal(chatRanges(text,[{tag:'@Image-1'}])[0].matched,true);
  assert.equal(chatRanges(text,[{tag:'@Image-1',missing:true}])[0].matched,false);
  assert.deepEqual(chatRanges('files/@Image1 @Video1.mov me@Audio1.net @Image- @Audio1x @Video',[]),[]);
});
