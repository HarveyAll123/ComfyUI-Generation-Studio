import {test} from 'node:test';
import assert from 'node:assert/strict';
import {referencePlan} from '../local_generation_studio/web/graph.mjs';
import {splitDuration,editList,runningTime,recipeFor,pieces,dependsOn,needsFrame} from '../local_generation_studio/web/storyboard.mjs';

const supported=Array.from({length:11},(_,i)=>5+i);
const s={title:'Shot',kind:'video',seconds:20,mode:'text',model:'pika',prompt:'Midday',direction:'Pan',pin:true};
const project={continuity:'Keep the trees',scenes:[s]};
const profile={seconds:supported,modes:['text','frames','omni'],first:true};

test('uses real step choices, pads short tails and accounts only for requested time',()=>{
  assert.deepEqual(splitDuration(40,supported).map(c=>c.duration),[15,15,10]);
  assert.deepEqual(splitDuration(16,supported),[{duration:15,length:15},{duration:5,length:1}]);
  assert.deepEqual(pieces(s,profile).map(c=>c.length),[15,5]);
  assert.deepEqual(splitDuration(12,[4,8,10]).map(c=>c.duration),[10,4]);
  for(const n of [NaN,Infinity,-1,0,601])assert.throws(()=>splitDuration(n,supported));
});
test('Chat boundaries survive the trip to Director and later duration changes',()=>{
  const shot={...s,fromChat:true,partSeconds:[10,10]};
  assert.deepEqual(pieces(shot,profile).map(p=>p.duration),[10,10]);
  assert.deepEqual(pieces({...shot,seconds:21},profile).map(p=>p.duration),[15,6]);
});

test('dependencies use only preceding visual shots and continuation frame slots',()=>{
  const parent={kind:'image',parts:[{file:{filename:'one.png'}}]};
  const audio={kind:'audio',parts:[]};
  const next={...s,transition:'continue',parts:[{file:{filename:'first.mp4'}}]};
  assert.equal(dependsOn([parent,audio,next],next,0),parent.parts[0]);
  assert.equal(dependsOn([parent,audio,next],next,1),next.parts[0]);
  const frame={type:'image',path:'H3_Studio/shot.png'};
  const r=recipeFor(project,s,{duration:5},1,2,frame,profile);
  assert.equal(r.first,frame);assert.equal(r.mode,'frames');assert.equal(r.prompt,'Midday\nKeep the trees\nPan');
  assert.throws(()=>recipeFor(project,s,{duration:5},1,2,frame,{modes:['text']}));
});
test('Omni continuation preserves reference slots or blocks unavailable guides',()=>{
  const frame={type:'image',path:'H3_Studio/shot.png'},refs=[{type:'image',name:'original.png'}];
  const shot={...s,mode:'omni',refs};
  assert.throws(()=>recipeFor(project,shot,{duration:5},1,2,frame,profile));
  const r=recipeFor(project,shot,{duration:5},1,2,frame,{...profile,guides:true});
  assert.deepEqual(r.refs,refs);assert.equal(r.guides[0].index,0);assert.equal(r.mode,'omni');
});
test('timeline accounts for overlap, still length, trims and incomplete parts',()=>{
  const f=(kind,length)=>({kind,length,file:{filename:'item'}});
  const movie={scenes:[{...s,trim:1,tail:2,parts:[f('video',15),f('video',5)]},
    {kind:'image',seconds:6,fade:.5,parts:[f('image',3)]},
    {kind:'audio',position:4,parts:[f('audio',5)]}]};
  assert.equal(runningTime(editList(movie)),22.5);
  movie.scenes[0].parts[1]=null;
  assert.throws(()=>editList(movie));
});

test('long shots use legal exact durations but short manual shots still support trims',()=>{
  const render=(kind,seconds,options,fromChat=true)=>pieces({kind,seconds,fromChat},{seconds:options});
  assert.deepEqual(render('video',16,supported),[{duration:11,length:11},{duration:5,length:5}]);
  assert.deepEqual(render('video',3,supported,false),[{duration:5,length:3}]);
  assert.deepEqual(render('video',22,[4,8,10],false).map(c=>c.duration).sort((a,b)=>a-b),[4,8,10]);
  assert.throws(()=>render('audio',3,[4,5,6],false));
  assert.throws(()=>render('video',601,supported,false));
  const audioSeconds=Array.from({length:150},(_,i)=>i+1);
  for(const seconds of [151,300,301]){
    const clips=render('audio',seconds,audioSeconds);
    assert.equal(clips.length,Math.ceil(seconds/150));
    assert.equal(clips.reduce((sum,c)=>sum+c.length,0),seconds);
    assert.ok(clips.every(c=>c.duration===c.length&&audioSeconds.includes(c.duration)));
  }
});

