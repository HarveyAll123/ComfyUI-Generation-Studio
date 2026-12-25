import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createGraph,dimensions,displayTags,frameCount,issue,normalizeMentions,referenceAlias,remapMentions,referencePlan,resolveAuto,tags} from '../local_generation_studio/web/graph.mjs';

const base={kind:'video',model:'h3',mode:'text',prompt:'A flower blooms',random:true,
  refs:[],guides:[],ratio:'2:3',seconds:12,autoRatio:true,autoDuration:true,steps:30};
const resolve=options=>resolveAuto({...base,...options});
const first={type:'image',width:1080,height:1920,path:'one.png'};
const last={type:'image',width:1440,height:1080,path:'two.png'};
const video={type:'video',width:1920,height:820,duration:5.1,path:'reference.mp4'};
const sound={type:'audio',duration:7.8,path:'sound.wav'};

test('Automatic settings leave manual selections and the supplied state unchanged',()=>{
  const state=Object.freeze({...base,autoDuration:false,autoRatio:false});
  assert.deepEqual(resolveAuto(state),{ratio:'2:3',seconds:12,ratioSource:'Manual',durationSource:'Manual'});
  assert.equal(resolve({autoRatio:false,prompt:'Vertical, 4s'}).ratio,'2:3');
  assert.equal(resolve({autoDuration:false,prompt:'Vertical, 4s'}).seconds,12);
  assert.equal(resolve({}).seconds,5);
  assert.equal(resolve({}).ratio,'16:9');
  assert.equal(resolve({kind:'image'}).ratio,'1:1');
});

test('Auto reads requested size and duration before source cues and forgets removed instructions',()=>{
  const source={mode:'omni',refs:[first,video,sound],autoResolution:true,compact:true};
  const prompt='Reframe 9:16 to 16:9 at maximum resolution, 12 seconds';
  const resolved=resolve({...source,prompt});
  assert.equal(resolved.ratio,'16:9');
  assert.equal(resolved.draft,false);
  assert.equal(resolved.seconds,12);
  assert.equal(resolved.resolutionSource,'Prompt');
  assert.equal(resolve({...source,...resolved,prompt:''}).draft,true);
  assert.equal(resolve({...source,compact:false,prompt:'minimum resolution'}).draft,true);
  assert.equal(resolve({...source,prompt:'480p'}).draft,true);
  assert.equal(resolve({...source,prompt:'maximum duration'}).seconds,15);
  assert.equal(resolve({...source,prompt:'trim this 15s clip to 8s'}).seconds,8);
  const image={kind:'image',autoResolution:true};
  assert.equal(resolve({...image,prompt:'4K'}).pixels,4096);
  assert.equal(resolve({...image,model:'qwen',prompt:'4K'}).pixels,2048);
  assert.equal(resolve({...image,prompt:'lowest resolution'}).pixels,1024);
  assert.equal(resolve({...image,autoRatio:false,prompt:'resolution 3072'}).pixels,3072);
  assert.equal(resolve({...image,autoResolution:false,prompt:'4K'}).pixels,undefined);
});

test('Frame order, missing dimensions, unsupported last frames and inactive inputs',()=>{
  const guide={...last,width:1080,index:26};
  const state={mode:'frames',first,last,guides:[guide]};
  assert.equal(resolve(state).ratio,'9:16');
  assert.equal(resolve({...state,first:null}).ratio,'4:3');
  assert.equal(resolve({...state,first:{...first,width:0}}).ratio,'4:3');
  assert.equal(resolve({...state,first:null,profile:{last:false}}).ratio,'1:1');
  assert.equal(resolve({...state,first:null,last:null,model:'pika'}).ratio,'16:9');
  const text=resolve({...state,mode:'text',refs:[sound,video]});
  assert.equal(text.ratio,'16:9');
  assert.equal(text.seconds,5);
});

test('Prompt controls both Auto selections before active visual and audio cues',()=>{
  const refs=[video,sound];
  for(const [prompt,ratio,seconds] of [
    ['Vertical, 8 seconds','9:16',8],['9:16, a 7-second clip','9:16',7],
    ['eight seconds, landscape format','16:9',8],['Portrait format, six-second loop','9:16',6],
    ['YouTube Shorts, five seconds','9:16',5],['For Instagram Reels, 14s','9:16',14],
    ['16:9 for Shorts, 6 sec','16:9',6],['Reels, seven seconds','9:16',7]
  ])assert.deepEqual(resolve({mode:'omni',refs,prompt}),{ratio,seconds,ratioSource:'Prompt',durationSource:'Prompt'},prompt);
  assert.equal(resolve({mode:'frames',first,prompt:'Landscape format'}).ratio,'16:9');
  assert.equal(resolve({mode:'omni',refs,prompt:'A man wearing shorts'}).ratio,'21:9');
  assert.equal(resolve({mode:'omni',refs,prompt:'A portrait by the sea'}).ratio,'21:9');
  assert.equal(resolve({mode:'omni',refs,prompt:'Vertical'}).seconds,8);
});

