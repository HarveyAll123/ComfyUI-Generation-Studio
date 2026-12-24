// Offline Chromium integration of the actual companion script and mobile UI.
// This exercises the JavaScript side. It does not start Studio or a mobile OS.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const dir=path.resolve(__dirname,'../../../local_generation_studio');
const html=fs.readFileSync(path.join(dir,'remote.py'),'utf8').split('PAGE = """')[1].split('"""')[0]
  .replace('<head>','<head><script src="/android-bridge.js"></script>');
const activity=fs.readFileSync(path.join(__dirname,'../src/MainActivity.java'),'utf8');
assert.match(activity,/private boolean screenshotPrivacy=true/,'Block until the paired workspace sends a setting');
assert.match(activity,/@JavascriptInterface public void screenshotPrivacy\(boolean enabled\)/);
assert.match(activity,/WindowManager\.LayoutParams\.FLAG_SECURE/);
assert.match(activity,/protectWindow\(openSheet\.getWindow\(\)\)/,'Use the same protection for dialogs');
assert.match(activity,/window\.studioResume\?\.\(\)/,'Restore previews after opening the picker');
assert.match(activity,/setRecentsScreenshotEnabled\(false\)/,'Keep snapshots out of Recents on Android 13+');
assert.match(activity,/@JavascriptInterface public void openTailscaleStore\(\)/);
assert.match(activity,/window===window.top && !document.hidden && navigator.userActivation\?\.isActive===true/);
assert.ok(activity.includes('https://play.google.com/store/apps/details?id=com.tailscale.ipn'));
const policy=activity.split('headers.put("Content-Security-Policy","')[1].split('"')[0];
async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--disable-sync','--no-first-run']});
  try{
    const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:360,height:740},hasTouch:true,isMobile:true});
    const errors=[],unexpected=[];
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.host!=='offline.invalid'){unexpected.push(url.host);return route.abort()}
      if(url.pathname==='/')return route.fulfill({body:html,contentType:'text/html',headers:{'Content-Security-Policy':policy}});
      if(url.pathname==='/android-bridge.js')return route.fulfill({path:path.join(__dirname,'../assets/bridge.js'),contentType:'application/javascript'});
      if(url.pathname==='/remote.mjs')return route.fulfill({contentType:'text/javascript',
        body:['remote.mjs','phone-controls.mjs'].map(file=>fs.readFileSync(path.join(dir,'web',file),'utf8')).join('\n')});
      if(url.pathname==='/remote.css')return route.fulfill({
        path:path.join(dir,'web',url.pathname),contentType:url.pathname.endsWith('mjs')?'text/javascript':'text/css'});
      if(!['/manifest.webmanifest','/favicon.ico'].includes(url.pathname))unexpected.push(url.pathname);
      return route.abort();
    });
    const page=await context.newPage();
    await page.addInitScript(()=>{
      window.captureFlags=[];
      window.storeRequests=[];
      const models=[{kind:'image',id:'test',name:'Photo',modes:['text','edit'],maxRefs:4},
        {kind:'video',id:'motion',name:'Motion',modes:['frames','omni'],seconds:[5],maxRefs:12},
        {kind:'video',id:'pictures',name:'Pictures',modes:['omni'],seconds:[5],audioRefs:false,videoRefs:false,maxRefs:9}];
      let paired=false;
      const jobs=[];
      window.saved=[];
      window.sent=[];
      window.uploaded=[];
      window.StudioAndroid={
        openTailscaleStore(...args){window.storeRequests.push([navigator.userActivation.isActive,args])},
        screenshotPrivacy(enabled){window.captureFlags.push(enabled)},
        chunk(id,b64){return atob(b64).length>0},
        submit(id,path,mime,payload){
          if(path==='/upload'){
            window.uploaded.push(mime);
            window.__studioReply(id,200,JSON.stringify({id:'ref'+window.uploaded.length}));
            return;
          }
          const body=JSON.parse(payload);
          if(path!=='/phone'||mime!=='application/json')throw Error('Unexpected request');
          if(body.op==='state'&&window.simulateDisconnect){
            setTimeout(()=>window.__studioReply(id,0,''),0);
            return;
          }
          if(body.op==='pair')paired=body.code==='12345678';
          if(body.op==='submit'){
            window.sent.push(body);
            jobs.push({kind:body.kind,model:body.model,id:'abcdef1234567890abcdef12',status:'completed',ready:true,canCopy:true,time:Date.now()});
          }
          setTimeout(()=>window.__studioReply(id,200,JSON.stringify(body.op==='pair'?{check:'654321'}:{paired,jobs,models})),0);
        },
        save(url){window.saved.push(new URL(url).search)}
      };
    });
    page.setDefaultTimeout(4800);
    page.on('pageerror',e=>errors.push(e.message));
    const field=k=>page.locator('[data-sr="'+k+'"]');
    await page.goto('https://offline.invalid/#12345678');
    const guide=field('pair').locator('.sr-guide');
    await guide.locator('summary').click();
    assert.equal(await guide.locator('a').isVisible(),false);
    await guide.getByRole('button',{name:'Different networks'}).click();
    assert.deepEqual(await page.evaluate(()=>window.storeRequests),[]);
    await guide.getByRole('link',{name:'Google Play'}).click();
    assert.deepEqual(await page.evaluate(()=>window.storeRequests),[[true,[]]]);
    await guide.locator('summary').click();
    await field('request').click();
    await field('studio').waitFor();
    assert.equal(await page.evaluate(()=>window.captureFlags.at(-1)),true);
    await field('privacy').click();
    assert.equal(await page.evaluate(()=>window.captureFlags.at(-1)),false);
    await page.evaluate(()=>{window.simulateDisconnect=true;window.studioCover();window.studioResume()});
    await page.waitForFunction(()=>window.captureFlags.at(-1)===true);
    await page.evaluate(()=>{window.simulateDisconnect=false;window.studioCover();window.studioResume()});
    await page.waitForFunction(()=>window.captureFlags.at(-1)===false);
    await field('privacy').click();
    assert.equal(await page.evaluate(()=>window.captureFlags.at(-1)),true);
    await page.getByRole('button',{name:'Video',exact:true}).click();
    const picker=field('files');
    assert.doesNotMatch(await picker.getAttribute('accept'),/audio|video/);
    await page.locator('[data-choice=models]').click();
    await page.locator('.sr-sheet').getByRole('button',{name:'Pictures',exact:true}).click();
    assert.doesNotMatch(await picker.getAttribute('accept'),/audio|video/);
    await picker.setInputFiles({name:'clip.mp4',mimeType:'video/mp4',buffer:Buffer.from('offline fixture')});
    assert.equal(await field('tags').locator('.sr-ref').count(),0);
    await page.locator('[data-choice=models]').click();
    await page.locator('.sr-sheet').getByRole('button',{name:'Motion',exact:true}).click();
    await page.locator('[data-choice=mode]').click();
    await page.locator('.sr-sheet').getByRole('button',{name:'Omni',exact:true}).click();
    assert.match(await picker.getAttribute('accept'),/video\/mp4.*audio\/wav/);
    await field('prompt').fill('Test visual requirement');
    await picker.setInputFiles({name:'voice.wav',mimeType:'audio/wav',buffer:Buffer.from('offline fixture')});
    await field('send').click();
    assert.equal(await page.evaluate(()=>window.uploaded.length),0);
    await field('tags').getByRole('button',{name:'Remove voice.wav'}).click();
    // Only the picker and bridge are exercised. No media is decoded or sent to a real server.
    await picker.setInputFiles(['image/png','video/mp4','audio/wav'].map(mimeType=>({
      name:'ref.'+mimeType.split('/')[1],mimeType,buffer:Buffer.from('offline fixture')
    })));
    assert.equal(await field('tags').locator('img,video,audio').count(),0);
    for(const type of ['Image','Video','Audio'])await field('tags').getByText('@'+type+'-1',{exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>window.uploaded),[]);
    await field('prompt').fill('Offline UI check');
    await field('send').click();
    await page.getByText('Download',{exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>window.uploaded),['image/png','video/mp4','audio/wav']);
    assert.deepEqual(await page.evaluate(()=>window.sent[0].refs),['ref1','ref2','ref3']);
    await page.getByText('Phone copy',{exact:true}).click();
    await page.evaluate(()=>window.studioCover());
    assert.deepEqual(await page.evaluate(()=>window.saved),['?download=1','?small=1']);
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    console.log('Android bridge integration passed for offline pairing, a user-initiated Google Play request, privacy changes, reconnects and downloads.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
