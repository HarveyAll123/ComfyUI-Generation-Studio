import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {workspaceAction} from '../local_generation_studio/web/chat-actions.mjs';

test('explicit navigation resolves only known Studio pages',()=>{
  const pages={
    phone:['Open Phone','Please open the Phone remote tab.','Pair my iPhone','Can you connect my phone to my PC?','Hubungkan HP saya','Sambungkan ponsel saya ke komputer'],
    queue:['Show me the generation queue','Open queued jobs','Tampilkan antrean'],
    director:['Go to Director','Buka tab Director'],
    audio:['Switch to Audio','Buka Audio'],
    image:['Open the image editor','Buka gambar'],
    video:['Show video workspace','Buka video'],
    models:['Open Models','Show me model settings'],
    language:['Open Language models','Go to LLM settings','Open chat model settings','Buka pengaturan model bahasa'],
    library:['Open Library','Show my history'],
    workflow:['Open Workflow','Take me to ComfyUI']
  };
  for(const [target,cases] of Object.entries(pages))for(const q of cases){
    const action=workspaceAction(q);
    assert.equal(action?.target,target,q);
    assert.equal(action.open,true,q);
    assert.deepEqual(Object.keys(action).sort(),['label','open','target','text']);
    assert.ok(action.label&&action.text);
  }
});

test('phone guidance stays in Chat and pairing remains a manual action',()=>{
  const answers=[
    ['How do I connect my Android phone?',/Request access/],
    ['Help me connect my phone',/Enable remote/],
    ['Can you help me with my phone?',/Pair a phone/],
    ['My phone can’t connect to Studio',/Rescan/],
    ['Bagaimana cara menghubungkan HP saya?',/Pindai QR/],
    ['Approve my phone',/six digits/],
    ['How do I unpair my phone?',/Forget this computer/],
    ['Turn off phone remote',/Turn off/],
    ['How can I connect to my phone from outside?',/private VPN/],
    ['How do I reconnect my iPhone without scanning the QR again?',/Reconnect when Studio opens/],
    ['How to hide previews on my phone?',/Hide all/],
    ['How do I download a result on my phone?',/My jobs/],
    ['Cara hapus koneksi HP?',/Trusted devices/]
  ];
  for(const [q,expected] of answers){
    const a=workspaceAction(q);
    assert.equal(a?.target,'phone',q);
    assert.equal(a.open,false,q);
    assert.match(a.text,expected,q);
  }
  assert.equal(workspaceAction('How do I use Director?').open,false);
  assert.equal(workspaceAction('Where is my Library?').open,false);
});

test('creative requests, quotations and unrelated devices remain in ordinary Chat',()=>{
  for(const q of [
    null,3,'','hi','Generate a video of a phone connecting to Studio','Create a storyboard for Director',
    'Open Director and write a storyboard','Generate a video with this boy 15s using pika h3',
    'Write a story about pairing a phone','Buatkan cerita tentang ponsel','Show me a video of my phone',
    'Pair my phone with the car','How do I connect my phone to my TV?','How does a phone camera work?',
    'Do not open Director','Don’t pair my phone','Jangan buka pengaturan model','"Open Library"',
    'Open @Image1','Open https://example.org/','Open my files','My phone is dead','Why is the sky blue?'
  ])assert.equal(workspaceAction(q),null,String(q));
});
