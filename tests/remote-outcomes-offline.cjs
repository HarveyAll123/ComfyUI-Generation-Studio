// Exercise the PC side of the phone alert stream with an in-memory service.
// No pairing, jobs, OS notifications or actual network connection.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const path=require('node:path');

async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking']});
  try{
    const context=await browser.newContext({offline:true,serviceWorkers:'block'});
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4500);
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      assert.equal(url.origin,'https://studio.invalid');
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><section hidden></section>'});
      if(url.pathname==='/remote.mjs')return route.fulfill({contentType:'text/javascript',
        path:path.resolve(__dirname,'../local_generation_studio/web/remote.mjs')});
      return route.abort();
    });
    await page.goto('https://studio.invalid/');
    const batches=await page.evaluate(async()=>{
      const {mountRemote}=await import('/remote.mjs');
      const requests=[];
      const connected={enabled:true,owner:true,devices:[{id:'phone',name:'Phone',workspace:true}],commands:[]};
      let wake;
      let sync=new Promise(resolve=>wake=resolve);
      window.fetch=async(url,options)=>{
        if(url!=='/api/generation-studio/remote')throw Error('Unexpected request');
        const body=JSON.parse(options.body);
        if(body.op==='hello')return Response.json(connected);
        if(body.op!=='sync')throw Error('Unexpected operation');
        requests.push(body.events);
        return new Promise(resolve=>wake(()=>resolve(Response.json(requests.length<3?connected:{...connected,enabled:false}))));
      };
      const app=mountRemote(document.querySelector('section'),{
        jobs:()=>[{kind:'image',status:'completed',id:'historical'}],models:()=>[],busy:()=>false
      });
      app.outcome('image','completed'); // No remote connection yet.
      await app.refresh();
      const advance=async()=>{
        const resume=await sync;
        sync=new Promise(resolve=>wake=resolve);
        resume();
      };
      await sync;
      app.outcome('image','completed','phone:ticket');
      app.outcome('video','completed','chat:series:0:2');
      app.outcome('video','completed','chat:series:1:2');
      app.outcome('image','failed','director-shot');
      app.outcome('chat','completed');
      await advance();
      await sync;
      app.outcome('chat','failed');
      app.outcome('audio','completed');
      await advance();
      await sync;
      await advance();
      return requests;
    });
    assert.deepEqual(errors,[]);
    assert.deepEqual(batches.map(events=>events.map(e=>e.kind+'-'+e.status)),[
      [],['video-completed','image-failed','chat-completed'],['chat-failed','audio-completed']
    ]);
    assert.equal(new Set(batches.flat().map(e=>e.id)).size,5);
    for(const e of batches.flat())assert.deepEqual(Object.keys(e).sort(),['id','kind','status']);
    console.log('Offline remote alerts passed for PC, Director, Chat, delayed sync and duplicate suppression.');
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