test('sequential audio uses independent prompts, no visual frames and non-overlapping timeline offsets',()=>{
  const f=(filename,length)=>({kind:'audio',length,file:{filename}});
  const a={kind:'audio',model:'stable-audio-3',mode:'text',seconds:307,position:3,trim:1,tail:2,
    fromChat:true,prompt:'Storm',originalPrompt:'Storm',partPrompts:['Clouds','Wind','Calm'],
    parts:[f('a.flac',150),f('b.flac',150),f('c.flac',7)]};
  const mix=editList({scenes:[a,{...a,position:0,parts:[f('other.flac',8)]}]});
  assert.deepEqual(mix.map(c=>[c.position,c.trim,c.duration]),[[3,1,149],[152,0,150],[302,0,5],[0,1,5]]);
  assert.equal(needsFrame(a,1),false);
  assert.equal(dependsOn([a],a,1),null);
  const request=recipeFor(project,a,{duration:150},1,3,null,{modes:['text']});
  assert.equal(request.prompt,'Wind');
  assert.equal(request.mode,'text');
  assert.equal(request.settings.seconds,150);
  a.prompt='Ocean';
  const revised=recipeFor(project,a,{duration:7},2,3,null,{modes:['text']});
  assert.match(revised.prompt,/^Ocean\nContinue/);
  assert.doesNotMatch(revised.prompt,/Calm/);
  const full={...a,prompt:'x'.repeat(4000)};
  assert.equal(recipeFor(project,full,{duration:7},2,3,null,{modes:['text']}).prompt,full.prompt);
});

test('long Chat videos keep endpoint frames on the correct clips and respect edits',()=>{
  const first={type:'image',name:'opening'},last={type:'image',name:'ending'};
  const middle={type:'image',name:'previous'};
  const scene={...s,mode:'frames',fromChat:true,first,last,originalPrompt:s.prompt,partPrompts:['Launch','Glide','Land']};
  const part=(i,n=3)=>recipeFor(project,scene,{duration:8},i,n,i?middle:null,profile);
  assert.equal(part(0).first,first);assert.equal(part(0).last,null);
  assert.equal(part(1).first,middle);assert.equal(part(1).last,null);
  assert.equal(part(2).first,middle);assert.equal(part(2).last,last);
  assert.equal(part(1).prompt,'Glide\nKeep the trees\nPan');
  assert.match(part(1,2).prompt,/^Midday\nContinue/);
  scene.prompt='New direction';
  assert.match(part(1).prompt,/^New direction\nContinue/);
  assert.equal(scene.first,first);assert.equal(scene.last,last);
  const textOnly={...s,fromChat:true},limited={modes:['text']};
  assert.equal(needsFrame(textOnly,1,limited),false);
  assert.match(recipeFor(project,textOnly,{duration:8},1,2,null,limited).prompt,/Cut to/);
});

test('Chat Pika Omni appends a frame without moving the original tags and cuts when full',()=>{
  const previous={type:'image',name:'previous'},pika={...profile,guides:false,maxRefs:12};
  const refs=[{type:'video'},{type:'image'},{type:'audio'},{type:'image'}];
  const scene={...s,mode:'omni',fromChat:true,refs,prompt:'Track @Image-2',parts:[{file:{filename:'first.mp4'}}]};
  const next=(model=pika)=>recipeFor(project,scene,{duration:5},1,2,previous,model);
  assert.equal(needsFrame(scene,1,pika),true);
  const part=next();
  assert.equal(part.model,'pika');assert.equal(part.mode,'omni');
  assert.deepEqual(part.refs,[...refs,previous]);
  assert.equal(refs.length,4);
  assert.match(part.prompt,/@Image-2[\s\S]*@Image-3/);
  assert.match(referencePlan(part).prompt,/Track <Picture 2>[\s\S]*in <Picture 3>/);
  assert.equal(needsFrame(scene,1,{...pika,maxRefs:4}),false);
  assert.deepEqual(next({...pika,maxRefs:4}).refs,refs);
  scene.refs=Array.from({length:9},()=>({type:'image'}));
  assert.equal(needsFrame(scene,1,pika),false);
  assert.equal(dependsOn([scene],scene,1),null);
  assert.deepEqual(next().refs,scene.refs);
  assert.doesNotMatch(next().prompt,/@Image-10/);
  const minimax=recipeFor(project,{...scene,model:'h3'},{duration:5},1,2,previous,{...profile,guides:true});
  assert.deepEqual(minimax.refs,scene.refs);
  assert.equal(minimax.guides[0].index,0);
});
