import test from 'node:test';
import assert from 'node:assert/strict';
import {libraryPage,pageSize} from '../local_generation_studio/web/order.mjs';

const item=(filename,modified,kind='image')=>({kind,file:{filename},modified});
const files=[item('Test-10.png',300),item('Test-2.png',100),
  {...item('Demo.mp4',200,'video'),modelName:'Pika H3'}];
const names=options=>libraryPage(files,options).items.map(r=>r.file.filename);

test('Search works for filenames and models within the selected type',()=>{
  assert.deepEqual(names({kind:'all'}),['Test-10.png','Demo.mp4','Test-2.png']);
  assert.deepEqual(names({kind:'image',query:'TEST'}),['Test-10.png','Test-2.png']);
  assert.deepEqual(names({kind:'video',query:'  pika '}),['Demo.mp4']);
  assert.deepEqual(names({kind:'image',query:'demo'}),[]);
});

test('Date and numeric filename orders are independent and preserve the source list',()=>{
  assert.deepEqual(names({sort:'oldest'}),['Test-2.png','Demo.mp4','Test-10.png']);
  assert.deepEqual(names({sort:'name-asc'}),['Demo.mp4','Test-2.png','Test-10.png']);
  assert.deepEqual(names({sort:'name-desc'}),['Test-10.png','Test-2.png','Demo.mp4']);
  assert.equal(files[0].file.filename,'Test-10.png');
});

test('Filtering and ordering happen before paging the whole folder',()=>{
  const many=Array.from({length:1027},(_,i)=>item(i+'.png',i+1));
  assert.equal(libraryPage(many).items.length,pageSize);
  assert.equal(libraryPage(many,{query:'0.png'}).total,103);
  assert.equal(libraryPage(many,{sort:'oldest'}).items[0].file.filename,'0.png');
  const last=libraryPage(many,{page:8888});
  assert.equal(last.index,last.pages-1);
  assert.equal(last.items.at(-1).file.filename,'0.png');
  const none=libraryPage(many,{kind:'video',page:8});
  assert.equal(none.pages,0);assert.equal(none.index,0);assert.deepEqual(none.items,[]);
});