test('Omni uses the first visual, not audio or a later picture, and compares ratio distances in log space',()=>{
  const result=resolve({mode:'omni',refs:[sound,video,first],audio:false});
  assert.deepEqual(result,{ratio:'21:9',seconds:8,ratioSource:'Visual reference',durationSource:'Audio reference'});
  assert.equal(resolve({mode:'omni',refs:[{...first,width:116,height:100}]}).ratio,'4:3');
  assert.equal(resolve({mode:'omni',refs:[{...first,width:100,height:116}]}).ratio,'3:4');
});

test('Prompt ratios and explicit framing win over defaults without confusing genres or irrelevant numbers',()=>{
  for(const [prompt,ratio] of [
    ['Vertical 4 : 3','4:3'],['portrait orientation','9:16'],['A vertical video','9:16'],
    ['9:16 clip','9:16'],['Ultra-wide view','21:9'],['Square format','1:1'],['Square','1:1'],
    ['A portrait in a winter landscape','16:9'],['Times Square at 12:34','16:9']
  ])assert.equal(resolve({prompt}).ratio,ratio,prompt);
  assert.equal(resolve({kind:'image',prompt:'Landscape orientation'}).ratio,'16:9');
  for(const prompt of ['Footage at 120 fps','1/250 s exposure','1990s retro','7 sunsets']){
    assert.equal(resolve({prompt}).seconds,5,prompt);
  }
});

test('Explicit durations take priority and clips use the shortest fitting frame budget',()=>{
  for(const [prompt,n] of [['7 seconds',7],['5s',5],['A 6-second loop',6],['8 SEC',8],['1s',4],['45s',15]]){
    assert.equal(resolve({mode:'omni',refs:[sound,video],prompt}).seconds,n,prompt);
  }
  assert.equal(resolve({model:'pika',prompt:'2s'}).seconds,5);
  assert.equal(resolve({mode:'omni',refs:[video]}).seconds,5); // 124 frames at 24 fps
  assert.equal(resolve({mode:'omni',refs:[{...video,duration:5.2}]}).seconds,6);
  assert.equal(resolve({mode:'omni',refs:[{...video,duration:4.1}]}).seconds,4);
  assert.equal(resolve({mode:'omni',refs:[{...video,duration:NaN}]}).seconds,5);
  const profile=Object.freeze({seconds:Object.freeze([5,1,3]),frames:s=>16*s.seconds+1,fps:16});
  assert.equal(resolve({profile,prompt:'3.05 seconds'}).seconds,3);
  assert.equal(resolve({profile,prompt:'3.1 seconds'}).seconds,5);
  assert.equal(resolve({profile,prompt:'7 seconds'}).seconds,5);
});

test('Guide frames fit and avoid collisions with a last frame without exceeding a model limit',()=>{
  const state={...base,mode:'frames',first,last,guides:[{...last,index:123}]};
  assert.equal(resolve({...state,last:null}).seconds,5);
  const resolved={...state,...resolveAuto(state)};
  assert.equal(resolved.seconds,6);
  assert.equal(resolved.durationSource,'Guide frame');
  assert.equal(issue(resolved),'');
  assert.equal(resolve({...state,guides:[{...last,index:400}]}).seconds,15);
});

test('Resolved dimensions and duration reach a real graph, while image edits keep source sizing',()=>{
  const edit={...base,kind:'image',mode:'edit',refs:[first]};
  assert.deepEqual(dimensions({...edit,...resolveAuto(edit)}),[0,0]);
  const state={...base,mode:'omni',audio:false,refs:[sound,video]};
  const baseGraph=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/h3-omni.json',import.meta.url)));
  const resolved={...state,...resolveAuto(state)};
  const graph=createGraph(baseGraph,resolved,123);
  const {width,height,length}=graph[136].inputs;
  assert.deepEqual([width,height,length],[1536,672,192]);
  assert.equal(length,frameCount(resolved));
  assert.equal(graph[130].inputs.audio,undefined);
  assert.ok(graph[136].inputs['ref_audios.ref_audio_0']);
});

