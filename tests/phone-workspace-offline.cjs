// Run with the ComfyUI Python environment and playwright-core. No server or model calls.
const {chromium,webkit}=require('playwright-core');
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
  // WebKit rejects navigation before route interception in offline mode.
  // Both engines fulfill or abort every request in the context handler below.
  const ctx=await browser.newContext({offline:browser.browserType()!==webkit,isMobile:true,hasTouch:true,viewport:{width:360,height:760},
    serviceWorkers:'block',userAgent:android?'Android':'GenerationStudioIOS'});
  const errors=[],calls=[],media=[],saved=[];
  let allowed=false,delayChat=false,releaseChat,emptyQueue=false,showResults=false;
  const image={id:'a'.repeat(24),kind:'image',name:'Alpine-lake_00001_.png',size:3400000,time:Date.UTC(2026,11,24,8,16)};
  const clip={id:'b'.repeat(24),kind:'video',name:'Alpine-sunrise_00002_.mp4',size:4600000,time:image.time};
  const soundtrack={id:'c'.repeat(24),kind:'audio',name:'Alpine-wind_00003_.flac',size:35000000,time:image.time};
  const priorFailure='Choose just one generation model per message.';
  let includeAudio=false,restoreSaved=false,restoreAttempts=0;
  const savedId='e'.repeat(24),savedUpload='f'.repeat(24);
  function respond({op,request,...data}){
    calls.push({op,request,...data});
    if(op==='state')return {paired:true,models:mockModels,jobs:showResults?[{...image,model:'MiniMax H3',status:'completed',ready:true}]:[],workspace:allowed,name:'Test device'};
    if(op==='library'){
      const items=[image,...(showResults?[clip]:[]),...(includeAudio?[soundtrack]:[])]
        .filter(item=>data.kind==='all'||data.kind===item.kind);
      return {total:items.length,items};
    }
    if(op==='attachSaved'){
      assert.deepEqual(data,{id:savedId});
      // Simulate a stale handle on the second Generate. The phone must
      // recheck the saved file, preserving the draft without submitting.
      return ++restoreAttempts===1?{id:savedUpload}:{error:'Reattach the unavailable saved file.'};
    }
    if(op==='submit'){
      assert.equal(data.mode,'frames');
      assert.deepEqual(data.refs,[savedUpload,'pc-reference']);
      return {ticket:'offline-only'};
    }
    if(op==='attach'){
      assert.deepEqual(data,{id:'a'.repeat(24)});
      return {id:'pc-reference'};
    }
    if(op==='events')return data.since===undefined?{cursor:1,events:[]}:{cursor:4,events:[
      {id:2,kind:'image',status:'completed'},{id:3,kind:'audio',status:'failed'},{id:4,kind:'chat',status:'completed'}]};
    if(op==='recipe')return {kind:'image',mode:'text',model:'h3',prompt:'Sample prompt',settings:{pixels:1024,seed:17}};
    if(op==='director')return {project:'p',projects:[{id:'p',title:'Alpine lake'}],plan:{remaining:0},shots:[],title:'Alpine lake'};
    if(op==='chat'&&delayChat){
      delayChat=false;
      return new Promise(resolve=>{releaseChat=()=>resolve(respond({op,request,...data}))});
    }
    if(op==='chat'&&restoreSaved){
      const inputs=[
        {tag:'@Image-5',name:'gallery.png',source:{savedId,size:1234}},
        {tag:'@Image-8',name:image.name,source:{libraryId:image.id,size:image.size}}
      ];
      return {thread:request.thread,threads:[],busy:false,hidden:false,tags:inputs.map(r=>r.tag),references:inputs,models:[],
        messages:[{role:'user',turn:'updated-turn',text:'Follow the last two references'},
          {role:'assistant',turn:'updated-turn',text:'Pan from @Image-5 to @Image-8',
            draft:{kind:'video',mode:'frames',model:'hyperflow',inputs}}]};
    }
    if(op==='chat')return {thread:request.thread,hidden:!!request.hidden,
      ...(request.thread==='one'?{error:priorFailure}:{}),
      threads:request.hidden?[{id:'secret',title:'Private collection'}]:[{id:'one',title:'Sound design'},{id:'two',title:'Mountain film'}],
      reservedTags:request.thread==='one'?['@Audio-1']:[],
      messages:[{role:'assistant',text:'Your 15-second lake scene is ready.',jobIds:['job1'],
      outputs:[{kind:'video',id:'b'.repeat(24),time:Date.UTC(2026,11,24,8,19),status:'completed'}]}],busy:false,models:[]};
    if(op==='queue')return {jobs:emptyQueue?[]:[{kind:'image',status:'running',source:'Studio',progress:3}]};
    throw Error('Unexpected action '+op);
  }
  await ctx.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.protocol==='blob:'&&url.origin==='https://offline.invalid')return route.continue();
    if(url.host!=='offline.invalid'){errors.push('Unexpected request '+url.protocol+' '+url.host);return route.abort()}
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:android?
      html.replace('<head>','<head><script src="/android-bridge.js"></script>'):html});
    if(url.pathname==='/android-bridge.js')return route.fulfill({path:path.resolve(__dirname,'../mobile/android/assets/bridge.js')});
    if(url.pathname==='/remote.mjs')return route.fulfill({contentType:'text/javascript',body:script});
    if(url.pathname==='/remote.css')return route.fulfill({path:path.join(dir,'web/remote.css')});
    if(url.pathname==='/phone')return route.fulfill({json:await respond(req.postDataJSON())});
    if(url.pathname.startsWith('/result/')){
      media.push(url.href);
      if(url.pathname.endsWith(image.id))return route.fulfill({path:path.join(dir,'web/art/alpine.svg')});
      if(url.pathname.endsWith(clip.id))return route.fulfill({contentType:'video/webm',body:require('./fixtures/preview-clip.cjs')});
    }
    return route.abort();
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  // The Windows WebKit port has no video decoder. Check the player as it is
  // inserted, before the unsupported-codec fallback removes it. Chromium
  // additionally loads media metadata from the offline fixture.
  const watchPlayer=browser.browserType()===webkit&&process.platform==='win32';
  if(watchPlayer)await page.addInitScript(()=>{
    window.openedVideos=[];
    new MutationObserver(records=>{
      for(const r of records)for(const node of r.addedNodes){
        if(node.tagName==='VIDEO'&&node.isConnected&&node.controls&&node.playsInline&&node.paused){
          window.openedVideos.push({path:node.getAttribute('src'),area:node.closest('[data-sr=results],[data-sr=chat]')?.dataset.sr});
        }
      }
    }).observe(document,{subtree:true,childList:true});
  });
  async function expectVideo(area){
    if(watchPlayer){
      await page.waitForFunction(([where,path])=>window.openedVideos.some(v=>v.area===where&&v.path===path),[area,'/result/'+clip.id]);
      await page.evaluate(()=>{window.openedVideos=[]});
      return;
    }
    await page.waitForFunction(id=>document.querySelector('[data-sr='+id+'] video')?.readyState>=1,area);
    assert.equal(await sr(area).locator('video').evaluate(v=>v.paused&&v.controls&&v.playsInline),true);
  }
  if(android){
    await page.exposeFunction('desktop',respond);
    await page.exposeFunction('saveOriginal',url=>saved.push(url));
    await page.addInitScript(()=>{window.StudioAndroid={
      screenshotPrivacy:enabled=>{window.protected=enabled},
      openTailscaleStore:()=>{window.storeRequest='open'},
      notifications:action=>{window.asked=action;window.studioNotificationStatus(action==='enable')},
      submit:(id,path,mime,body)=>window.desktop(JSON.parse(body)).then(r=>window.__studioReply(id,200,JSON.stringify(r))),
      save:url=>window.saveOriginal(url)
    }});
  }else await page.addInitScript(()=>{
    window.alertKinds=[];
    window.webkit={messageHandlers:{studioTailscale:{postMessage:v=>{window.storeRequest=v}},studioPrivacy:{postMessage:v=>{window.protected=v==='on'}},studioNotifications:{postMessage:action=>{
      if(['status','enable','disable'].includes(action))window.studioNotificationStatus(action==='enable');
      else window.alertKinds.push(action);
    }}}};
  });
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
  await sr('device').click();
  const help=page.locator('[data-page=device] .sr-guide');
  await help.locator('summary').click();
  assert.equal(await help.locator('a:visible').count(),0);
  await help.getByRole('button',{name:'Different networks'}).click();
  assert.equal(await help.locator('a:visible').count(),1);
  assert.equal(await page.evaluate(()=>window.storeRequest),undefined);
  await help.getByRole('link',{name:android?/Google Play/:/App Store/}).click();
  assert.equal(await page.evaluate(()=>window.storeRequest),'open');
  await help.locator('summary').click();
  await sr('notify').check();
  await capture('phone-notifications');
  if(android)assert.equal(await page.evaluate(()=>window.asked),'enable');
  else{
    await page.waitForFunction(()=>window.alertKinds.length===3,null,{timeout:9000});
    assert.deepEqual(await page.evaluate(()=>window.alertKinds),['success','failure','chat']);
  }
  await tab('create');await fit();await capture('phone-create-workspace');
  const sheet=page.locator('dialog.sr-sheet:not([data-chat])');
  const choose=name=>sheet.getByRole('button',{name,exact:true}).click();
  await page.locator('[data-choice=mode]').click();
  await choose('Edit image');
  await page.locator('[data-page=create] .sr-attach').click();
  await choose('PC Library');
  await choose('Alpine-lake_00001_.png');
  await choose('Attach selected');
  assert.equal(await sr('tags').locator('.sr-ref').count(),1);
  assert.equal(await sr('tags').locator('img').count(),0);
  await sr('tags').getByRole('button',{name:/Remove/}).click();
  await tab('chat');await page.getByText('Your 15-second lake scene is ready.').waitFor();await fit();await capture('chat');
  assert.equal(await sr('chat').locator('video').count(),0);
  assert.equal(await sr('chat').locator('a[download]').first().getAttribute('href'),'/result/'+'b'.repeat(24)+'?download=1');
  const attach=sr('chat').getByRole('button',{name:'Attach files'});
  await attach.click();
  await capture('phone-attachments');
  const selected=page.waitForEvent('filechooser');
  await choose('Photos');
  const gallery=await selected;
  assert.equal(await gallery.element().getAttribute('accept'),'image/*,video/*');
  // Android and iOS can resume before the photo picker returns a selected file.
  delayChat=true;
  await page.evaluate(()=>{window.studioCover();document.dispatchEvent(new Event('visibilitychange'))});
  await page.waitForFunction(()=>document.querySelector('[data-chat=composer]').disabled);
  await gallery.setFiles({name:'autumn.png',mimeType:'image/png',buffer:Buffer.from('offline')});
  releaseChat();
  const remove=sr('chat').getByRole('button',{name:'Remove autumn.png'});
  await remove.waitFor();
  assert.equal(await sr('chat').locator('img').count(),0);
  const chat=id=>sr('chat').locator('[data-chat="'+id+'"]');
  const manual=async(id,value)=>{
    await chat(id).evaluate((select,value)=>{
      select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));
    },value);
  };
  await chat('draft').click();
  assert.equal(await chat('destination').inputValue(),'image:edit');
  await chat('draft-text').fill('From this frame @Image1 make a video, 10s');
  assert.equal(await chat('destination').inputValue(),'video:frames');
  await manual('destination','video:omni');
  await chat('draft-text').fill('From this frame @Image1 make a video, 15s');
  assert.equal(await chat('destination').inputValue(),'video:omni');
  await chat('apply-draft').click();
  await sr('tags').getByText('autumn.png').waitFor();
  assert.equal(await sr('mode').inputValue(),'omni');
  assert.equal(await sr('seconds').inputValue(),'15');
  assert.equal(await sr('prompt').inputValue(),'From this frame @Image-1 make a video, 15s');
  assert.equal(await sr('tags').locator('img').count(),0);
  await sr('tags').getByRole('button',{name:/Remove/}).click();
  await sr('prompt').fill('');
  await tab('chat');await remove.click();
  await attach.click();await choose('PC Library');
  await choose('Alpine-lake_00001_.png');
  await capture('phone-pc-picker');
  assert.equal(await sheet.locator('img,video,audio').count(),0);
  assert.equal(calls.some(c=>c.op==='attach'),false);
  await choose('Attach selected');
  await sr('chat').locator('[data-chat=prompt]').fill('Describe @Image-1');
  await sr('chat').locator('[data-chat=send]').click();
  await page.waitForFunction(()=>!document.querySelector('[data-chat=composer]').disabled);
  assert.deepEqual(calls.find(c=>c.request?.action==='send').request.refs,[image.id]);
  assert.equal(calls.some(c=>c.op==='attach'),false);
  await tab('director');await page.getByText('Storyboard',{exact:true}).waitFor();await fit();await capture('director');
  await tab('jobs');await page.getByText(/Studio · image · running/).waitFor();
  await capture('phone-queue');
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
  assert.equal(await page.evaluate(()=>window.protected),true);
  showResults=true;emptyQueue=true;
  await page.setViewportSize({width:390,height:765});
  await sr('privacy').click();
  assert.equal(await page.evaluate(()=>window.protected),false);
  await page.waitForFunction(()=>document.querySelector('[data-sr=results] img')?.naturalWidth>0);
  await fit();await capture('library-visible');
  await card.locator('article').nth(1).scrollIntoViewIfNeeded();
  await expectVideo('results');
  await sr('privacy').click();
  assert.equal(await page.evaluate(()=>window.protected),true);
  assert.equal(await card.locator('img,video,audio').count(),0);
  await sr('privacy').click();
  await tab('chat');
  await expectVideo('chat');
  await sr('privacy').click();
  assert.equal(await sr('chat').locator('video').count(),0);
  await sr('privacy').click();await expectVideo('chat');
  await tab('jobs');await page.getByText('0 active').waitFor();
  await page.evaluate(()=>{window.studioCover();window.studioResume()});
  await sr('jobs').locator('img').waitFor();
  await capture('phone-queue-empty');
  const linkToLibrary=sr('queue').getByRole('button',{name:'Open Library'});
  for(const width of [320,360,390,640]){
    await page.setViewportSize({width,height:720});await fit();
    const a=await sr('queue').getByText('0 active').boundingBox(),b=await linkToLibrary.boundingBox();
    assert.ok(b.height>=44&&(b.x>=a.x+a.width+8||b.y>=a.y+a.height+7),'Queue link collides at '+width);
  }
  await sr('hide').click();assert.equal(await sr('jobs').locator('img').count(),0);
  await linkToLibrary.click();await card.locator('img').waitFor();
  await sr('privacy').click();
  assert.equal(await page.locator('.sr-preview :is(img,video,audio)').count(),0);
  // Review phone-only attachments against the chosen PC thread. No generation,
  // upload, or hidden-chat lookup is allowed before explicit user action.
  await tab('chat');
  const field=id=>sr('chat').locator('[data-chat="'+id+'"]');
  // The current request drives Draft, even while Create still has the PC
  // Library recipe and the newest Chat message is about a different medium.
  const inspectDraft=async(text,mode,model,detail)=>{
    await field('prompt').fill(text);
    await field('draft').click();
    assert.equal(await field('draft-text').inputValue(),text);
    assert.equal(await field('destination').inputValue(),mode);
    assert.equal(await field('draft-model').inputValue(),model);
    assert.match(await field('draft-note').textContent(),detail);
    await field('close-draft').click();
  };
  await inspectDraft('Generate an image using MiniMax H3 Image at max resolution, 16:9','image:text','h3',/16:9.*2048 px/);
  await inspectDraft('Make a 15s video with HyperFlow H3 Flash, 9:16','video:text','hyperflow',/15s.*9:16/);
  await field('prompt').fill('Keep this new chat draft');
  includeAudio=true;
  await page.setViewportSize({width:320,height:670});
  await tab('library');
  const filter=type=>page.locator('[data-page=library] button[data-media='+type+']').click();
  const transfer=async item=>{
    const row=card.locator('article').filter({hasText:item.name});
    await row.getByRole('button',{name:'Send to Chat'}).click();
    await sheet.getByRole('button',{name:'Sound design'}).waitFor();
  };
  await filter('audio');
  await card.getByText(soundtrack.name).waitFor();
  assert.equal(await card.locator('article').count(),1);
  await fit();await capture('library-audio');
  const before=calls.length,priorMedia=media.length;
  await transfer(soundtrack);
  assert.equal(await sheet.getByText('Private collection').count(),0);
  assert.equal(calls.slice(before).some(c=>c.request?.hidden),false);
  await fit();await capture('send-to-chat');
  await sheet.getByRole('searchbox').fill('design');
  assert.equal(await sheet.getByText('Mountain film').count(),0);
  await choose('Sound design');
  await field('files').getByText(soundtrack.name).waitFor();
  assert.equal(await field('files').getByText('@Audio-2').count(),1);
  assert.equal(await field('prompt').inputValue(),'');
  // An idle PC snapshot can repeat the previous send's warning. A new
  // attachment and a refresh must not present it as a transfer failure.
  assert.equal(await field('status').isVisible(),false);
  await tab('jobs');await tab('chat');
  await page.waitForFunction(()=>!document.querySelector('[data-chat=composer]').disabled);
  assert.equal(await field('status').isVisible(),false);
  await field('prompt').fill('Compare @Audio-2');
  await tab('library');await filter('video');await card.getByText(clip.name).waitFor();
  assert.equal(await card.locator('article').count(),1);
  await transfer(clip);await choose('Hidden conversations');
  await sheet.getByText('Private collection').waitFor();
  assert.equal(await sheet.getByText('Mountain film').count(),0);
  assert.equal(await sheet.getByText('New chat').isVisible(),false);
  await choose('Private collection');
  await field('files').getByText(clip.name).waitFor();
  assert.match(await field('name').textContent(),/Hidden · Private collection/);
  await tab('library');await filter('image');await card.getByText(image.name).waitFor();
  await transfer(image);await choose('Sound design');
  await field('files').getByText(image.name).waitFor();
  assert.equal(await field('files').getByText(soundtrack.name).count(),1);
  assert.equal(await field('prompt').inputValue(),'Compare @Audio-2');
  assert.equal(await field('files').getByText(clip.name).count(),0);
  await tab('library');await filter('all');await card.getByText(soundtrack.name).waitFor();
  assert.equal(await card.locator('article').count(),3);
  await transfer(image);await choose('New chat');
  await field('files').getByText(image.name).waitFor();
  assert.equal(await field('prompt').inputValue(),'Keep this new chat draft');
  await inspectDraft('Edit @Image-1, max resolution','image:edit','h3',/1024 px/);
  await inspectDraft('Generate a 10s video using HyperFlow with @Image-1 (qwen-edit_00002_.png)','video:omni','hyperflow',/10s/);
  await inspectDraft('Make a video from this frame @Image-1 using Pika or HyperFlow at 16:9 and 15s duration','video:frames','hyperflow',/15s.*16:9/);
  assert.equal(calls.slice(before).some(c=>['attach','submit'].includes(c.op)||c.request?.action==='send'),false);
  assert.equal(media.length,priorMedia);
  await tab('library');await transfer(clip);await choose('Sound design');
  await field('files').getByText(clip.name).waitFor();
  await field('send').click();
  await page.waitForFunction(()=>!document.querySelector('[data-chat=composer]').disabled);
  assert.deepEqual(calls.filter(c=>c.request?.action==='send').at(-1).request.refs,[soundtrack.id,image.id,clip.id]);
  // The same warning on a new submission is real. Keep the draft for retry.
  assert.equal(await field('status').textContent(),priorFailure);
  assert.equal(await field('status').isVisible(),true);
  assert.equal(await field('prompt').inputValue(),'Compare @Audio-2');
  assert.equal(await field('files').getByText(clip.name).count(),1);
  await tab('create');await sr('prompt').fill('');
  restoreSaved=true;
  await tab('chat');
  await field('messages').getByRole('button',{name:'Draft',exact:true}).click();
  assert.equal(await field('destination').inputValue(),'video:frames');
  await field('apply-draft').click();
  await sr('tags').getByText('First · gallery.png').waitFor();
  await sr('tags').getByText('Last · '+image.name).waitFor();
  assert.equal(await sr('prompt').inputValue(),'Pan from @Image-1 to @Image-2');
  assert.equal(await sr('tags').locator('img').count(),0);
  assert.equal(calls.some(c=>['submit','attach','attachSaved'].includes(c.op)),false);
  assert.equal(await sr('prompt').getAttribute('aria-invalid'),'false');
  const start=calls.length;
  await sr('send').click();
  await page.locator('[data-tab=jobs][aria-pressed=true]').waitFor();
  assert.deepEqual(calls.slice(start).filter(c=>['attachSaved','attach','submit'].includes(c.op)).map(c=>c.op),
    ['attachSaved','attach','submit']);
  assert.equal(JSON.stringify(calls.find(c=>c.op==='submit')).includes(savedId),false);
  await tab('create');
  await sr('send').click();
  await sr('notice').filter({hasText:'Reattach the unavailable saved file.'}).waitFor();
  assert.equal(restoreAttempts,2);
  assert.equal(calls.filter(c=>c.op==='submit').length,1);
  assert.equal(await sr('tags').locator('.sr-ref').count(),2);
  restoreSaved=false;
  await tab('library');await transfer(image);
  await changeAccess(false);
  assert.equal(await sr('tags').locator('.sr-ref').count(),0);
  assert.equal(await sheet.isVisible(),false);
  assert.equal(await field('files').textContent(),'');
  assert.deepEqual(errors,[]);
  if(android)assert.equal(calls.some(c=>c.op==='events'),false);
  await ctx.close();
}
(async()=>{
  const safari=process.env.STUDIO_WEBKIT==='1';
  const browser=safari?await webkit.launch({headless:true}):await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking']});
  try{for(const android of (safari?[false]:[true,false]))await run(browser,android)}
  finally{await browser.close()}
  console.log(safari?'WebKit phone workspace passed.':'Served phone bundle passed both transport simulations, grant removal, privacy, queue, Chat, Director, Library, original download and draft reuse.');
})().catch(e=>{console.error(e);process.exitCode=1});
