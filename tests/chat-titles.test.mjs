import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {autoTitle,extractTitle,wantsTitle} from '../local_generation_studio/web/chat-titles.mjs';

const user=(content,files=[])=>({role:'user',content,files});
const reply=content=>({role:'assistant',content});
const title=(...messages)=>autoTitle({messages});

test('automatic titles ignore stale editor replies, greetings and acknowledgements',()=>{
  assert.equal(title(),'New chat');
  assert.equal(title(user('Hi!'),reply('Ten seconds of rain on a roof.')),'Greeting');
  assert.equal(title(user('Hello!'),reply('Hello.'),user('ok'),user('Please make a video of a moonlit harbor.')),'Moonlit harbor · Video');
});

test('first concrete topic stays stable across follow-ups and revisions',()=>{
  const messages=[user('Can you create a storyboard?'),reply('What subject?'),user('A train through the Alps.')];
  assert.equal(title(...messages),'Train through the Alps · Storyboard');
  assert.equal(title(...messages,user('Make it warmer.'),reply('A new story')),'Train through the Alps · Storyboard');
});

test('titles remove media tags and request text without including private filenames',()=>{
  assert.equal(title(user('Make an image of sunrise over Bali using @Image_1')),'Sunrise over Bali · Image');
  assert.equal(title(user('Create an image of a plaza with @Image-1 and @Audio-1.')),'Plaza · Image');
  assert.equal(title(user('Use @Video-3',['@Video-3 · private.mp4'])),'Video reference');
  assert.equal(title(user('Hi, how are you?'),user('@Image-1, @Image-2, please help me create an image of a foggy forest.')),'Foggy forest · Image');
  assert.equal(title(user('@Audio1',['@Audio-1 · test.wav'])),'Audio reference');
  assert.equal(title(user('Halo, bisa tolong buatkan cerita tentang desa di awan?')),'Desa di awan · Cerita');
  assert.equal(title(user('Makasih!'),user('Bikin video tentang hutan hujan.')),'Hutan hujan · Video');
});

test('titles stay compact on long, multiline and non-Latin briefs',()=>{
  const long=title(user('🦊 A fox\nwalking through   a quiet forest on the first morning of spring.'));
  assert.ok(Array.from(long).length<=48);
  assert.match(long,/^🦊 A fox walking through .*…$/);
  assert.equal(title(user('東京の夜景')),'東京の夜景');
});

test('an open-ended request waits for a subject, keeping the relevant format',()=>{
  assert.equal(title(user('Do you have an idea for a 15s scene'),reply('What kind of scene?'),
    user('generate a video with this boy 15s using pika h3')),'Boy · Video');
  assert.equal(title(user('Minta ide untuk adegan 15 detik.'),reply('Ada tema?'),
    user('Buatkan video tentang **seorang anak bermain di pantai** 15 detik pakai Pika H3.')),
    'Anak bermain di pantai · Video');
  assert.equal(title(user('Can you give me an idea for a video?'),user('**A misty forest** with @image_2')),
    'Misty forest · Video');
  assert.equal(title(user('## Draft a storyboard about _spring in Japan_')),'Spring in Japan · Storyboard');
});

test('only ask for a model title after two meaningful user turns, including this one',()=>{
  const thread={messages:[user('Hello!'),reply('What are we making?'),user('ok'),user('@image_1')]};
  assert.equal(wantsTitle(thread,'Do you have any ideas for a short video?'),false);
  thread.messages.push(user('Do you have any ideas for a short video?'),reply('What subject?'));
  for(const prompt of ['Hi there!', 'Halo, apa kabar?', 'Okay', 'Thanks!', '@Video-2', '  '])
    assert.equal(wantsTitle(thread,prompt),false,prompt);
  const prompt='A little boy meeting a fox in the forest.';
  assert.equal(wantsTitle(thread,prompt),true);
  assert.equal(wantsTitle({messages:[user('Ada ide untuk adegan?')]},'Tentang matahari terbit.'),true);
  assert.equal(wantsTitle({...thread,title:'Manual title'},prompt),false);
  assert.equal(wantsTitle({...thread,autoTitle:'Saved title'},prompt),false);
});

test('title metadata is a single leading line, preserving media routing and JSON',()=>{
  for(const body of ['[[studio:video]] A misty forest with @Image-1.','[{"prompt":"A quiet night."}]','[[title:second]]\nBody']){
    assert.deepEqual(extractTitle('  [[title: **Night on the river** with @Image-1 ]]\r\n'+body),
      {title:'Night on the river',reply:body});
  }
  assert.deepEqual(extractTitle('[[title:東京の夜景]]\n本文'),{title:'東京の夜景',reply:'本文'});
  assert.ok(Array.from(extractTitle('[[title:'+'Wide blue sky '.repeat(8)+']]\nText').title).length<=48);
});

test('reject malformed and unsafe metadata without losing the actual answer',()=>{
  for(const body of ['A normal answer','An example\n[[title:Later]]\nBody','[[title:missing\nBody',
    '[[title:Example]] more text','[[title:Example]] [[studio:video]]\nVideo prompt']){
    assert.deepEqual(extractTitle(body),{title:'',reply:body});
  }
  for(const invalid of ['','  ','---','**@image_1**','<b>Title</b>','private.png','Short topic','https://example.org']){
    assert.deepEqual(extractTitle('[[title:'+invalid+']]\nKeep this.'),{title:'',reply:'Keep this.'});
  }
});

test('local models can send a bare title or just a title as their whole reply',()=>{
  const title='Corridor Scene Video';
  for(const heading of ['[[Corridor Scene Video]]','**[[Corridor Scene Video]]**',
    '## [[Corridor Scene Video]]','[[title:Corridor Scene Video]]']){
    const body='[[studio:video]] Follow a lantern into a corridor.';
    assert.deepEqual(extractTitle(heading+'\r\n'+body),{title,reply:body});
    assert.deepEqual(extractTitle(heading),{title,reply:title});
  }
  assert.deepEqual(extractTitle('[[Pemandangan di Lorong]]\nAngin sepoi-sepoi.'),
    {title:'Pemandangan di Lorong',reply:'Angin sepoi-sepoi.'});
});

test('bare title detection preserves ordinary links, data, code and routing fields',()=>{
  for(const reply of ['The title is [[Corridor Scene Video]].','[[Corridor Scene Video]] in this example.',
    'Here is the example.\n[[Corridor Scene Video]]','\x60[[Corridor Scene Video]]\x60',
    '\x60\x60\x60markdown\n[[Corridor Scene Video]]\n\x60\x60\x60','[[studio:video]]\nPrompt.',
    '[[Image-1]]','[[1,2],[3,4]]','[["A title"]]','[[true]]','[[example.png]]\nText.',
    '[[https://example.org/My Page]]\nText.'])
    assert.deepEqual(extractTitle(reply),{title:'',reply});
});
