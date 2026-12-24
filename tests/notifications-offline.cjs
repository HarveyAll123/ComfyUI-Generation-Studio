// NODE_PATH must point to playwright-core. No desktop process, notification
// service, model, user media or live server is used.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');
const web=path.resolve(__dirname,'../local_generation_studio/web');
const origin='https://notices.invalid';
const html='<!doctype html><meta charset="utf-8">'+
  '<link rel="stylesheet" href="/studio.css"><link rel="stylesheet" href="/privacy.css">';

async function setup(page,host){
  await page.goto(origin+'/?'+(host?'desktop=1':''));
  await page.evaluate(async host=>{
    const calls=[],popups=[],commands=[],sounds=[],clips=new Map();
    window.test={calls,popups,commands,sounds,background:false};
    // Retain equality of source URLs without logging media or playing audio.
    window.Audio=class extends EventTarget{
      constructor(src){super();this.src=src}
      pause(){}
      async play(){
        if(!/^data:audio\/wav;base64,[a-zA-Z0-9+/]+=*$/.test(this.src)){
          sounds.push('unexpected source');return;
        }
        if(!clips.has(this.src))clips.set(this.src,clips.size+1);
        sounds.push(clips.get(this.src));
      }
    };
    if(host){
      const postMessage=command=>{
        if(command==='studio:ready-support'){
          window.dispatchEvent(new Event('studio-ready-extended'));
          window.dispatchEvent(new Event('studio-ready-supported'));
        }else if(command.startsWith('studio:ready:')){
          commands.push(command);
          // The native host knows when another window covers Studio. It can
          // show a reply even if the webview reports a visible document.
          if(command.split(':')[3]!=='chat'||test.background)popups.push(command);
        }
      };
      if(host==='windows')(window.chrome??={}).webview={postMessage};
      else window.webkit={messageHandlers:{studio:{postMessage}}};
    }else Object.defineProperty(document,'hidden',{get:()=>test.background});
    const {completionNotices}=await import('/notifications.mjs');
    const {icon}=await import('/ui.mjs');
    test.icon=name=>icon(name).querySelector('path').getAttribute('d');
    const notices=completionNotices((r,hidden)=>calls.push([r.kind,hidden]),()=>!test.muted);
    const canvas=document.createElement('canvas');
    canvas.width=64;canvas.height=40;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#429e5e';ctx.fillRect(0,0,64,40);
    const image=new Image();
    image.src=canvas.toDataURL();await image.decode();
    const video=document.createElement('video');
    video.muted=true;
    video.srcObject=canvas.captureStream(5);
    document.body.append(image,video);
    const playing=video.play();
    ctx.fillRect(0,0,64,40);
    await playing;
    if(!video.videoWidth)throw Error('Test video did not load.');
    test.media={image,video};
    test.reads=0;
    test.notify=(kind,hidden=false)=>{
      if(kind==='failed')return notices.failed(()=>calls.push(['queue']));
      if(kind==='chatfailed')return notices.failed(()=>calls.push(['chat']),true);
      if(kind==='chat')return notices.reply(()=>calls.push(['chat']));
      const record={kind,file:{filename:'sensitive-name'},prompt:'private words'};
      const media=hidden?new Proxy({},{get(){test.reads++;throw Error('Hidden media accessed')}}):test.media[kind];
      return notices.complete(record,media,hidden);
    };
    test.alert=token=>window.dispatchEvent(new CustomEvent('studio-chat-alert',{detail:token}));
    test.click=token=>window.dispatchEvent(new CustomEvent('studio-ready-click',{detail:token}));
  },host);
}

