import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {renderIntent,isOpenRenderRequest,holdsAction} from '../local_generation_studio/web/chat-render-intent.mjs';

const prompt='A 15-second shot of the boy from @Image-1 and @Image-2.';
const previous={role:'assistant',mode:'prompt',kind:'video',content:prompt};
const context={history:[{role:'user',content:'Write a video prompt.'},previous],
  items:[{type:'image'},{type:'image'}],draft:{kind:'audio',prompt:'Rain on a roof'}};

test('automatic generation uses the requested output, including two Pika references',()=>{
  const briefs={
    video:['generate a video with this boy 15s using pika h3','Make me a 15-second video with sound',
      'Create a music video','Generate a 15s video, no audio','Generate a video with current settings','Render a video of a raindrop turning into mist',
      'Create a video from this prompt: A cat steps outside into the rain.','Animate @Image-1','Make this image into a video',
      'Use @Image-1 to make a video','Turn @Image-2 into a video','Bikin video 10 detik',
      'Tolong buatkan video dari dua foto ini.','Ubah foto ini menjadi video','Render a sunset clip.'],
    image:['Edit the image into a portrait', 'Create a photo of a lake','Make me an image of a moonlit train','Please generate a portrait',
      'Draw a castle.','Hi, create a poster from @Video1','Buatkan gambar gunung.',
      'Tolong bikin foto ini lebih terang','Generate an image of a train with no people.'],
    audio:['Generate audio of footsteps','Create sound effects for this video','Make a soundscape with @Image1',
      'Please make an audio clip of rainfall','Generate SFX','Buat efek suara hujan']
  };
  for(const [kind,requests] of Object.entries(briefs))for(const q of requests)
    assert.deepEqual(renderIntent(q,context),{kind,reuse:false},q);
});

test('generation commands with settings and no subject can use a creative default',()=>{
  for(const [kind,text] of [
    ['image','generate an image using minimax h3 image, with ratio 16:9 ratio, at max resolution of the model'],
    ['image','edit these images using the best and fastest image model with high quality'],
    ['image','Edit these images with the best image generation model'],
    ['image','Edit @Image-1'],['image','Edit these using the fastest model'],
    ['video','Make a film using @Image-1 as the first frame at 4K'],
    ['video','Generate 12s using Pika H3 Flex and Omni @Image-1'],
    ['audio','Generate an audio at max duration using Stable Audio 3']
  ]){
    assert.deepEqual(renderIntent(text,context),{kind,reuse:false},text);
    assert.equal(isOpenRenderRequest(text),true,text);
  }
  assert.equal(isOpenRenderRequest('Generate an image of a boat with the fastest model'),false);
  assert.equal(isOpenRenderRequest('Create a video but wait for approval'),false);
});

test('holds also block non-render actions without blocking an explicit Director review',()=>{
  for(const text of ['Connect my phone, but wait','Pair the phone, draft first',
    'Plan a shot in Director but do not run it','Create an image, no auto-generation','Don’t generate audio, draft it.']){
    assert.equal(holdsAction(text),true,text);
    assert.equal(renderIntent(text,context),null,text);
  }
  assert.equal(holdsAction('Preview the next shot in Director'),false);
});

test('instructions to hold or review win over a generation request',()=>{
  for(const text of [
    'Hold off on generating a video','Generate a video but hold','Generate a video, show me first.',
    'Generate an image, I want to review it first.','Create audio. Wait for my approval!',
    'Generate a video, draft only','Make a video but ask questions first','Generate a video but don’t render yet',
    'Make a photo without generating anything','Create an image if I approve','Don’t make a video',
    'Buat video 15s tapi jangan dulu','Buatkan gambar tapi tunggu persetujuan saya',
    'Bikin suara hujan, kasih lihat dulu','Generate it now but wait until I approve',
    'Create a video but only after I say go','Make me an image, not yet.'
  ])assert.equal(renderIntent(text,context),null,text);
});

