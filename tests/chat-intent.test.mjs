import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {detectIntent} from '../local_generation_studio/web/chat-intent.mjs';

const draft={kind:'audio',prompt:'Rain on a metal roof',refs:[]};
const history=[{role:'user',content:'Create a video of a station.'},
  {role:'assistant',mode:'prompt',kind:'video',content:'Dolly across the railway station.'}];
const conversation={draft,history};
const chat={mode:'chat',kind:null,useEditor:false,greeting:false};

test('greetings ignore stale editor prompts and earlier drafts',()=>{
  for(const text of ['hi','Hi there!', 'Hey 👋', 'hello?', 'Halo!', 'Selamat siang.'])
    assert.deepEqual(detectIntent(text,conversation),{...chat,greeting:true},text);
  assert.deepEqual(detectIntent('',conversation),chat);
});

test('questions, analysis, stories and ambiguous requests remain conversational',()=>{
  for(const text of [
    'Why is my video so slow?', 'How do I make an image prompt?', 'What is a storyboard?',
    'Can you analyze this video?', 'Describe @Video_1', 'Any ideas for an image?',
    'Can you help with audio?', 'What do you hear in @Audio-1?', 'Do not create a video.',
    'I really like the image.', 'Video generation is slow.', 'Can I create a video?', 'Could I generate an image?', 'What about a better camera?',
    'Write a short story about a film director', 'Write a video script about a lake.',
    'Tulis cerita pendek tentang musik', 'Gimana cara buat video?', 'Jelaskan gambar ini.',
    'Thanks!', 'Rain over neon streets.'
  ])assert.deepEqual(detectIntent(text,conversation),chat,text);
});

test('clear production requests choose the requested medium, including conversions',()=>{
  const examples={
    image:['Create a photo of the station', 'Turn @Video2 into an image of a plane', 'Can you draw a castle?', 'Image of a pink fox',
      'Tolong buatkan gambar gunung.', 'Use @Video-2 to make a poster.'],
    video:['Animate @Image-1','Make a video with sound effects', 'A cinematic video of a harbor at dusk', 'Hi, create a music video.',
      'Bikin video 10 detik', 'Turn this story into a video', 'Image to video prompt',
      'Use the image to make a short video.', 'Can you write a 15s video prompt?'],
    audio:['Make an audio prompt for city rain','Generate sound effects for this clip.',
      'Create a soundscape using @Image_1','Tolong buat suara angin.']
  };
  for(const [kind,requests] of Object.entries(examples))for(const q of requests)
    assert.deepEqual(detectIntent(q,{draft}),{...chat,mode:'prompt',kind},q);
});

test('multi-shot planning is distinct from prose and questions',()=>{
  for(const q of ['Storyboard a chase','Create a storyboard from this idea',
    'Plan three connected shots of an observatory','Make a shot list', 'Buat tiga adegan di pantai.',
    'Split the film into 4 scenes', 'Make a 5-shot sequence about a waterfall', 'Write a scene-by-scene plan.'])
    assert.deepEqual(detectIntent(q,conversation),{...chat,mode:'plan'},q);
  const plan=[{role:'assistant',mode:'plan',scenes:[{},{}]}];
  assert.equal(detectIntent('Change the ending.',{history:plan}).mode,'plan');
  assert.equal(detectIntent('Make a poster for it.',{history:plan}).kind,'image');
});

test('revisions prefer the conversation unless the user requests editor content',()=>{
  for(const text of ['Make it warmer','Add dramatic lighting','Shorten it','Ubah warnanya','Continue'])
    assert.deepEqual(detectIntent(text,conversation),{...chat,mode:'prompt',kind:'video'},text);
  for(const text of ['Improve my editor prompt', 'Revise the current draft', 'Perbaiki prompt saya'])
    assert.deepEqual(detectIntent(text,conversation),{...chat,mode:'prompt',kind:'audio',useEditor:true},text);
  assert.deepEqual(detectIntent('Improve this prompt',{draft}),{...chat,mode:'prompt',kind:'audio',useEditor:true});
  assert.equal(detectIntent('Improve this prompt: a quiet lake.',{draft}).useEditor,false);
  assert.deepEqual(detectIntent('Make it brighter',{draft,items:[{type:'image'}]}),{...chat,mode:'prompt',kind:'image'});
  assert.deepEqual(detectIntent('Make it brighter'),chat);
});

test('drafts retain their requested medium when a model or source is mentioned first',()=>{
  for(const [kind,q] of [
    ['video','Make a draft for Pika H3 Flex.'],
    ['video','Make a 35-second video prompt in three scenes using Pika H3'],
    ['video','Using @Image-1, make a 20s scene of a fox.'],
    ['video','Use this image to make a video prompt.'],
    ['image','Make an image prompt for this video.'],
    ['image','Qwen Image 2.1 Turbo, draft a prompt about a pond.'],
    ['audio','Using this image, make a 3-minute audio prompt.'],
    ['audio','Stable Audio 3 Medium, draft a prompt about a waterfall.']
  ])assert.deepEqual(detectIntent(q,conversation),{...chat,mode:'prompt',kind},q);
  for(const q of ['Make a video in three scenes.','Plan three scenes for a 30s video.',
    'Make a 45 second video storyboard with 3 linked scenes.','Split the 40s video into two scenes.'])
    assert.equal(detectIntent(q).mode,'plan',q);
});

test('a current image request overrides first-frame hints and previous video context',()=>{
  for(const q of ['Generate another image from the first frame of the previous video',
    'Make it using Qwen','Regenerate an image','Generate again an image from that first frame',
    'Use the video to regenerate a photo'])
    assert.deepEqual(detectIntent(q,conversation),{...chat,mode:'prompt',kind:'image'},q);
  assert.equal(detectIntent('Use this image as the first frame to make a video',conversation).kind,'video');
});