test('Friendly references preserve the native order including sound embedded in video',()=>{
  const a={...video,duration:3,sound:true},b={...video,duration:3},c={...video,duration:3,sound:true};
  const prompt='Match @Image-1 with @Video-3, @audio-1, @Audio-3 and <Video 2>. Repeat @Image-1.';
  assert.deepEqual(prompt.match(referenceAlias),['@Image-1','@Video-3','@audio-1','@Audio-3','@Image-1']);
  const state=Object.freeze({...base,mode:'omni',refs:[sound,a,b,first,c],prompt});
  const shown=displayTags(state);
  assert.deepEqual([...shown.keys()],[...tags(state).keys()]);
  assert.deepEqual([...shown.values()],[['@Image-1'],['@Video-1','@Audio-1'],['@Video-2'],['@Video-3','@Audio-2'],['@Audio-3']]);
  const graph=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/h3-omni.json',import.meta.url)));
  assert.equal(createGraph(graph,state,12)[136].inputs.prompt,
    'Match <Picture 1> with <Video 3>, <Audio 1>, <Audio 3> and <Video 2>. Repeat <Picture 1>.');
  assert.equal(state.prompt,prompt);
});

test('Aliases compile to native Qwen and custom recipe syntax while preserving legacy tokens',()=>{
  const prompt='Combine @Image-1 and <image2> for @artist.';
  const state={...base,kind:'image',mode:'edit',model:'qwen',refs:[first,last],prompt};
  const graph=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/qwen-edit.json',import.meta.url)));
  assert.equal(createGraph(graph,state,13)[474].inputs.prompt,'Combine <image1> and <image2> for @artist.');
  const profile={kind:'image',id:'klein',tag:'image',modes:['edit'],build:s=>s.prompt};
  assert.equal(createGraph(null,{...state,model:'klein',profile,prompt:'Combine @Image-2 and image1'},5),'Combine image2 and image1');
  assert.deepEqual([...displayTags({...state,profile:{tag:'source'}})],[[first,['@Image-1']]]);
});

test('Frame tags describe the wired endpoints and preserve the editable prompt',()=>{
  const prompt='From @image_1 to the @IMAGE2, use a second image for two seconds.';
  const state=Object.freeze({...base,mode:'frames',first,last,refs:[video],guides:[{...first,index:30}],prompt});
  assert.deepEqual([...displayTags(state)],[[first,['@Image-1']],[last,['@Image-2']]]);
  assert.deepEqual(referencePlan(state),{
    tagged:['@Image-1','@Image-2'],ordered:[],
    prompt:'From the first frame to the last frame, use a second image for two seconds.'
  });
  const baseGraph=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/h3-text.json',import.meta.url)));
  const g=createGraph(baseGraph,state,43),input=g[136].inputs;
  assert.equal(input.prompt,referencePlan(state).prompt);
  assert.equal(g[g[input.first_frame[0]].inputs.image[0]].inputs.image,first.path);
  assert.equal(g[g[input.last_frame[0]].inputs.image[0]].inputs.image,last.path);
  assert.equal(state.prompt,prompt);
  for(const bad of ['@Video-1','@Audio-1','@Image-3','<Picture 1>']){
    assert.ok(issue({...state,prompt:bad}).includes(bad));
  }
  assert.match(issue({...state,last:null}),/@Image-2/);
  assert.match(issue({...state,last:{...last,missing:true}}),/missing/);
  assert.match(issue({...state,first:null,last:null,prompt:'@Image1'}),/@Image-1/);
});

test('Frame numbering follows the attached files, including the last frame alone and first-only models',()=>{
  const state={...base,mode:'frames',first,last,prompt:'@image1 to @Image_2'};
  const onlyLast={...state,first:null,prompt:'Move toward @Image-1'};
  assert.equal(referencePlan(onlyLast).prompt,'Move toward the last frame');
  assert.equal(remapMentions({...state,first:null},displayTags(state)),'[Missing Image-1] to @Image-1');
  assert.equal(remapMentions({...state,prompt:onlyLast.prompt},displayTags(onlyLast)),'Move toward @Image-2');
  const profile={id:'first-only',kind:'video',modes:['frames'],last:false,build:s=>s.prompt};
  const limited={...state,model:'first-only',profile};
  assert.match(issue(limited),/@Image-2/);
  assert.equal(createGraph(null,{...limited,prompt:'Use @Image-1'},1),'Use the first frame');
  assert.deepEqual([...displayTags(limited)],[[first,['@Image-1']]]);
});

test('Removed, missing and inactive references cannot enter a graph',()=>{
  const state={...base,mode:'omni',refs:[first,video]};
  for(const label of ['@Image-0','@Image-2','@Video-3','@Audio-1','<Audio 1>']){
    const candidate={...state,prompt:'Show '+label+'.'};
    assert.ok(issue(candidate).includes(label));
    assert.throws(()=>createGraph(null,candidate,42),/Check/);
  }
  assert.match(issue({...state,mode:'text',prompt:'See @Image-1'}),/@Image-1/);
  assert.equal(issue({...state,prompt:'See @Image-1 and @Video-1'}),'');
});

