// Real desktop Chat with a local, offline, fully mocked runtime and queue.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const web=path.resolve(__dirname,'../local_generation_studio/web');
const origin='https://chat-remote.invalid';
const storage='studio.assistant.v1.project.demo';
const name='phone-'+'a'.repeat(32)+'.png';
const reference={type:'image',name,path:'H3_Studio/'+name};
async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--mute-audio']});
  try{
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
    const errors=[],calls=[];
    let reply='Welcome!',revoke=false;
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4000);
    await ctx.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      assert.equal(url.origin,origin);
      if(p==='/')return route.fulfill({body:'<!doctype html><section hidden></section>',contentType:'text/html'});
      if(/^\/[\w-]+\.mjs$/.test(p))return route.fulfill({path:path.join(web,p.slice(1)),contentType:'text/javascript'});
      if(p==='/api/view'&&url.searchParams.get('type')==='input'&&url.searchParams.get('filename')===name)
        return route.fulfill({body:Buffer.from('offline fixture'),contentType:'image/png'});
      if(p==='/api/generation-studio/assistant/info')return route.fulfill({json:{runtime:true}});
      if(p==='/api/generation-studio/assistant/scan')return route.fulfill({json:{runtime:true,issues:[],profiles:[],
        models:['test','other'].map(id=>({id,name:'Model '+id,size:1000,locations:[{uid:id,path:'/private/'+id+'.gguf'}]}))}});
      if(p==='/api/generation-studio/assistant/chat'){
        calls.push(req.postDataJSON());
        if(revoke)await page.evaluate(()=>window.allowed=false);
        return route.fulfill({json:{reply}});
      }
      if(p!=='/favicon.ico')errors.push(p);
      return route.abort();
    });
    await page.goto(origin);
    await page.evaluate(async key=>{
      localStorage.setItem(key,JSON.stringify({selected:0,threads:[{input:'Private unsent message',messages:[],
        proposal:'Private draft',proposalSource:'Original answer'}],hiddenThreads:[{title:'Hidden',remoteId:'hidden',messages:[]}],
        setup:{model:'test',profile:'base',version:1,location:'/private/test.gguf',adapters:[],settings:{}}}));
      localStorage.setItem('studio.assistant.v1.preferences',JSON.stringify({device:'cpu',profiles:[],defaults:{},
        roots:[{source:'Folder',path:'/private',enabled:true}]}));
      const {mountAssistant}=await import('/assistant.mjs');
      window.allowed=true;window.results=[];window.nav=[];
      const app=mountAssistant(document.querySelector('section'),{
        project:()=>({id:'demo'}),toast:()=>{},getDraft:()=>({prompt:'Secret desktop prompt',refs:[]}),
        busy:()=>false,privacy:()=>true,jobs:()=>[],models:()=>[{kind:'image',id:'pic',modes:['text','edit']}],
        planChat:async(_,kind)=>({kind}),navigate:target=>window.nav.push(target),
        renderChat:async(plan,prompt,items,brief,id,check)=>{
          await check.authorize();check();
          window.results.push({plan,prompt,tags:items.map(x=>x.tag)});return {id:'job-one'};
        }
      });
      window.cmd=data=>app.remoteCommand(data,async()=>{if(!window.allowed)throw Error('Device removed.')});
    },storage);
    const cmd=data=>page.evaluate(data=>window.cmd(data),data);
    const wait=async thread=>{
      for(let i=0;i<120;i++){
        const state=await cmd({action:'state',thread});
        if(!state.busy)return state;
        await page.waitForTimeout(15);
      }
      throw Error('Timed out waiting for the offline runtime.');
    };
    let state=await wait('');
    assert.equal(state.threads.length,1);
    assert.equal(state.model,'test');
    assert.doesNotMatch(JSON.stringify(state),/Hidden|Private|private|gguf|Secret/);
    await assert.rejects(cmd({action:'state',thread:'hidden'}));
    await assert.rejects(cmd({action:'model',model:'unknown'}));
    const existing=state.threads[0].id;
    state=await cmd({action:'model',model:'other',thread:existing});
    assert.equal(state.model,'other');
    state=await cmd({action:'send',text:'hi',thread:''});
    assert(state.busy&&state.thread&&state.thread!==existing);
    const thread=state.thread;
    state=await wait(thread);
    assert.equal(state.messages.at(-1).text,'Welcome!');
    assert.equal(calls.at(-1).model,'other');
    assert.equal((await cmd({action:'rename',thread,title:'My phone'})).threads[0].title,'My phone');
    reply='A red paper kite with @Image-1.';
    await cmd({action:'send',thread,text:'Draft an image prompt with @Image-1',refs:[reference]});
    state=await wait(thread);
    assert.deepEqual(state.tags,['@Image-1']);
    assert.equal(await page.evaluate(()=>results.length),0);
    await cmd({action:'send',thread,text:'Generate it'});
    state=await wait(thread);
    assert.deepEqual(state.messages.at(-1).jobIds,['job-one']);
    assert.deepEqual(await page.evaluate(()=>results[0].tags),['@Image-1']);
    await cmd({action:'send',thread:existing,text:'Open Phone'});
    await wait(existing);
    assert.deepEqual(await page.evaluate(()=>nav),[]);
    const session=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),storage);
    assert.equal(session.threads[session.selected].input,'Private unsent message');
    assert.equal(session.threads[session.selected].proposal,'Private draft');
    assert.doesNotMatch(JSON.stringify(calls),/Private unsent message|Secret desktop prompt/);
    await cmd({action:'send',thread,text:'Describe @Image-2',refs:[{...reference,path:'invalid'}]});
    assert.match((await wait(thread)).error,/Studio upload/);
    assert.equal((await cmd({action:'hide',thread})).threads.length,1);
    await assert.rejects(cmd({action:'state',thread}));
    revoke=true;reply='A small kite.';
    await cmd({action:'send',thread:existing,text:'Generate an image of a paper kite'});
    await page.waitForFunction(()=>!window.allowed);
    await assert.rejects(cmd({action:'state',thread:existing}));
    await page.evaluate(()=>window.allowed=true);
    assert.match((await wait(existing)).error,/Device removed/);
    assert.equal(await page.evaluate(()=>results.length),1);
    assert.deepEqual(errors,[]);
    console.log('Remote desktop Chat checks passed with local drafts, hidden threads, model selection, files, generation and revocation.');
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
