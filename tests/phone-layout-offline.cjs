// Exercise the actual served phone bundle with synthetic conversations. No live
// desktop, phone, media, servers, or model requests. Set STUDIO_QA_DIR for PNGs.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright-core');

const dir=path.resolve(__dirname,'../local_generation_studio');
const html=fs.readFileSync(path.join(dir,'remote.py'),'utf8').split('PAGE = """')[1].split('"""')[0];
const script=execFileSync(process.env.STUDIO_PYTHON||'python',['-B','-c',
  "import runpy,sys;sys.stdout.buffer.write(runpy.run_path('remote.py')['_mobile_script']())"],{cwd:dir});
const out=process.env.STUDIO_QA_DIR;
if(out)fs.mkdirSync(out,{recursive:true});
const sizes=[[390,740],[320,580],[640,340]];
const topics=['A midnight train to the coast','Fireflies above the orchard','Portrait in a rainstorm',
  'The lighthouse keeper','A map of winter constellations','Sea glass still life','The last ferry home',
  'After the eclipse','Wind in the bamboo grove','A candle in the observatory','The blue hour','A quiet harbor'];
const threads=topics.map((title,n)=>({title,id:'story-'+n}));
const turns=[
  ['Plan a short film about a midnight train crossing the coast.','Start on a dark platform. A gold line of windows slips past, then the camera follows the train along the cliffs.'],
  ['How do we introduce the traveler without dialogue?','Show a folded map and a train ticket in her hand. Let the passing lights reveal her face in the glass.'],
  ['Give me three colors for the stills.','**Palette**\n- Ink blue for the sea\n- Warm amber for the carriage\n- A thin band of silver at the horizon'],
  ['Draft the first image prompt.','A lone traveler on a coastal platform at midnight, amber station lamps reflected in the rain, a distant train just rounding the cliffs. Wide frame, fine film grain.'],
  ['What does she hear?','A soft rhythm of wheels, a short breath of steam, then the open sound of wind and water.'],
  ['Can we see the sea through the reflection?','Yes. Hold the camera close to the window. Her face fades into a stretch of moonlit water as the carriage lights dim.'],
  ['Describe the last shot in one sentence.','The train curves out of sight and leaves one bright ribbon of light along the dark shoreline.'],
  ['Make that a fifteen-second video prompt. Draft only.','**Final shot**\nA midnight train glides along a moonlit cliff. Follow the amber windows for ten seconds, then hold on the empty coastline as the last carriage disappears.']
];
const messages=turns.flatMap(([question,reply])=>[{role:'user',text:question},{role:'assistant',text:reply}]);
messages.at(-1).draft={kind:'video',model:'hyperflow',mode:'text',settings:{ratio:'16:9',seconds:15,flashSteps:6},
  prompt:turns.at(-1)[1].split('\n')[1]};
const model={id:'local',name:'Qwen 35B · Creative'};
const shot={id:'dawn',kind:'video',model:'hyperflow',mode:'omni',title:'Dawn',seconds:5,
  prompt:'',refs:0,split:[5],versions:[],parts:[],random:true};
const mock=({op,request})=>{
  if(op==='state')return {paired:true,name:'Test phone',workspace:true,jobs:[],
    models:[{kind:'image',id:'still',name:'Studio Image',modes:['text','edit'],sizes:[1024],editSizes:[1024],maxRefs:4},
      {kind:'video',id:'hyperflow',name:'Studio Video',modes:['text','omni','frames'],seconds:[5,15],maxRefs:8},
      {kind:'audio',id:'sound',name:'Local Audio',modes:['text'],seconds:[5,15]}]};
  if(op==='director'&&request.action==='state')return {project:'film',title:'Railway',ratio:'16:9',
    projects:[{id:'film',title:'Railway'}],shots:[shot],shot,plan:{remaining:0}};
  if(op==='chat'&&request.action==='state')return {threads,thread:request.thread||'',
    messages:request.thread?messages:[],model:model.id,modelName:model.name,models:[model],
    tags:[],reservedTags:[],visual:true,analyzeVisual:false,audioModes:['off','levels'],sound:'off',busy:false};
  throw Error('Unexpected action '+op+' '+request?.action);
};

