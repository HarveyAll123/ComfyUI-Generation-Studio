// Offline. Set NODE_PATH to the directory containing playwright-core.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const dir=path.resolve(__dirname,'../local_generation_studio');
const html=fs.readFileSync(path.join(dir,'remote.py'),'utf8').split('PAGE = """')[1].split('"""')[0];
const models=[{kind:'image',id:'test',name:'Photo',modes:['text','edit'],maxRefs:4},
  {kind:'video',id:'video',name:'Motion',modes:['text','frames','omni'],audio:true,seconds:[4,5,6]},
  {kind:'audio',id:'sound',name:'Sound',modes:['text'],seconds:[3,5,10]}];
async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking',
    '--disable-sync','--no-first-run']});
  try{
    const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:375,height:800},
      hasTouch:true,isMobile:true});
    const errors=[],jobs=[],reads=[];
    let paired=false,request,reconnect=false;
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      assert.equal(url.host,'offline.invalid');
      if(url.pathname==='/')return route.fulfill({body:html,contentType:'text/html',headers:{
        'Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"}});
      if(url.pathname==='/remote.mjs')return route.fulfill({contentType:'text/javascript',
        body:['remote.mjs','phone-controls.mjs'].map(file=>fs.readFileSync(path.join(dir,'web',file),'utf8')).join('\n')});
      if(['/remote.css','/studio.css'].includes(url.pathname))return route.fulfill({
        path:path.join(dir,'web',url.pathname),contentType:url.pathname.endsWith('mjs')?'text/javascript':'text/css'});
      if(url.pathname==='/phone'){
        const headers=await req.allHeaders();
        assert.equal(headers.origin,'https://offline.invalid');
        const body=req.postDataJSON();
        if(body.op==='pair'){
          assert.equal(body.code,'12345678');paired=true;
          return route.fulfill({json:{check:'654321'}});
        }
        if(body.op==='forget')paired=false;
        if(body.op==='submit'){
          request=body;
          jobs.push({kind:'image',model:'Photo',id:'a',status:'completed',ready:true,time:Date.now()});
        }
        return route.fulfill({json:{paired,jobs,models}});
      }
      if(url.pathname==='/result/a'){
        reads.push('result');
        return route.fulfill({contentType:'image/png',body:Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
      }
      if(url.pathname==='/desktop')return route.fulfill({contentType:'text/html; charset=utf-8',body:
        '<link rel=stylesheet href="/studio.css"><link rel=stylesheet href="/remote.css"><section id="remotePanel" hidden></section><script type=module>'+
        'import {mountRemote} from "/remote.mjs";window.scanCount=0;window.remote=mountRemote(document.querySelector("section"),'+
        '{bridge:key=>{window.action=key;return true},loadAudioModels:async()=>{window.scanCount++},models:()=>window.scanCount?[{kind:"audio",id:"sound"}]:[],jobs:()=>[],busy:()=>false,toast:()=>{}})</script>'});
      if(url.pathname==='/api/generation-studio/remote'){
        reads.push('desktop');
        assert.equal(req.headers()['x-studio-remote'],'1');
        if(reconnect){
          const data=req.postDataJSON();
          if(data.op==='hello')return route.fulfill({json:{enabled:true,owner:true,auto:true,devices:[]}});
          if(data.op==='sync'){
            assert.equal(data.models[0]?.kind,'audio');
            return route.fulfill({json:{enabled:false,owner:false,devices:[],commands:[]}});
          }
        }
        const enabled=['start','sync'].includes(req.postDataJSON().op);
        if(req.postDataJSON().op==='sync')await new Promise(resolve=>setTimeout(resolve,80));
        return route.fulfill({json:{enabled,owner:enabled,devices:[{name:'Test phone',id:'device'}],commands:[],
          interfaces:[{name:'Adapter',ip:'192.168.1.40'}]}});
      }
      return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(6500);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',dialog=>dialog.accept());
    const field=k=>page.locator('[data-sr="'+k+'"]');
    const fit=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    async function guideCheck(label){
      const help=page.locator('.sr-guide:visible');
      await help.locator('summary').click();
      assert.match(await help.innerText(),/same network/);
      if(process.env.STUDIO_QA_DIR)await page.screenshot({path:path.join(process.env.STUDIO_QA_DIR,label+'-local.png'),fullPage:true,animations:'disabled'});
      await help.getByRole('button',{name:'Different networks'}).click();
      assert.equal(await help.getByRole('button',{name:'Different networks'}).getAttribute('aria-pressed'),'true');
      assert.match(await help.innerText(),/Tailscale/);
      assert.match(await help.innerText(),/Enable workspace/);
      assert.equal(await help.locator('a').first().evaluate(a=>getComputedStyle(a,'::after').content),'"↗"');
      assert.deepEqual(await help.locator('a').evaluateAll(list=>list.map(a=>a.href)),[
        'https://tailscale.com/download','https://play.google.com/store/apps/details?id=com.tailscale.ipn','https://apps.apple.com/app/tailscale/id1470499037'
      ]);
      if(label==='desktop')for(const [i,key] of ['download','android','ios'].entries()){
        await help.locator('a').nth(i).click();
        assert.equal(await page.evaluate(()=>window.action),'tailscale-'+key);
      }
      await fit();
      if(process.env.STUDIO_QA_DIR)await page.screenshot({path:path.join(process.env.STUDIO_QA_DIR,label+'-guide.png'),fullPage:true,animations:'disabled'});
      await help.getByRole('button',{name:'Same Wi-Fi / router'}).click();
      assert.doesNotMatch(await help.innerText(),/Tailscale/);
      await help.locator('summary').click();
    }
    await page.goto('https://offline.invalid/#12345678');
    await field('pair').waitFor();
    await fit();
    if(process.env.STUDIO_QA_DIR)await page.screenshot({path:path.join(process.env.STUDIO_QA_DIR,'phone-pair.png')});
    await guideCheck('pair');
    await field('request').click();
    await field('studio').waitFor();
    assert.equal(await field('privacy').getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:'Audio',exact:true}).click();
    assert.equal(await field('duration').isVisible(),true);
    assert.equal(await field('ratio').isVisible(),false);
    assert.equal(await field('references').isVisible(),false);
    await page.getByRole('button',{name:'Video',exact:true}).click();
    await page.locator('[data-choice=mode]').click();
    await page.locator('.sr-sheet').getByRole('button',{name:'Omni',exact:true}).click();
    assert.equal(await page.locator('.sr-attach').isVisible(),true);
    await fit();
    await field('files').setInputFiles({name:'ref.png',mimeType:'image/png',buffer:Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
    assert.equal(await page.locator('img').count(),0);
    await field('peek').click();
    assert.equal(await page.locator('img').count(),1);
    await field('privacy').click();
    await field('privacy').click();
    assert.equal(await field('privacy').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('img').count(),0);
    await field('peek').click();
    await page.evaluate(()=>window.studioCover());
    assert.equal(await page.locator('img').count(),0);
    await page.evaluate(()=>window.studioResume());
    await page.getByRole('button',{name:'Image',exact:true}).click();
    await page.locator('[data-choice=mode]').click();
    await page.locator('.sr-sheet').getByRole('button',{name:'Text',exact:true}).click();
    await field('prompt').fill('Test job');
    if(process.env.STUDIO_QA_DIR)await page.screenshot({path:path.join(process.env.STUDIO_QA_DIR,'phone-create.png')});
    await field('send').click();
    await page.getByText('Download',{exact:true}).waitFor();
    assert.equal(request.prompt,'Test job');
    assert.deepEqual(reads,[]);
    await page.getByRole('button',{name:'Show',exact:true}).click();
    if(process.env.STUDIO_QA_DIR){
      assert.equal(await field('status').innerText(),'Connected');
      await page.screenshot({path:path.join(process.env.STUDIO_QA_DIR,'phone-jobs.png')});
    }
    await page.waitForFunction(()=>document.querySelector('img')?.complete);
    assert.equal(reads.length,1);
    await field('hide').click();
    assert.equal(await page.locator('img').count(),0);
    await page.setViewportSize({width:320,height:668});
    await fit();
    await page.locator('[data-tab=device]').click();
    await guideCheck('connected');
    await field('forget').click();
    await page.locator('.sr-sheet').getByRole('button',{name:'Forget',exact:true}).click();
    await field('pair').waitFor();
    await page.setViewportSize({width:1180,height:740});
    await page.goto('https://offline.invalid/desktop');
    assert.deepEqual(reads,['result']);
    await page.evaluate(()=>{document.querySelector('section').hidden=false;return window.remote.refresh()});
    assert.deepEqual(reads,['result','desktop']);
    await guideCheck('desktop');
    assert.deepEqual(reads,['result','desktop']);
    await field('host').selectOption('192.168.1.40');
    assert.equal(await field('start').isEnabled(),true);
    await fit();
    assert.equal(await page.evaluate(()=>window.scanCount),0);
    const permission=page.getByRole('button',{name:'Enable workspace'});
    assert.equal(await permission.isDisabled(),true);
    await field('start').click();
    await field('stop').waitFor();
    assert.equal(await permission.isEnabled(),true);
    await field('stop').click();
    await field('start').waitFor();
    assert.equal(await permission.isDisabled(),true);
    reconnect=true;
    await page.evaluate(()=>localStorage.setItem('studio.remote.connectOnOpen','1'));
    await page.reload();
    await page.waitForFunction(()=>window.scanCount===1&&document.querySelector('[data-sr="state"]').textContent==='Off');
    assert.equal(await page.evaluate(()=>window.scanCount),1);
    assert.deepEqual(errors,[]);
    console.log('Offline remote OK: 320px, 375px, desktop, pairing, model modes, hidden result, reveal and forget');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});

