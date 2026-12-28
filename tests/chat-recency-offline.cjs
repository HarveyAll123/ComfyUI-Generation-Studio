// Exercise both conversation lists against one offline desktop session.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const web=path.resolve(__dirname,'../local_generation_studio/web');
const key='studio.assistant.v1.project.demo';
const fixture=id=>({title:id,remoteId:id,input:'',messages:[
  {role:'user',content:'Hello'},{role:'assistant',mode:'chat',content:'Welcome'}]});

async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--mute-audio']});
  try{
    const page=await browser.newPage({offline:true,serviceWorkers:'block'});
    const errors=[];
    let fail=false;
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4000);
    await page.route('**/*',route=>{
      const p=new URL(route.request().url()).pathname;
      if(p==='/')return route.fulfill({body:'<!doctype html><section></section>',contentType:'text/html'});
      if(/^\/[\w-]+\.mjs$/.test(p))return route.fulfill({path:path.join(web,p.slice(1)),contentType:'text/javascript'});
      if(p.endsWith('/assistant/info'))return route.fulfill({json:{runtime:true}});
      if(p.endsWith('/assistant/scan'))return route.fulfill({json:{runtime:true,issues:[],profiles:[],
        models:[{id:'test',name:'Test',size:1000,locations:[{uid:'test',path:'/fake/test.gguf'}]}]}});
      if(p.endsWith('/assistant/chat'))return route.fulfill(fail?{status:400,json:{error:'Mock failure'}}:{json:{reply:'A reply.'}});
      return route.abort();
    });
    await page.goto('https://chat-order.invalid/');
    await page.evaluate(({key,threads,hiddenThreads})=>{
      localStorage.setItem(key,JSON.stringify({selected:0,threads,hiddenThreads,setup:{
        model:'test',profile:'base',version:1,location:'/fake/test.gguf',adapters:[],settings:{}}}));
      localStorage.setItem('studio.assistant.v1.preferences',JSON.stringify({device:'cpu',profiles:[],defaults:{},
        roots:[{source:'Folder',path:'/fake',enabled:true}]}));
    },{key,threads:['A','B','C'].map(fixture),hiddenThreads:['X','Y'].map(fixture)});
    const mount=()=>page.evaluate(async()=>{
      const {mountAssistant}=await import('/assistant.mjs');
      const app=mountAssistant(document.querySelector('section'),{project:()=>({id:'demo'}),toast:()=>{},
        getDraft:()=>({refs:[]}),busy:()=>false,privacy:()=>true,jobs:()=>[],models:()=>[]});
      window.command=data=>app.remoteCommand(data,async()=>{},'test-phone');
      app.refresh();
    });
    const remote=data=>page.evaluate(data=>window.command(data),data);
    const idle=async(thread,hidden=false)=>{
      for(let i=0;i<120;i++){
        const state=await remote({action:'state',thread,hidden});
        if(!state.busy)return state;
        await page.waitForTimeout(15);
      }
      throw Error('Chat did not finish.');
    };
    const checkOrder=async(order,active)=>{
      const state=await idle(order[0]);
      assert.deepEqual(state.threads.map(t=>t.id),order);
      assert.deepEqual(await page.locator('.as-thread span').allTextContents(),order);
      const book=await page.evaluate(key=>JSON.parse(localStorage[key]),key);
      assert.deepEqual(book.threads.map(t=>t.remoteId),order);
      assert.equal(book.threads[book.selected]?.remoteId,active);
    };
    await mount();
    await idle('A');
    const input=page.getByLabel('Creative brief');
    await page.locator('.as-thread').filter({hasText:'C'}).click();
    await input.fill('Pending on desktop');
    await checkOrder(['A','B','C'],'C');
    await remote({action:'send',thread:'B',text:'Hello'});
    await checkOrder(['B','A','C'],'C');
    assert.equal(await input.inputValue(),'Pending on desktop');
    await input.press('Enter');
    await checkOrder(['C','B','A'],'C');
    await remote({action:'send',thread:'Y',hidden:true,text:'Open Phone'});
    assert.deepEqual((await idle('Y',true)).threads.map(t=>t.id),['Y','X']);
    await checkOrder(['C','B','A'],'C');
    fail=true;
    await remote({action:'send',thread:'A',text:'Hi'});
    assert((await idle('A')).error);
    await checkOrder(['C','B','A'],'C');
    fail=false;
    // A failed edit must not reorder the original conversation or lose its messages.
    const before=await idle('A');
    const messagesForA=()=>page.evaluate(key=>JSON.parse(localStorage[key]).threads.find(row=>row.remoteId==='A').messages,key);
    const storedBefore=await messagesForA();
    await page.evaluate(key=>{
      const write=Storage.prototype.setItem;
      Storage.prototype.setItem=function(name,data){
        if(name===key&&JSON.parse(data).threads[0]?.remoteId==='A')throw Error('Storage full');
        return write.call(this,name,data);
      };
      window.restoreWrites=()=>Storage.prototype.setItem=write;
    },key);
    const editing=await remote({action:'edit',thread:'A',turn:before.messages[0].turn,text:'Changed message'});
    assert.equal(editing.revising,true);
    assert.deepEqual(editing.messages.map(m=>m.text),['Changed message']);
    assert.deepEqual(editing.threads.map(t=>t.id),['C','B','A']);
    const failedEdit=await idle('A');
    assert(failedEdit.error);
    assert.deepEqual(failedEdit.messages,before.messages);
    assert(!failedEdit.revising);
    assert.deepEqual(await messagesForA(),storedBefore);
    await checkOrder(['C','B','A'],'C');
    await page.evaluate(()=>{window.restoreWrites()});
    const retry=await remote({action:'regenerate',thread:'A',turn:failedEdit.messages[0].turn});
    assert.deepEqual(retry.messages.map(m=>m.text),['Hello']);
    assert.deepEqual(retry.threads.map(t=>t.id),['C','B','A']);
    await checkOrder(['A','C','B'],'C');
    const savedAfter=await messagesForA();
    assert.deepEqual(savedAfter.map(m=>m.content),['Hello','A reply.']);
    await page.reload();await mount();
    await checkOrder(['A','C','B'],'C');
    assert.deepEqual(await messagesForA(),savedAfter);
    await page.getByRole('button',{name:'New chat',exact:true}).click();
    await input.fill('Keep this unsent');
    await remote({action:'send',thread:'B',text:'Open Phone'});
    await checkOrder(['B','A','C'],undefined);
    assert.equal(await input.inputValue(),'Keep this unsent');
    assert.deepEqual(errors,[]);
    console.log('Desktop and Remote recency passed, including hidden chats, failed sends, drafts, revisions and restart.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