async function desktop(page,host){
  await setup(page,host);
  const expected=[],sounds=[];
  let suppressedToken;
  const verify=async(kind,hidden=false)=>{
    await page.evaluate(([kind,hidden])=>test.notify(kind,hidden),[kind,hidden]);
    const command=await page.evaluate(()=>test.popups.at(-1));
    assert.match(command,/^studio:ready:[a-f0-9-]{36}:(image|video|audio|failed|chatfailed|chat):[A-Za-z0-9+/=]*$/);
    const [,,token,type,jpeg]=command.split(':');
    assert.equal(type,kind);
    if(!hidden&&['image','video'].includes(kind)){
      assert.match(jpeg,/^\/9j\//,'revealed media needs a JPEG thumbnail');
      const dimensions=await page.evaluate(async jpeg=>{
        const thumb=new Image();
        thumb.src='data:image/jpeg;base64,'+jpeg;
        await thumb.decode();
        return [thumb.naturalWidth,thumb.naturalHeight];
      },jpeg);
      assert.deepEqual(dimensions,[144,144]);
    }else assert.equal(jpeg,'','no preview data for private or text-only notices');
    assert.equal(await page.locator('.readyCard').count(),0,'no duplicate in-app notification');
    if(kind==='chat'){
      await page.evaluate(old=>test.alert(old),suppressedToken);
      assert.deepEqual(await page.evaluate(()=>test.sounds),sounds,'suppressed and stale replies stay silent');
      await page.evaluate(id=>{test.alert(id);test.alert(id)},token);
    }
    // Clip identities are numbered by first play. Every result, including
    // covered results, shares one clip. Failures and replies each get their own.
    sounds.push(kind==='chat'?3:kind.endsWith('failed')?2:1);
    assert.deepEqual(await page.evaluate(()=>test.sounds),sounds,kind+' notification sound');
    await page.evaluate(()=>test.click('stale'));
    assert.deepEqual(await page.evaluate(()=>test.calls),expected);
    await page.evaluate(token=>{test.click(token);test.click(token)},token);
    if(kind==='chat')await page.evaluate(id=>test.alert(id),token);
    assert.deepEqual(await page.evaluate(()=>test.sounds),sounds,'clicks and expired alerts cannot repeat a sound');
    expected.push(kind==='failed'?['queue']:kind.startsWith('chat')?['chat']:[kind,hidden]);
    assert.deepEqual(await page.evaluate(()=>test.calls),expected);
    assert.equal(await page.evaluate(()=>test.popups.length),expected.length);
  };
  for(const kind of ['image','video','audio']){
    await verify(kind);
    await verify(kind,true);
  }
  assert.equal(await page.evaluate(()=>test.reads),0);
  await verify('failed');
  await verify('chatfailed');
  await page.evaluate(()=>test.notify('chat'));
  const suppressed=await page.evaluate(()=>test.commands.at(-1));
  assert.match(suppressed,/^studio:ready:[a-f0-9-]{36}:chat:$/,
    'the host must decide whether a visible webview is covered by another window');
  suppressedToken=suppressed.split(':')[2];
  assert.equal(await page.evaluate(()=>test.popups.length),expected.length,'visible Studio suppresses native Chat alerts');
  assert.deepEqual(await page.evaluate(()=>test.sounds),sounds,'suppressed native Chat alert must stay silent');
  assert.equal(await page.locator('.readyCard').count(),0);
  await page.evaluate(()=>{test.background=true});
  await verify('chat');
  assert.doesNotMatch(await page.evaluate(()=>test.commands.join('\n')),/sensitive-name|private words/);
}

async function fallback(page){
  await setup(page,null);
  const card=page.locator('.readyCard');
  const mark=card.locator('.readyMark');
  const checkIcon=async name=>{
    assert.equal(await mark.locator('img').count(),0);
    assert.equal(await mark.locator('path').getAttribute('d'),await page.evaluate(name=>test.icon(name),name));
  };
  const open=()=>card.locator('.openReady').click();
  for(const kind of ['image','video']){
    await page.evaluate(kind=>test.notify(kind,false),kind);
    assert.match(await mark.locator('img').getAttribute('src'),/^data:image\/jpeg;base64,\/9j\//);
    await card.locator('.dismissReady').click();
    await page.evaluate(kind=>test.notify(kind,true),kind);
    await checkIcon('done');
    await open();
  }
  assert.equal(await page.evaluate(()=>test.reads),0);
  for(const kind of ['failed','chatfailed']){
    await page.evaluate(kind=>test.notify(kind),kind);
    assert.equal(await page.locator('.readyCard.failed').count(),1);
    await checkIcon('close');
    const [r,g,b]=await mark.locator('svg').evaluate(node=>getComputedStyle(node).color.match(/\d+/g).map(Number));
    assert(r>g&&r>b,'a failed generation or Chat reply should show a red X');
    await open();
  }
  await page.evaluate(()=>test.notify('chat'));
  assert.equal(await card.count(),0,'a visible browser tab needs no Chat alert');
  assert.deepEqual(await page.evaluate(()=>test.sounds),[1,1,1,1,2,2]);
  await page.evaluate(()=>{test.background=true;return test.notify('chat')});
  assert.equal(await page.locator('.readyCard.chat').count(),1);
  assert.equal(await mark.locator('img').count(),0);
  await open();
  assert.deepEqual(await page.evaluate(()=>test.sounds),[1,1,1,1,2,2,3]);
  await page.evaluate(()=>{test.muted=true;return test.notify('failed')});
  assert.equal(await page.locator('.readyCard.failed').count(),1);
  assert.equal(await page.evaluate(()=>test.sounds.length),7,'muting keeps visual notices');
  assert.deepEqual(await page.evaluate(()=>test.calls),[['image',true],['video',true],['queue'],['chat'],['chat']]);
}

async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--mute-audio']});
  try{
    const errors=[];
    const context=await browser.newContext({offline:true,serviceWorkers:'block',reducedMotion:'reduce'});
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin&&route.request().method()==='GET'){
        if(url.pathname==='/')return route.fulfill({body:html,contentType:'text/html'});
        if(/^\/[\w-]+\.(mjs|css)$/.test(url.pathname))return route.fulfill({
          path:path.join(web,url.pathname.slice(1)),contentType:url.pathname.endsWith('mjs')?'text/javascript':'text/css'});
        if(url.pathname.startsWith('/fonts/')||url.pathname==='/favicon.ico')return route.fulfill({status:204});
      }
      errors.push(url.href);return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));
    await desktop(page,'windows');
    await desktop(page,'webkit');
    await fallback(page);
    assert.deepEqual(errors,[]);
    console.log('Offline notifications passed. JPEG thumbnails, privacy, failures, Chat visibility, click targets and three distinct mocked sounds.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