test('questions, examples, revisions, prompt requests and planning stay conversational',()=>{
  for(const text of [
    'Help me make a video', 'Plan a video', 'Make this video more dramatic','Create an outline for a video','Generate a video but polish the idea first', 'Create a plan to generate a video',
    'Make an image but help me refine the idea first','Create a video, brainstorm with me',
    'Make a video, refine it first', 'Improve my audio', 'Refine this image',
    'hi','Do you have an idea for a 15s scene','Why did it fail to generate a video?',
    'Can you generate a video?', 'How do I render this?', 'Generate a video?',
    'Explain how to generate a video','I previously asked you to make an image.',
    '"Generate a video"','Example: generate an image','Write "generate a video" in Indonesian.',
    'Generate a prompt for audio','Create a video prompt using this prompt.','Create an image prompt','Make a video storyboard',
    'Generate a shot list for a film','Make a video in three scenes','Make a list of videos',
    'Make video generation faster','Generate a summary of the video','Create a video workflow',
    'Please improve my audio prompt','Make it brighter','Add motion to @Image-1',
    'Write a story about a movie','Make sure the image is dark','A photo of a cat',
    'Bisa buatkan gambar?','Buat ide untuk video saya','Buatkan prompt video',
    'Generate @Image-1','Generate a landscape','Yes','Go ahead',''
  ])assert.equal(renderIntent(text,context),null,text);
});

test('comparative edits refine a matching draft and leave other kinds available',()=>{
  const imageDraft={history:[{...previous,kind:'image'}]};
  for(const question of ['Make the image brighter','Tolong bikin foto ini lebih terang']){
    assert.equal(renderIntent(question,imageDraft),null);
    assert.deepEqual(renderIntent(question,context),{kind:'image',reuse:false});
  }
});

test('an explicit follow-up reuses the immediately preceding typed media prompt only',()=>{
  for(const q of ['Generate','Please generate.','Make it','Can you make it?','Could you generate it for me?',
    'Ok, make it now please','Generate, please','Go ahead and make it','make the video',
    'generate this video now','generate it now','Please render that!','Generate this prompt','ok, generate it',
    'render now','buat yang tadi','Buatkan itu sekarang','langsung render ini'])
    assert.deepEqual(renderIntent(q,context),{kind:'video',reuse:true,prompt},q);
  for(const kind of ['audio','image','video'])
    assert.deepEqual(renderIntent('Generate it now',{history:[{...previous,kind}]}),{kind,reuse:true,prompt});
  for(const last of [{role:'user'}, {mode:'plan'},{mode:'chat'},{kind:'other'},{content:' '}])
    assert.equal(renderIntent('generate it now',{history:[previous,{...previous,...last}]}),null);
  assert.equal(renderIntent('generate it now',{...context,history:[]}),null);
});

test('a follow-up that changes the request needs a new prompt and a fresh settings check',()=>{
  for(const q of ['Make it using Pika H3','Using @Image-1, please make it','Make it with @Image_2',
    'Make it 15s using Pika H3','Make it 15s and generate it','Pika H3, generate it',
    'Generate it in 9:16','Generate it using this first frame @Image-1','Make it with HyperFlow H3 Flash'])
    assert.deepEqual(renderIntent(q,context),{kind:'video',reuse:false,followup:true},q);
  for(const q of ['Make it warmer','Make it with more contrast','Make it 15s, but wait for my approval',
    'Make it a draft','Make this prompt','Make an image or a video','Make a draft, then make it',
    'Make it with @Image1, but just write the prompt','Generate using Pika H3 but only as a prompt'])
    assert.equal(renderIntent(q,context),null,q);
});

test('a prose reply needs a clear preceding user brief before a follow-up can generate',()=>{
  const answer={role:'assistant',mode:'chat',content:'The mist lifts at sunrise.'};
  const previousTurn=(content,extra={})=>({history:[{role:'user',content},{...answer,...extra}]});
  for(const kind of ['image','video','audio']){
    for(const request of ['Write a '+kind+' prompt','Make a '+kind+' draft','Generate a '+kind+' of waves.'])
      for(const q of ['Generate','make it','Can you generate it?'])
        assert.deepEqual(renderIntent(q,previousTurn(request)),{kind,reuse:false,followup:true},request);
    for(const flags of [{held:'Check settings.'},{incomplete:true},{target:'director'},{mode:'plan'},
      {content:'**Sorry, I cannot do that.**'},{content:'I’m unable to do that.'},{content:'Which subject?'}])
      assert.equal(renderIntent('Generate',previousTurn('Make a '+kind+' prompt',flags)),null);
  }
  for(const request of ['Hi','Draft an outline for a video','Recommend an image model','Make a video but wait',
    'Write a story about a movie','How do I generate a video?','Create an image prompt only',
    'Make a video if I confirm','Make me a video storyboard','Generate a video or an image'])
    assert.equal(renderIntent('Make it',previousTurn(request)),null,request);
  for(const q of ['Generate','Make it','Generate it now using @Image-1'])
    assert.equal(renderIntent(q,{...context,history:[]}),null,q);
});

