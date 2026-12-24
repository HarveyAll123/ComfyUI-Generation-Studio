// Run with the ComfyUI Python environment and playwright-core. No server or model calls.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const dir=path.resolve(__dirname,'../local_generation_studio');
const html=fs.readFileSync(path.join(dir,'remote.py'),'utf8').split('PAGE = """')[1].split('"""')[0];
const script=execFileSync(process.env.STUDIO_PYTHON||'python',['-B','-c',
  "import runpy,sys;sys.stdout.buffer.write(runpy.run_path('remote.py')['_mobile_script']())"],{cwd:dir});
const mockModels=[{kind:'image',id:'h3',name:'MiniMax H3',modes:['text','edit'],sizes:[1024,2048],editSizes:[768,1024]},
  {kind:'video',id:'hyperflow',name:'HyperFlow',modes:['text','frames','omni'],seconds:[5,10,15]},
  {kind:'audio',id:'sound',name:'Studio Audio',modes:['text'],formats:['flac','mp3'],seconds:[5,10]}];
async function run(browser,android){
  const ctx=await browser.newContext({offline:true,isMobile:true,hasTouch:true,viewport:{width:360,height:760},
    serviceWorkers:'block',userAgent:android?'Android':'GenerationStudioIOS'});
  const errors=[],calls=[],media=[],saved=[];
  let allowed=false;
  function respond({op,request,...data}){
    calls.push({op,request,...data});
    if(op==='state')return {paired:true,models:mockModels,jobs:[],workspace:allowed,name:'Test device'};
    if(op==='library')return {total:1,items:[{id:'a'.repeat(24),kind:'image',name:'Alpine-lake_00001_.png',size:3400000,time:Date.UTC(2026,11,24,8,16)}]};
    if(op==='recipe')return {kind:'image',mode:'text',model:'h3',prompt:'Sample prompt',settings:{pixels:1024,seed:17}};
    if(op==='director')return {project:'p',projects:[{id:'p',title:'Alpine lake'}],plan:{remaining:0},shots:[],title:'Alpine lake'};
    if(op==='chat')return {thread:request.thread,threads:[],messages:[{role:'assistant',text:'Your 15-second lake scene is ready.',jobIds:['job1'],
      outputs:[{kind:'video',id:'b'.repeat(24),time:Date.UTC(2026,11,24,8,19),status:'completed'}]}],busy:false,models:[]};
    if(op==='queue')return {jobs:[{kind:'image',status:'running',source:'Studio',progress:3}]};
    throw Error('Unexpected action '+op);
  }
  await ctx.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.host!=='offline.invalid')throw Error('Unexpected host');
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:android?
      html.replace('<head>','<head><script src="/android-bridge.js"></script>'):html});
    if(url.pathname==='/android-bridge.js')return route.fulfill({path:path.resolve(__dirname,'../mobile/android/assets/bridge.js')});
    if(url.pathname==='/remote.mjs')return route.fulfill({contentType:'text/javascript',body:script});
    if(url.pathname==='/remote.css')return route.fulfill({path:path.join(dir,'web/remote.css')});
    if(url.pathname==='/phone')return route.fulfill({json:respond(req.postDataJSON())});
    if(url.pathname.startsWith('/result/'))media.push(url.href);
    return route.abort();
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  if(android){
    await page.exposeFunction('desktop',respond);
    await page.exposeFunction('saveOriginal',url=>saved.push(url));
    await page.addInitScript(()=>{window.StudioAndroid={
      submit:(id,path,mime,body)=>window.desktop(JSON.parse(body)).then(r=>window.__studioReply(id,200,JSON.stringify(r))),
      save:url=>window.saveOriginal(url)
    }});
  }
  const sr=id=>page.locator('[data-sr="'+id+'"]');
  const tab=id=>page.locator('[data-tab="'+id+'"]').click();
  const fit=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const capture=async key=>{
    if(process.env.STUDIO_QA_DIR&&android)await page.screenshot({animations:'disabled',path:path.join(process.env.STUDIO_QA_DIR,key+'.png')});
  };
  await page.goto('https://offline.invalid/');
  await sr('studio').waitFor();await fit();
  const changeAccess=async enable=>{
    allowed=enable;
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await page.locator('[data-tab=library]').waitFor({state:enable?'visible':'hidden'});
    for(const name of ['chat','director','library'])assert.equal(await page.locator('[data-tab='+name+']').isVisible(),enable);
  };
  assert.equal(await page.locator('[data-tab=library]').isVisible(),false);
  await changeAccess(true);
  await tab('chat');await page.getByText('Your 15-second lake scene is ready.').waitFor();await fit();await capture('chat');
  assert.equal(await sr('chat').locator('video').count(),0);
  assert.equal(await sr('chat').locator('a[download]').first().getAttribute('href'),'/result/'+'b'.repeat(24)+'?download=1');
  await tab('director');await page.getByText('Storyboard',{exact:true}).waitFor();await fit();await capture('director');
  await tab('jobs');await page.getByText(/Studio · image · running/).waitFor();
  await tab('library');await page.getByText('Alpine-lake_00001_.png').waitFor();
  await fit();await capture('library');
  const card=sr('results');
  assert.equal(await card.locator('img,video,audio').count(),0);
  const link=card.locator('a[download]').first();
  assert.equal(await link.getAttribute('href'),'/result/'+'a'.repeat(24)+'?download=1');
  if(android){await link.click();assert.equal(saved.length,1)}
  await card.getByText('Prompt',{exact:true}).click();
  await card.getByText('Use as draft',{exact:true}).click();
  assert.equal(await sr('prompt').inputValue(),'Sample prompt');
  assert.equal(await sr('seed').inputValue(),'17');
  assert.equal(await sr('pixels').inputValue(),'1024');
  assert.equal(calls.some(c=>c.op==='submit'),false);
  await page.setViewportSize({width:320,height:670});await fit();
  await tab('library');await page.getByText('Alpine-lake_00001_.png').waitFor();
  await changeAccess(false);
  assert.equal(await card.locator('article').count(),0);
  assert.equal(await sr('chat').locator('[data-chat=messages]').textContent(),'');
  assert.equal(await sr('director').textContent(),'');
  await changeAccess(true);
  await tab('library');await page.getByText('Alpine-lake_00001_.png').waitFor();
  assert.deepEqual(media,[]);assert.deepEqual(errors,[]);
  await ctx.close();
}
(async()=>{
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking']});
  try{for(const android of [true,false])await run(browser,android)}
  finally{await browser.close()}
  console.log('Served phone bundle passed both transport simulations, grant removal, privacy, queue, Chat, Director, Library, original download and draft reuse.');
})().catch(e=>{console.error(e);process.exitCode=1});
