// Isolated companion UI test. No access to Studio, device storage or inference.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const dir=path.resolve(__dirname,'../local_generation_studio/web');

async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--disable-sync']});
  try{
    const context=await browser.newContext({offline:true,serviceWorkers:'block',hasTouch:true,isMobile:true,viewport:{width:320,height:700}});
    const unexpected=[],errors=[];
    await context.route('**/*',route=>{
      const {host,pathname}=new URL(route.request().url());
      if(host==='offline.invalid'){
        if(pathname==='/')return route.fulfill({contentType:'text/html',body:
          '<meta name=viewport content="width=device-width"><link rel=stylesheet href="/remote.css">'+
          '<body class="sr-mobile"><main class="sr-shell"><section data-page="chat"></section></main></body>'});
        if(pathname==='/phone-chat.mjs'||pathname==='/remote.css')return route.fulfill({
          path:path.join(dir,pathname),contentType:pathname.endsWith('mjs')?'text/javascript':'text/css'});
        if(pathname==='/favicon.ico')return route.abort();
      }
      unexpected.push(host+pathname);return route.abort();
    });
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.goto('https://offline.invalid/');
    await page.evaluate(async()=>{
      const {mountPhoneChat}=await import('/phone-chat.mjs');
      window.calls=[];window.uploads=[];window.privacy=true;
      let title='Desktop conversation',hidden=false,model='one',busy=false;
      const threads={existing:[{role:'assistant',text:'**Hello** <img src="https://outside.invalid">',files:['portrait.png'],jobIds:['j']}]};
      window.chat=mountPhoneChat(document.querySelector('section'),{
        async call(data){
          calls.push(data);
          let thread=data.thread;
          if(data.action==='send'){
            if(data.text==='Reject')throw Error('Test rejection');
            thread=thread||'new';
            threads[thread]??=[];
            threads[thread].push({role:'user',text:data.text});
            busy=true;
          }else if(data.action==='rename')title=data.title;
          else if(data.action==='model')model=data.model;
          else if(data.action==='hide'){thread='';hidden=true}
          else if(data.action==='state'&&busy){busy=false;threads[thread].push({role:'assistant',text:'Done!'})}
          return {thread,busy,threads:[...(!hidden?[{id:'existing',title}]:[]),...(threads.new?[{id:'new',title:'New'}]:[])],
            messages:[...(threads[thread]||[])],tags:thread?['@Image-1']:[],reservedTags:thread?['@Image-1','@Image-2']:[],
            model,modelName:model,models:[{id:'one',name:'One'},{id:'two',name:'Two'}],visual:true,audioModes:['off','levels']};
        },
        notify(value){window.notice=value},library(){window.opened=true},privacy:()=>window.privacy,
        async upload(file){uploads.push(file.name);return 'ref'+uploads.length}
      });
      await chat.refresh();
    });
    const field=k=>page.locator('[data-chat="'+k+'"]');
    const fit=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await fit();
    await field('prompt').fill('My unsent draft');
    await field('threads').selectOption('existing');
    await page.getByText('Hello',{exact:true}).waitFor();
    assert.equal(await page.locator('img').count(),0);
    await page.getByText('Open Library').click();
    assert.equal(await page.evaluate(()=>window.opened),true);
    await field('caption').click();
    await field('model').selectOption('two');
    await field('title').fill('Renamed');
    await field('rename').click();
    assert.equal(await field('threads').locator('option:checked').textContent(),'Renamed');
    await field('caption').click();
    await field('picker').setInputFiles(['image/png','video/mp4','audio/wav'].map(mimeType=>({
      name:'ref.'+mimeType.split('/')[1],mimeType,buffer:Buffer.from('offline')
    })));
    assert.equal(await field('files').locator('audio,img,video').count(),0);
    assert.equal(await field('files').locator('.sr-ref').count(),3);
    await fit();
    await field('prompt').fill('@');
    await field('suggestions').getByText('@Image-3',{exact:true}).click();
    assert.equal(await field('prompt').inputValue(),'@Image-3 ');
    await field('prompt').fill('Try @image_3 and @Video9.');
    assert.equal(await field('mentions').locator('.sr-chat-missing').count(),1);
    assert.equal(await field('mentions').locator('.sr-chat-tag').count(),1);
    await page.getByText('Show previews').click();
    assert.equal(await field('files').locator('audio,img,video').count(),3);
    await page.evaluate(()=>chat.cover());
    assert.equal(await field('files').locator('audio,img,video').count(),0);
    await page.evaluate(()=>chat.refresh());
    assert.deepEqual(await page.evaluate(()=>uploads),[]);
    await field('visual').check();
    await field('sound').selectOption('levels');
    await field('prompt').fill('Draft with @Image-3, @Video-1 and @Audio-1');
    await field('send').click();
    assert.deepEqual(await page.evaluate(()=>uploads),['ref.png','ref.mp4','ref.wav']);
    assert.deepEqual(await page.evaluate(()=>calls.find(c=>c.action==='send')),{
      action:'send',thread:'existing',text:'Draft with @Image-3, @Video-1 and @Audio-1',
      visual:true,sound:'levels',refs:['ref1','ref2','ref3']
    });
    await page.getByText('Done!',{exact:true}).waitFor();
    await field('new').click();
    assert.equal(await field('prompt').inputValue(),'My unsent draft');
    await field('prompt').fill('Reject');
    await field('send').click();
    assert.equal(await field('prompt').inputValue(),'Reject');
    await field('threads').selectOption('existing');
    await field('caption').click();await field('hide').click();
    assert.equal(await field('threads').locator('option[value=existing]').count(),0);
    await page.evaluate(()=>{window.privacy=false});
    await field('picker').setInputFiles({name:'ref.png',mimeType:'image/png',buffer:Buffer.from('offline')});
    assert.equal(await field('files').locator('img').count(),1);
    await page.evaluate(()=>chat.reset());
    assert.equal(await page.locator('img').count(),0);
    assert.equal(await field('prompt').inputValue(),'');
    assert.equal(await field('messages').textContent(),'');
    assert.deepEqual(errors,[]);
    assert.deepEqual(unexpected,[]);
    console.log('Phone Chat offline OK: threads, drafts, language model, history, privacy, uploads, tags, agent polling, Library, reset.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