async function run(browser,android){
  const platform=android?'android':'ios';
  // WebKit rejects navigation before route interception in offline mode.
  // Both engines fulfill or abort every request in the context handler below.
  const ctx=await browser.newContext({offline:browser.browserType()!==webkit,isMobile:true,hasTouch:true,viewport:{width:390,height:740},
    reducedMotion:'reduce',serviceWorkers:'block',userAgent:android?'Android':'GenerationStudioIOS'});
  const errors=[];
  const answer=body=>{
    try{return mock(body)}
    catch(error){errors.push(error.message);return {error:'Unexpected action'}}
  };
  await ctx.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin==='https://offline.invalid'){
      if(url.protocol==='blob:')return route.continue();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:android?
        html.replace('<head>','<head><script src="/android-bridge.js"></script>'):html});
      if(url.pathname==='/android-bridge.js'&&android)return route.fulfill({contentType:'text/javascript',
        path:path.resolve(__dirname,'../mobile/android/assets/bridge.js')});
      if(url.pathname==='/remote.mjs')return route.fulfill({contentType:'text/javascript',body:script});
      if(url.pathname==='/remote.css')return route.fulfill({contentType:'text/css',path:path.join(dir,'web/remote.css')});
      if(url.pathname==='/phone'&&!android)return route.fulfill({json:answer(req.postDataJSON())});
      if(['/favicon.ico','/manifest.webmanifest','/icon-192.png','/icon-512.png'].includes(url.pathname))return route.abort();
    }
    errors.push('Unexpected request '+url.href);return route.abort();
  });
  const page=await ctx.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror',error=>errors.push(error.message));
  if(android){
    await page.exposeFunction('mockDesktop',answer);
    await page.addInitScript(()=>{window.StudioAndroid={
      submit:(id,path,mime,body)=>window.mockDesktop(JSON.parse(body)).then(reply=>window.__studioReply(id,200,JSON.stringify(reply)))
    }});
  }
  const field=name=>page.locator('[data-chat="'+name+'"]');
  const tab=page.locator('[data-tab=chat]');
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  let label;
  const capture=async key=>{
    if(out)await page.screenshot({animations:'disabled',path:path.join(out,'phone-layout-'+label+'-'+key+'.png')});
  };
  // Unlike Playwright click(), hit testing doesn't scroll an obscured control into view.
  async function visible(node,name){
    const bounds=await node.evaluate(el=>{
      const {left,top,right,bottom,width,height}=el.getBoundingClientRect();
      const x=left+width/2;
      const hit=[.2,.5,.8].every(y=>el.contains(document.elementFromPoint(x,top+height*y)));
      return {left,top,right,bottom,width,height,hit,w:innerWidth,h:innerHeight};
    });
    const b=bounds;
    assert(b.width>0&&b.height>0&&b.left>=-1&&b.top>=-1&&b.right<=b.w+1&&b.bottom<=b.h+1&&b.hit,
      label+' · '+name+' is clipped or covered '+JSON.stringify(b));
    return b;
  }
  async function fit(stage){
    await settle();
    await capture(stage);
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    assert(overflow<=1,label+' · '+stage+' has '+overflow+' px horizontal overflow');
    assert.equal(await tab.getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('.sr-shell>header').isVisible(),false);
    await visible(page.locator('.sr-talk-head [data-sr=privacy]'),stage+' Privacy');
    await visible(field('draft'),stage+' Draft');
    const nav=await visible(tab,stage+' Chat tab');
    const prompt=await visible(field('prompt'),stage+' prompt');
    const send=await visible(field('send'),stage+' Send');
    assert(Math.max(prompt.bottom,send.bottom)<=nav.top+1,label+' · composer overlaps tabs');
    assert.deepEqual(errors,[]);
  }
  async function scrollLog(){
    const log=field('messages');
    const [height,total,overflow]=await log.evaluate(el=>[el.clientHeight,el.scrollHeight,getComputedStyle(el).overflowY]);
    assert(height>=32&&total>height,label+' · expected a scrollable conversation, got '+height+' of '+total+' px');
    assert.match(overflow,/^(auto|scroll|overlay)$/,label+' · message scrolling disabled');
    assert(await log.evaluate(el=>getComputedStyle(el).scrollbarWidth==='none'||
      getComputedStyle(el,'::-webkit-scrollbar').display==='none'),label+' · unexpected scroll indicator');
    for(const end of [false,true]){
      if(end)await field('latest').click();
      else await log.evaluate(el=>el.scrollTo({top:0,behavior:'instant'}));
      await settle();
      const [gap,hit]=await log.evaluate((el,end)=>{
        const b=el.getBoundingClientRect();
        const gap=end?el.scrollHeight-el.scrollTop-el.clientHeight:el.scrollTop;
        const hit=document.elementFromPoint(b.left+b.width/2,end?b.bottom-6:b.top+6);
        return [gap,el.contains(hit)];
      },end);
      assert(Math.abs(gap)<=1&&hit,label+' · unable to reach '+(end?'latest':'first')+' message');
      assert.equal(await field('latest').isVisible(),!end);
    }
  }
  async function keyboardDraft(count){
    const input=field('prompt');
    const text=['Opening shot', 'Use @Image-1 for the first frame of a train gliding through fog.',
      ...turns.map(([q])=>q),'Final frame'].join('\n');
    await page.setViewportSize({width:360,height:740});
    await input.fill(text);
    // Android resizes the WebView. On iOS the keyboard can leave the layout
    // viewport intact and reduce only the visible area above the keyboard.
    async function resize(height){
      label=platform+'-360x'+height+'-'+count+'files';
      if(android)await page.setViewportSize({width:360,height});
      else await page.evaluate(h=>{
        const view=window.visualViewport;
        if(h===innerHeight)delete view.height;
        else Object.defineProperty(view,'height',{value:h,configurable:true});
        view.dispatchEvent(new Event('resize'));
      },height);
      await settle();
    }
    async function check(height,end){
      await settle();
      const state=await input.evaluate((el,end)=>{
        const box=el.getBoundingClientRect(),css=getComputedStyle(el);
        const line=parseFloat(css.lineHeight);
        const top=box.top+el.clientTop+parseFloat(css.paddingTop);
        const bottom=box.top+el.clientTop+el.clientHeight-parseFloat(css.paddingBottom);
        const extras=document.querySelector('.sr-chat-extras').getBoundingClientRect();
        const exposed=[top+line/2,bottom-line/2].every(y=>[.08,.5,.92].every(x=>
          document.elementFromPoint(box.left+box.width*x,y)===el));
        return {lines:(bottom-top)/line,gap:top-extras.bottom,exposed,
          caret:el.selectionStart,overflow:css.overflowY,total:el.scrollHeight-el.clientHeight,
          remaining:end?el.scrollHeight-el.clientHeight-el.scrollTop:el.scrollTop,
          rightOverflow:el.scrollWidth-el.clientWidth};
      },end);
      const detail=label+' · '+(end?'last':'first')+' line '+JSON.stringify(state);
      await capture(end?'end':'start');
      assert(state.lines>=2.99,detail+' · fewer than three full lines available');
      assert(state.gap>=4&&state.exposed,detail+' · attachments or buttons crowd the text');
      assert(state.total>0&&Math.abs(state.remaining)<=1,detail+' · cannot reach the end of this scroll');
      assert.match(state.overflow,/^(auto|scroll|overlay)$/,detail);
      assert(state.rightOverflow<=1,detail+' · prompt spills horizontally');
      assert.equal(state.caret,end?text.length:0,detail+' · cursor moved');
      assert.equal(await input.inputValue(),text);
      assert.equal(await field('files').locator('.sr-ref').count(),count);
      for(const target of ['prompt','tags','send']){
        const b=await visible(field(target),target);
        assert(b.bottom<=height+1,detail+' · '+target+' falls behind the keyboard');
      }
    }
    await resize(346);
    for(const end of [false,true]){
      await input.evaluate((el,end)=>{
        const pos=end?el.value.length:0;
        el.setSelectionRange(pos,pos);
        el.scrollTop=end?el.scrollHeight:0;
      },end);
      await check(346,end);
    }
    await input.blur();
    await resize(740);
    await check(740,true);
    await input.focus();
    await resize(370);
    await check(370,true);
    await input.blur();
    await resize(740);
  }
  // Exercise the served Create and Director editors using files chosen on the
  // phone. No upload or generation request is accepted by the mock above.
  async function referencePrompts(){
    const sr=id=>page.locator('[data-sr="'+id+'"]');
    const privacy=sr('privacy'),tip=page.locator('.sr-tag-tip:visible');
    const png=name=>({name,mimeType:'image/png',buffer:Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
    const choose=async name=>{
      await page.locator('[data-choice=mode]').click();
      await page.locator('dialog.sr-sheet').getByRole('button',{name,exact:true}).click();
    };
    await page.setViewportSize({width:360,height:680});
    await page.locator('[data-tab=create]').click();
    for(const mode of ['edit','omni','frames','director']){
      label=platform+'-'+mode;
      const director=mode==='director',frames=mode==='frames',omni=mode==='omni'||director;
      if(director)await page.locator('[data-tab=director]').click();
      else{
        if(mode==='omni')await sr('kinds').getByRole('button',{name:'Video'}).click();
        await choose(({edit:'Edit image',omni:'Omni',frames:'Frames'})[mode]);
      }
      const editor=page.locator('.sr-dr-editor');
      const input=director?editor.locator('textarea'):sr('prompt');
      const picker=director?editor.locator('input[type=file]'):sr('files');
      const files=[png('platform.png')];
      if(frames)files.push(png('coast.png'));
      // Only the image is decoded in this test. Other names exercise per-type numbering.
      if(omni)files.push({name:'train.mp4',mimeType:'video/mp4',buffer:Buffer.from('fixture')},
        {name:'bell.wav',mimeType:'audio/wav',buffer:Buffer.from('fixture')});
      assert.equal(await privacy.getAttribute('aria-pressed'),'true');
      await picker.setInputFiles(files);
      const text='From @Image-1 '+(frames?'to @image_2':omni?'with @video1 @Audio-1':'at dusk')+'\nTry @Image-9 here.';
      await input.fill(text);
      const area=page.locator((director?'.sr-dr-editor':'[data-page=create]')+' .sr-write');
      const valid=area.locator('mark.sr-chat-tag'),missing=area.locator('mark.sr-chat-missing');
      await valid.first().waitFor();
      assert.equal(await valid.count(),files.length,label+' · attached references');
      assert.equal(await missing.count(),1,label+' · missing reference');
      assert.equal(await missing.textContent(),'@Image-9');
      const color=m=>m.evaluate(el=>getComputedStyle(el).color.match(/\d+/g).map(Number));
      const [r,g,b]=await color(valid.first()),[mr,mg,mb]=await color(missing);
      assert(g>Math.max(r,b)+30,label+' · resolved tags should be green');
      assert(mr>Math.max(mg,mb)+30,label+' · missing tags should be red');
      async function reveal(mark,name,hold,privateMode){
        await input.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
        await settle();
        const rect=await mark.boundingBox();
        const point={clientX:rect.x+6,clientY:rect.y+rect.height/2,bubbles:true,isPrimary:true,pointerType:'touch'};
        assert(await input.evaluate((el,p)=>document.elementFromPoint(p.clientX,p.clientY)===el,point),
          label+' · highlighted tag is outside the text input');
        // WebKit redelivers the last mouse position after a layout change.
        // Keep its real cursor over the tag while simulating touch separately.
        if(hold)await input.dispatchEvent('pointerdown',point);
        else await page.mouse.move(point.clientX,point.clientY);
        await tip.waitFor();
        if(hold)await input.dispatchEvent('pointerup',point);
        assert.equal(await tip.textContent(),name,label+' · wrong tag preview');
        if(privateMode)assert.equal(await tip.locator('img,video,audio').count(),0);
        else await page.waitForFunction(()=>[...document.querySelectorAll('.sr-tag-tip img')].some(img=>img.naturalWidth===1));
      }
      const close=async()=>{
        await input.dispatchEvent('keydown',{key:'Escape',bubbles:true});
        await tip.waitFor({state:'hidden'});
      };
      const caret=async pos=>input.evaluate((el,n)=>{
        el.setSelectionRange(n,n);
        el.dispatchEvent(new Event('select'));
      },pos);
      await input.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      await settle();
      await caret(text.indexOf('@Image-1')+2);
      await tip.waitFor();
      assert.equal(await tip.textContent(),'platform.png');
      assert.equal(await tip.locator('img,video,audio').count(),0);
      await caret(0);
      await tip.waitFor({state:'hidden'});
      await reveal(valid.first(),'platform.png',false,true);
      await close();
      await reveal(valid.last(),files.at(-1).name,true,true);
      await capture('private');
      await close();
      await reveal(missing,'Missing reference',false,true);
      await close();
      await privacy.click();
      assert.equal(await privacy.getAttribute('aria-pressed'),'false');
      await reveal(valid.first(),'platform.png',false,false);
      await close();
      await reveal(valid.first(),'platform.png',true,false);
      await capture('preview');
      await privacy.click();
      await tip.waitFor({state:'hidden'});
      assert.equal(await page.locator('.sr-tag-tip :is(img,video,audio)').count(),0);
      assert.equal(await input.inputValue(),text,label+' · inspecting a tag must preserve the prompt');
      if(frames){
        await sr('tags').getByRole('button',{name:'Remove platform.png'}).click();
        assert.equal(await missing.count(),2,'Removing the first frame must mark its old reference missing.');
        assert.equal(await valid.count(),1);
        await reveal(valid.first(),'coast.png',false,true);
        await close();
      }
      assert.deepEqual(errors,[]);
    }
  }
  try{
    await page.goto('https://offline.invalid/');
    await tab.waitFor();
    await tab.click();
    await field('history').waitFor();
    await page.locator('button[data-chat-starter]').first().waitFor();
    for(const [width,height] of sizes){
      label=platform+'-'+width+'x'+height;
      await page.setViewportSize({width,height});
      await fit('empty');
      await visible(field('history'),'History');
      await field('history').click();
      await field('search').waitFor();
      await settle();await capture('history');
      await visible(field('close-history'),'Close history');
      await field('close-history').click();
      await field('search').waitFor({state:'hidden'});
      await visible(field('caption'),'Settings');
      await field('caption').click();
      await field('model').waitFor();
      await settle();await capture('settings');
      await visible(field('close-settings'),'Close settings');
      await field('close-settings').click();
      await field('model').waitFor({state:'hidden'});
    }
    await field('history').click();
    await field('threads').getByRole('button',{name:topics[0],exact:true}).click();
    await field('search').waitFor({state:'hidden'});
    await field('messages').getByText(turns[0][0],{exact:true}).waitFor();
    for(const [width,height] of sizes){
      label=platform+'-'+width+'x'+height;
      await page.setViewportSize({width,height});
      await settle();
      await scrollLog();
      await fit('conversation');
      await field('draft').click();
      await field('review').waitFor();await settle();
      await visible(field('close-draft'),'Close draft');
      await visible(field('apply-draft'),'Open in Create');
      assert.equal(await field('draft-text').inputValue(),messages.at(-1).draft.prompt);
      assert.equal(await field('destination').inputValue(),'video:text');
      assert.equal(await field('draft-model').inputValue(),'hyperflow');
      await capture('draft');
      await field('close-draft').click();
    }
    await page.setViewportSize({width:360,height:740});
    await field('messages').getByRole('button',{name:'Draft',exact:true}).click();
    await field('draft-text').fill('Revised train scene');
    await field('apply-draft').click();
    const sr=k=>page.locator('[data-sr="'+k+'"]');
    await sr('prompt').waitFor();
    assert.equal(await sr('prompt').inputValue(),'Revised train scene');
    for(const [k,v] of Object.entries({models:'video:hyperflow',ratio:'16:9',steps:'6',seconds:'15'}))
      assert.equal(await sr(k).inputValue(),v);
    await tab.click();
    await field('draft').click();
    await page.locator('[data-choice=destination]').click();
    await page.locator('dialog.sr-sheet').getByRole('button',{name:'Audio · Text'}).click();
    assert.equal(await field('draft-model').inputValue(),'sound');
    await field('apply-draft').click();
    await page.locator('dialog.sr-sheet').getByRole('button',{name:'Cancel'}).click();
    assert.equal(await sr('prompt').inputValue(),'Revised train scene');
    assert.equal(await field('review').isVisible(),true);
    await field('close-draft').click();
    await page.locator('[data-tab=create]').click();
    await sr('kinds').getByRole('button',{name:'Image'}).click();
    await sr('prompt').fill('');
    await tab.click();
    assert.equal(await page.locator('[data-sr=privacy]').getAttribute('aria-pressed'),'true');
    const attach=names=>field('picker').setInputFiles(names.map(name=>({
      name:name+'.png',mimeType:'image/png',buffer:Buffer.from('private file placeholder')
    })));
    await attach(['coastal-railway-platform-at-midnight']);
    await keyboardDraft(1);
    await attach(['traveler','windows','moonlit-cliffs']);
    await keyboardDraft(4);
    await field('prompt').fill('Use @Image-1 for the opening shot and @Image-4 for the final frame.');
    for(const [width,height] of sizes){
      label=platform+'-'+width+'x'+height;
      await page.setViewportSize({width,height});
      await fit('attachments');
      assert.equal(await field('files').locator('.sr-ref').count(),4);
      assert.equal(await field('files').locator('img,audio,video').count(),0);
      assert.equal(await field('mentions').locator('.sr-chat-missing').count(),0);
    }
    await referencePrompts();
    assert.deepEqual(errors,[]);
  }finally{await ctx.close()}
}
(async()=>{
  const safari=process.env.STUDIO_WEBKIT==='1';
  const browser=safari?await webkit.launch({headless:true}):await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--disable-sync']});
  try{for(const android of (safari?[false]:[true,false]))await run(browser,android)}
  finally{await browser.close()}
  console.log((safari?'WebKit':'Offline Android and iOS')+' Chat keyboard and reference prompts passed, including Edit image, Omni, Frames and Director, pointer hover, touch hold and privacy.');
})().catch(error=>{console.error(error);process.exitCode=1});