test('Pasted mentions require @, support alternate separators and preserve unknown numbers',()=>{
  const raw='@Image1 (@image1), @Image-1; @image-1. @Image_1 / @video3 + @AUDIO_12, @vIdEo-7!';
  const canonical='@Image-1 (@Image-1), @Image-1; @Image-1. @Image-1 / @Video-3 + @Audio-12, @Video-7!';
  assert.equal(normalizeMentions(raw),canonical);
  assert.equal(normalizeMentions(canonical),canonical);
  const plain='image1 image_1 image-1 video1 Video_1 audio_1 <image1> <Picture 1> <Audio 1> <Video 1>';
  assert.equal(normalizeMentions(plain),plain);
});

test('Mentions in email addresses, filenames, paths and longer handles are left alone',()=>{
  const text=String.raw`test@image-1.org person@image1 user@video_1.com C:\temp\@Video2.mp4 /tmp/@audio-3 @image_1.jpg @Video1/part @image1plus @audio3_track @artist`;
  assert.equal(normalizeMentions(text),text);
  const state={...base,kind:'image',mode:'edit',model:'qwen',refs:[first],prompt:text+' + @IMAGE1.'};
  assert.equal(issue(state),'');
  const graph=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/qwen-edit.json',import.meta.url)));
  assert.equal(createGraph(graph,state,9)[474].inputs.prompt,text+' + <image1>.');
  assert.equal(remapMentions({...state,refs:[]},displayTags(state)),text+' + [Missing Image-1].');
});

test('Alternate spellings compile for all media types and missing aliases stop generation',()=>{
  const state={...base,mode:'omni',refs:[first,video,sound],prompt:'Use @iMage1 with @video_1 and @AUDIO-1.'};
  const graph=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/h3-omni.json',import.meta.url)));
  assert.equal(createGraph(graph,state,3)[136].inputs.prompt,'Use <Picture 1> with <Video 1> and <Audio 1>.');
  const missing={...state,prompt:'Use @audio_2'};
  assert.match(issue(missing),/@Audio-2/);
  assert.throws(()=>createGraph(graph,missing,3),/@Audio-2/);
});

test('Renumbering follows the original object, marks removals and tracks replacement audio',()=>{
  const before={...base,mode:'omni',refs:[first,last,video,sound],prompt:'@image1, @Image_2, @video1 and @audio_1'};
  const previous=displayTags(before);
  const after={...before,refs:[last,video,sound]};
  after.prompt=remapMentions(after,previous);
  assert.equal(after.prompt,'[Missing Image-1], @Image-1, @Video-1 and @Audio-1');
  assert.match(issue(after),/missing reference/);
  const replacement={...video,sound:true};
  const changed={...before,refs:[first,last,replacement,sound]};
  assert.equal(remapMentions(changed,previous,video,replacement),'@Image-1, @Image-2, @Video-1 and @Audio-2');
  assert.equal(remapMentions({...before,prompt:'@audio1, @Audio_2'},displayTags(changed),replacement,video),
    '[Missing Audio-1], @Audio-1');
});

test('Named and positional references bind to the same input without rewriting the draft',()=>{
  const state={...base,mode:'edit',kind:'image',refs:[first,last]};
  for(const prompt of ['Use @image2','Use second photo','Use 2nd image','Use last picture','Use second one']){
    assert.equal(referencePlan({...state,prompt}).prompt,'Use <Picture 2>');
  }
  const prompt='Use the first photo and @Image_2';
  assert.deepEqual(referencePlan({...state,prompt,model:'qwen'}),{
    prompt:'Use the <image1> and <image2>',tagged:['@Image-2'],ordered:['@Image-1']});
  const mixed={...state,mode:'omni',refs:[first,last,video,sound]};
  for(const prompt of ['Use the last one','Make an eight second video','A 6-second video','Add a third image']){
    assert.equal(referencePlan({...mixed,prompt}).prompt,prompt);
  }
  assert.equal(referencePlan({...mixed,prompt:'first video, first audio clip'}).prompt,'<Video 1>, <Audio 1>');
});

test('Free descriptions keep every active reference in the graph without invented roles',()=>{
  const prompt='Follow the attached references and keep the same atmosphere.';
  const state={...base,mode:'omni',refs:[first,last,video,sound],prompt};
  const graph=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/h3-omni.json',import.meta.url)));
  const inputs=createGraph(graph,state,6)[136].inputs;
  assert.equal(inputs.prompt,prompt);
  for(const input of ['ref_images.ref_image_0','ref_images.ref_image_1','ref_videos.ref_video_0','ref_audios.ref_audio_0'])assert.ok(inputs[input]);
  const edit={...state,kind:'image',mode:'edit',refs:[first,last]};
  const source=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/h3-image.json',import.meta.url)));
  const image=createGraph(source,edit,10)[32].inputs;
  assert.equal(image.prompt,prompt);
  assert.ok(image['images.image_0']&&image['images.image_1']);
});
