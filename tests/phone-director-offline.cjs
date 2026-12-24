// Desktop and phone run in the same isolated test document. The queue,
// references and transport are fixtures. No server, model or renderer starts.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../local_generation_studio/web');
async function test(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--disable-sync']});
  try{
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:360,height:740}});
    const errors=[],previews=[];
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.hostname!=='offline.invalid')throw Error('Unexpected address');
      if(url.pathname==='/api/view'){
        previews.push(Object.fromEntries(url.searchParams));
        return route.fulfill({contentType:'image/png',body:Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
      }
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:
        '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="remote.css">'+
        '<div id="desktop" hidden></div><main class="sr-mobile"><section id="phone" class="sr-shell"></section></main>'});
      if(!/^\/[a-z0-9-]+\.(mjs|css)$/.test(url.pathname))return route.abort();
      return route.fulfill({path:path.join(root,url.pathname),contentType:url.pathname.endsWith('.mjs')?'text/javascript':'text/css'});
    });
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    page.setDefaultTimeout(3500);
    await page.goto('https://offline.invalid/');
    await page.evaluate(async()=>{
      const {mountDirector}=await import('/director.mjs');
      const {mountPhoneDirector}=await import('/phone-director.mjs');
      const models=()=>[{name:'Pika H3 Flex',id:'pika',kind:'video',modes:['text','frames','omni'],first:true,last:true,
        audio:true,seconds:Array.from({length:11},(_,i)=>i+5),maxRefs:12},
        {name:'Ming',id:'ming',kind:'image',modes:['text','edit'],maxRefs:8},
        {name:'Sound',id:'sound',kind:'audio',modes:['text'],seconds:[5,10]}];
      window.queued=[];window.messages=[];window.auth=true;window.uploads=[];
      const desktop=mountDirector(document.querySelector('#desktop'),{
        toast:t=>messages.push(t),models,recentFiles:()=>[],jobs:()=>queued,assistantBusy:()=>false,busy:()=>false,
        prepare:async request=>({recipe:request}),cancel:async()=>true,
        enqueue(spec){queued.push({id:'job',status:'queued',spec});return 'job'}
      });
      window.rpc=(req,who='device-one')=>desktop.remoteCommand(req,async()=>window.auth,who);
      const call=async req=>{
        if(req.refs)req.refs=req.refs.map(index=>({type:'image',path:'H3_Studio/phone-'+'a'.repeat(32)+'.png',width:1,height:1}));
        const result=await rpc(req);
        if(result.shots)result.acceptsLabels=true;
        return result;
      };
      const {mountPhoneControls}=await import('/phone-controls.mjs');
      window.client=mountPhoneDirector(document.querySelector('#phone'),{
        referenceField:mountPhoneControls(document.body,{}).referenceField,
        call,models,notify:t=>messages.push(t),library:()=>{},privacy:()=>true,upload:async file=>String(uploads.push(file.name))
      });
      await client.refresh();
    });
    const click=async name=>page.getByRole('button',{name,exact:true}).click();
    const state=()=>page.evaluate(()=>rpc({action:'state'}));
    const snapshot=await state();
    assert.equal(snapshot.shots.length,0);
    await click('+ video');
    await page.getByLabel('Prompt',{exact:true}).fill('Seaside cliffs');
    await page.getByLabel('Seconds',{exact:true}).fill('25');
    await click('Save shot');
    const after=await state();
    assert.deepEqual(after.shot.split,[15,10]);
    assert.equal(after.shot.prompt,'Seaside cliffs');
    assert.equal(after.shot.versions.length,0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await click('Review shot');
    assert.equal(await page.evaluate(()=>window.queued.length),0);
    await click('Back');
    const results=await page.evaluate(async()=>{
      const failures=[];
      const rejected=async(command,who)=>{
        try{await rpc(command,who)}catch{failures.push(command.action)}
      };
      const call=async(action,data={})=>{
        const s=await rpc({action:'state'});
        return rpc({action,revision:s.revision,project:s.project,shot:s.shot.id,...data});
      };
      const draft=await call('review',{scope:'project'});
      const s=await rpc({action:'state'});
      const send={action:'queue',project:s.project,revision:s.revision,approval:draft.review.approval};
      await rejected(send,'other-device');
      await call('edit',{prompt:'New scenery'});
      await rejected(send);
      window.auth=false;await rejected({action:'state'});window.auth=true;
      const edited=await call('edit',{mode:'frames',labels:['First frame.png'],refs:[
        {type:'image',path:'H3_Studio/phone-'+'f'.repeat(32)+'.png',width:1,height:1}]});
      if(JSON.stringify(edited).includes('H3_Studio'))throw Error('Leaked a local path.');
      const [{name,tag}]=edited.shot.savedItems;
      if(name!=='First frame.png'||tag!=='@Image-1')throw Error('Wrong frame tag or label');
      const poster={action:'previewTag',shot:edited.shot.id,project:edited.project,revision:edited.revision,tag};
      const result=await rpc(poster);
      if(result.tag!==tag||!result.poster?.startsWith('/9j/')||Object.keys(result).length!==2)throw Error('Missing frame poster');
      window.auth=false;
      await rejected(poster);
      window.auth=true;
      await rejected({...poster,shot:'unavailable'});
      await rejected({...poster,project:'unavailable'});
      await rejected({...poster,tag:'@Image-2'});
      await rejected({action:'edit',project:edited.project,revision:edited.revision,shot:edited.shot.id,
        refs:[{type:'image',path:'H3_Studio/unknown.png'}]});
      await call('restore',{version:0});
      await rejected(poster);
      await call('duplicate');
      await call('move',{offset:-1});
      await call('remove');
      await client.refresh();
      return failures;
    });
    assert.deepEqual(results,['queue','queue','state','previewTag','previewTag','previewTag','previewTag','edit','previewTag']);
    assert.deepEqual(previews,[{filename:'phone-'+'f'.repeat(32)+'.png',subfolder:'H3_Studio',type:'input'}]);
    assert.equal((await state()).shots.length,1);
    await click('Review selected');
    await click('Approve & queue');
    await page.waitForFunction(()=>window.queued.length===1);
    assert.equal((await state()).plan.remaining,2);
    await click('Pause after clip');
    assert.equal((await state()).plan.paused,true);
    await click('Cancel plan');
    assert.equal((await state()).plan.remaining,0);
    await click('New project');
    assert.equal((await state()).projects.length,2);
    assert.equal((await state()).shots.length,0);
    await page.setViewportSize({width:320,height:660});
    await click('+ image');
    await click('Workflow · Text');
    await click('Edit image');
    await page.locator('input[type=file]').setInputFiles({name:'ref.png',mimeType:'image/png',buffer:Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
    assert.equal(await page.locator('img').count(),0);
    await click('Show previews');
    assert.equal(await page.locator('img').count(),1);
    await page.evaluate(()=>client.cover());
    assert.equal(await page.locator('img').count(),0);
    assert.deepEqual(await page.evaluate(()=>uploads),[]);
    await click('@Image-1');
    await click('Save shot');
    assert.equal((await state()).shot.refs,1);
    assert.deepEqual((await state()).shot.savedItems,[{tag:'@Image-1',name:'ref.png'}]);
    assert.deepEqual(await page.evaluate(()=>uploads),['ref.png']);
    await page.evaluate(async()=>{
      const picker=document.querySelector('#phone input[type=file]');
      picker.pendingSelection=document.createElement('input');
      document.body.append(picker.pendingSelection);
      client.cover();await client.refresh();
      if(!picker.isConnected)throw Error('Director lost its attachment target on resume');
      picker.pendingSelection.remove();delete picker.pendingSelection;
    });
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.getByLabel('Prompt',{exact:true}).fill('Updated @Image-1 prompt');
    await click('Save shot');
    assert.equal((await state()).shot.refs,1);
    await click('+ audio');
    await page.getByLabel('Prompt',{exact:true}).fill('Scene 2');
    await click('Save shot');
    assert.equal((await state()).shot.kind,'audio');
    await page.evaluate(()=>client.reset());
    assert.equal(await page.locator('#phone').innerText(),'');
    assert.deepEqual(errors,[]);
    console.log('Director offline OK: projects, edits, versions, references, review, approval, queue, pause, cancel, device isolation.');
  }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
