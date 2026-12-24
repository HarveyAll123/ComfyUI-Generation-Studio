import {test} from 'node:test';
import assert from 'node:assert/strict';
import {directorAction} from '../local_generation_studio/web/chat-director.mjs';

test('plain requests remain in Chat, explicit Director commands append or review',()=>{
  const groups={
    create:['Use Director to make a 45s video.', 'In Director, create 4 scenes of the sea.', 'Create a storyboard in Director about a train.','Please make a 3-scene storyboard for Director.',
      'Make a shot list and send it to Director','Director, create three scenes about a lighthouse.',
      'Buatkan storyboard di Director tentang desa di awan','Add a new shot to Director about a river'],
    append:['Send this storyboard to Director','Add it to my Director','Take these scenes into Director',
      'Please send the edited plan to Director.','Kirim adegan ini ke Director','Director, use this plan'],
    project:['Generate project','Queue the entire Director project','Review all shots','Render the whole project','Proses semua adegan'],
    selected:['Generate selected shots','Director, queue selected','Review the selected scenes in Director'],
    status:['Director status','Show my Director render progress','What’s the status of this project?','How many shots in Director are ready?','Cek progres proyek'],
    help:['How do I use Director?','Director help','Cara menggunakan Director?'],
    preview:['Build a preview','Make a preview of my project','Build preview in Director'],
    export:['Export film','Export the Director project as MP4','Export MP4','Ekspor proyek']
  };
  for(const [action,questions] of Object.entries(groups))for(const q of questions)assert.equal(directorAction(q),action,q);
  for(const q of ['Plan a storyboard for Director', 'Help me create a video in Director', 'Create a storyboard about a train.','Generate a video of a film director on set.',
    'Don’t send this storyboard to Director','Send this to Director later','Make a storyboard in Director but show me first',
    'How do I render my Director project?','Can you queue the whole project?','Create a draft only for Director',
    'Generate a 15s video about a director and a crew','Use my phone to play a movie', 'Create a new project in Director.', 'Use Director','Open Director',
    'Generate a sound effect','Write a poem about progress in a small town','Delete all shots in Director.',''])
    assert.equal(directorAction(q),null,q);
});

// Mount the real Director with a hidden workspace. Recording dialog controls
// lets the test verify that Chat cannot queue or export until review.
test('Director Chat commands validate all scenes, preserve existing shots and use the review dialog',async t=>{
  const calls=[],dialogs=[];
  let data,full=false;
  const fake=tag=>{
    const node={tag,items:[],append(...items){this.items.push(...items)},replaceChildren(...items){this.items=items},
      showModal(){this.open=true},close(){this.open=false},querySelectorAll:()=>[]};
    if(tag==='dialog')dialogs.push(node);
    return node;
  };
  const mocks={
    localStorage:{getItem:()=>data,setItem(k,v){if(full)throw Error('quota');data=v}},
    document:{createElement:fake,createTextNode:text=>text,querySelectorAll:()=>[],body:fake('body'),addEventListener(){}},
    window:{addEventListener(){}},setInterval:()=>0
  };
  for(const [key,value] of Object.entries(mocks)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key]});
  }
  const {mountDirector}=await import('../local_generation_studio/web/director.mjs');
  const director=mountDirector({hidden:true},{
    models:()=>[{id:'pika',kind:'video',name:'Pika',modes:['omni','text','frames'],seconds:[5,10,15]}],
    jobs:()=>[],enqueue:s=>calls.push(s),toast(){},assistantBusy:()=>false,busy:()=>false
  });
  const scenes=[{kind:'video',title:'Station',prompt:'A waiting train.',seconds:5}];
  const ask=director.runChat;
  const project=()=>JSON.parse(data).projects[0];
  const {added}=ask('create',scenes);
  assert.equal(added.length,1);
  assert.equal(project().scenes[0].mode,'text');
  assert.match(ask('status').text,/0 of 1 shots ready/);
  assert.match(ask('help').text,/Generate project/);
  assert.match(ask('append',scenes,added).text,/already/);
  assert.equal(project().scenes.length,1);
  assert.throws(()=>ask('append',[...scenes,{kind:'video',prompt:''}]),/prompt/);
  assert.throws(()=>ask('create',Array(120).fill(scenes[0])),/120/);
  full=true;
  assert.throws(()=>ask('append',scenes),/storage/);
  full=false;
  assert.equal(director.project().shots.length,1);
  assert.throws(()=>ask('preview'),/Finish each/);
  assert.throws(()=>ask('export'),/Finish each/);
  for(const type of ['project','selected']){
    assert.match(ask(type).text,/Approve & queue/);
    assert.equal(dialogs[0].open,true);
    assert.equal(dialogs[0].items[0].textContent,'Review 1 job');
    assert.equal(project().plan,undefined);
    dialogs[0].close();
  }
  assert.deepEqual(calls,[]);
});