test('polite requests and explicit requests after a concrete brief create the asset',()=>{
  for(const [kind,requests] of Object.entries({
    video:['Can you generate a video from this first frame @Image-1?',
      'Can you make a video with my attached images?', 'Make me a video, not just the prompt.',
      'A video of city lights. Please generate it.', 'Make this boy jump using Pika H3.',
      'Generate 15s using Pika H3 from the attached image.'],
    image:['Can you generate an image from @Image-1 for me?', 'I want a portrait of a poet, make it.',
      'Can u generate an image of a red fox?', 'Make an image, not just a draft.'],
    audio:['Create a soundscape, not just a prompt.', 'Audio of rain in a street. Please make it.']
  }))for(const q of requests)assert.deepEqual(renderIntent(q,context),{kind,reuse:false},q);
  for(const q of ['I heard someone say make a video, generate it','I want a video prompt, please make it',
    'Can you make a video or an image?','A video of a street, hold before you make it.',
    'A photo of a bird, wait until I say generate it.','Should I write “generate it” after the video prompt?'])
    assert.equal(renderIntent(q,context),null,q);
});

test('direct commands create the requested medium even with a stale draft or different references',()=>{
  const examples={
    video:['Make a video','make a video with audio','make a 20s video using Pika H3',
      'Make a video of a girl learning to draw','Make a video of a train turning into a painting',
      'Make a 35s video in two scenes','Render a 40s video split into three scenes using Pika H3',
      'Using Pika H3 Flex, make a 22-second scene from @Image-1.',
      'Pika H3, make a video of a dancing robot.','Generate a video from this draft.',
      'Hey! Could you make a 20s video of the sunset using Pika H3?',
      'Can you please make me a video?', 'Use this image to generate a 30s video.',
      'Make a video, not a prompt.', 'Buatkan video dengan 2 adegan selama 30 detik'],
    image:['Make an image','Could you please make an image of an oak tree?',
      'Qwen Image 2.1 Turbo: make an image.', 'Using Qwen Image 2.1, create an image of a forest.',
      'Make an image based on this story.','Make an image of a man carrying a video camera.'],
    audio:['Make audio','Make an audio','Make a 180 second audio clip',
      'Stable Audio 3, make 180s of rain.', 'Please create a 3-minute audio track for this video.',
      'Make a 2m31s audio clip using Stable Audio 3 Medium.','Make 165 seconds of audio in two scenes.']
  };
  for(const [kind,requests] of Object.entries(examples))for(const q of requests)
    assert.deepEqual(renderIntent(q,context),{kind,reuse:false},q);
});

test('draft-only instructions cannot release a previous prompt by accident',()=>{
  for(const q of ['Make this draft','Create that prompt','Make an image prompt','Please make an audio draft.',
    'Make a 40s video prompt in 3 scenes using Pika H3','Make a draft using Pika H3',
    'Create a prompt to make a video', 'Pika H3, make a video draft.',
    'Make an image but save it as a draft first','Make a 2m31s audio prompt.',
    'Can you make a prompt for a 30s video of the moon?',
    'Make me a video using this image but wait until I approve.',
    'Can you generate a video of any duration?','Can you make a video longer than 15s?',
    'Can you help me generate a 30s video?','Can you generate a video or make an image?',
    'Make a storyboard for a video in three scenes, total 45s.',
    'Make a 30s video if it looks good.','"Make a 20s video using Pika H3."',
    'Pika H3: "Make a 20s video."','Make a sentence containing "make a video"'])
    assert.equal(renderIntent(q,context),null,q);
});
