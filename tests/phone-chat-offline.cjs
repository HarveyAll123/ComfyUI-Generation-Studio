// Isolated companion UI test. No access to Studio, device storage or inference.
const {chromium,webkit}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const dir=path.resolve(__dirname,'../local_generation_studio/web');

async function main(){
  const safari=process.env.STUDIO_WEBKIT==='1';
  const browser=safari?await webkit.launch({headless:true}):
    await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--disable-sync']});
  try{
    const context=await browser.newContext({offline:!safari,serviceWorkers:'block',hasTouch:true,isMobile:true,viewport:{width:320,height:700}});
    const unexpected=[],errors=[];
    await context.route('**/*',route=>{
      const {host,pathname,protocol,origin}=new URL(route.request().url());
      // WebKit also intercepts object URLs created by the offline fixture.
      if(protocol==='blob:'&&origin==='https://offline.invalid')return route.continue();
      if(host==='offline.invalid'){
        if(pathname==='/')return route.fulfill({contentType:'text/html',body:
          '<meta name=viewport content="width=device-width"><link rel=stylesheet href="/remote.css">'+
          '<body class="sr-mobile"><main class="sr-shell"><section data-page="chat"></section></main></body>'});
        if(pathname==='/phone-controls.mjs'||pathname==='/phone-chat.mjs'||pathname==='/chat-markdown.mjs'||pathname==='/remote.css')return route.fulfill({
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
      const chats=[{id:'other',title:'Sound sketch'},{id:'existing',title:'Desktop conversation'}];
      window.desktopReply=()=>chats.reverse();
      let model='one',busy=false;
      const threads={existing:[{role:'assistant',text:'**Hello** <img src="https://outside.invalid">',files:['portrait.png'],jobIds:['j']}]};
      window.unrelatedReply=()=>threads.existing.push({role:'assistant',text:'A separate topic.'});
      const {mountPhoneControls}=await import('/phone-controls.mjs');
      window.chat=mountPhoneChat(document.querySelector('section'),{
        mentions:mountPhoneControls(document.body,{}).mentions,
        attach(picker,add,remaining,context,covered){
          window.pickHidden=()=>{
            picker.pendingSelection=document.createElement('input');
            document.body.append(picker.pendingSelection);
            const target=context();
            return ()=>{
              picker.pendingSelection.remove();delete picker.pendingSelection;
              return covered(target,[new File(['offline'],'covered.png',{type:'image/png'})]);
            };
          };
        },
        async call(data){
          calls.push(data);
          let thread=data.thread;
          const hidden=data.hidden===true;
          if(window.video){
            if(['send','edit'].includes(data.action)){
              if(!data.model&&!data.text.includes(' using ')){
                return {videoChoice:{seconds:15,mode:'omni',token:'choice-one',options:[
                  {id:'hyperflow',name:'HyperFlow H3 Flash',description:'Fast with high detail.'},
                  {id:'pika',name:'Pika H3 Flex',description:'More control over motion.'}
                ]}};
              }
              video.jobs.push(data);
              video.messages=[{role:'user',text:data.text,turn:'video-one'},{role:'assistant',text:'Queued',turn:'video-one'}];
            }
            return {thread:video.messages.length?'clip':'',threads:[{id:'clip',title:'Sunlight'}],busy:false,
              messages:video.messages,hidden:false,tags:[],model:'one',models:[]};
          }
          const target=chats.find(t=>t.id===thread&&!!t.hidden===hidden);
          if(thread&&!target)throw Error('Chat unavailable');
          if(window.delayFolder&&data.action==='state'&&hidden&&!thread)
            await new Promise(resolve=>{window.releaseFolder=resolve});
          if(window.holdPoll&&data.action==='state'&&thread==='existing'){
            window.holdPoll=false;
            await new Promise(resolve=>{window.resumePoll=resolve});
          }
          if(data.action==='send'){
            if(data.text==='Reject')throw Error('Test rejection');
            if(!thread)chats.push({id:'new',title:'New'});
            thread=thread||'new';
            threads[thread]??=[];
            threads[thread].push({role:'user',text:data.text});
            busy=true;
          }else if(data.action==='rename'){target.title=data.title;target.custom=true}
          else if(data.action==='autoTitle'){target.title='Desktop conversation';target.custom=false}
          else if(data.action==='model')model=data.model;
          else if(data.action==='hide'||data.action==='restore'){thread='';target.hidden=data.action==='hide'}
          else if(data.action==='delete'){
            if(data.confirmDelete!==true)throw Error('Confirm the deletion');
            chats.splice(chats.indexOf(target),1);thread='';
          }
          else if(data.action==='state'&&busy){
            busy=false;
            Object.assign(threads[thread].at(-1),{turn:'turn-one',files:['@Image-3 · ref.png','@Video-1 · ref.mp4','@Audio-1 · ref.wav']});
            threads[thread].push({role:'assistant',text:'Done!',turn:'turn-one',
              draft:{kind:'video',mode:'omni',model:'pika',prompt:'Pan from @Image-3 toward @Video-1'}});
          }
          const result={thread,busy,stage:'Writing the video prompt…',hidden,threads:chats.filter(c=>!!c.hidden===hidden).map(c=>({...c})),
            messages:[...(threads[thread]||[])],tags:thread?['@Image-1']:[],reservedTags:thread?['@Image-1','@Image-2']:[],
            model,modelName:model,models:[{id:'one',name:'One',size:3221225472},{id:'two',name:'Two',vision:true,audio:true}],visual:true,audioModes:['off','levels']};
          if(window.pollJob&&thread==='existing'){
            result.messages.push({role:'assistant',text:'In queue',outputs:[{status:'queued'}]});
            window.pollJob=false;window.holdPoll=true;
          }
          return result;
        },
        notify(value){window.notice=value},library(){window.opened=true},privacy:()=>window.privacy,
        videoDescription:(id,mode)=>id==='pika'&&mode==='omni'?'Good for varied camera motion.':'',
        models:()=>[{kind:'video',id:'pika',name:'Pika H3 Flex',modes:['omni','text']}],
        currentDraft:()=>({kind:'image',prompt:'Unrelated Create draft'}),
        draftPlan:(text,refs)=>{window.planned={text,count:refs.length};return {kind:'video',mode:'text',model:'pika'}},
        openDraft(recipe){window.applied={prompt:recipe.prompt,files:recipe.files.map(f=>f.name)}},
        async upload(file){uploads.push(file.name);return 'ref'+uploads.length}
      });
      await chat.refresh();
    });
    const field=k=>page.locator('[data-chat="'+k+'"]');
    const fit=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const titleButton=title=>field('threads').getByRole('button',{name:title,exact:true});
    const more=async title=>{
      await field('threads').getByRole('button',{name:'Options for '+title,exact:true}).click();
      await field('actions').waitFor();
      assert.equal(await field('subject').textContent(),title);
      await fit();
    };
    const preview=async label=>{
      if(process.env.STUDIO_QA_DIR)await page.screenshot({path:path.join(process.env.STUDIO_QA_DIR,'phone-'+label+'.png'),animations:'disabled'});
    };
    const history=async()=>{
      await field('history').click();
      await field('search').waitFor();
      await field('search').fill('');
    };
    const closeHistory=async()=>{
      await field('close-history').click();
      await field('search').waitFor({state:'hidden'});
    };
    const selectChat=async title=>{
      await titleButton(title).click();
      await field('search').waitFor({state:'hidden'});
    };
    const closeSettings=async()=>{
      if(await field('close-settings').isVisible())await field('close-settings').click();
      await field('model').waitFor({state:'hidden'});
    };
    const starter=page.locator('button[data-chat-starter]').first();
    await starter.waitFor();
    assert.equal(await field('prompt').inputValue(),'');
    assert.equal(await field('search').isVisible(),false);
    assert.equal(await field('model').isVisible(),false);
    await field('draft').click();
    assert.equal(await field('draft-text').inputValue(),'');
    assert.equal(await field('apply-draft').isDisabled(),true);
    await field('close-draft').click();
    await fit();
    await starter.click();
    assert.ok((await field('prompt').inputValue()).trim().length>0);
    assert.equal(await page.evaluate(()=>calls.some(c=>c.action==='send')),false);
    await field('prompt').fill('My unsent draft');
    await page.evaluate(()=>window.desktopReply());
    await history();
    await page.waitForFunction(()=>document.querySelector('.sr-chat-row button span')?.textContent==='Desktop conversation');
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{action:'state',thread:'',hidden:false});
    await fit();
    await titleButton('Sound sketch').waitFor();
    await field('search').fill('CONVER');
    await titleButton('Desktop conversation').waitFor();
    await titleButton('Sound sketch').waitFor({state:'hidden'});
    await field('search').fill('no such title');
    await titleButton('Desktop conversation').waitFor({state:'hidden'});
    await closeHistory();
    assert.equal(await field('prompt').inputValue(),'My unsent draft');
    await history();
    await selectChat('Desktop conversation');
    assert.equal(await field('prompt').inputValue(),'');
    await page.getByText('Hello',{exact:true}).waitFor();
    assert.equal(await page.locator('img').count(),0);
    await page.getByRole('button',{name:'Open Library'}).click();
    assert.equal(await page.evaluate(()=>window.opened),true);
    await field('caption').click();
    await field('model').waitFor();
    await fit();
    const two=field('model').locator('button[data-id="two"]');
    await preview('models');
    await two.click();
    await closeSettings();
    await field('caption').click();
    assert.equal(await two.getAttribute('aria-pressed'),'true');
    await closeSettings();
    await history();
    await more('Desktop conversation');
    assert.equal(await field('autoTitle').isVisible(),false);
    await field('edit-title').click();
    await field('title').fill('Renamed');
    await field('rename').click();
    await titleButton('Renamed').waitFor();
    assert.equal(await titleButton('Desktop conversation').count(),0);
    await closeHistory();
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
    for(const key of ['analysis','visual','sound'])assert.equal(await field(key).count(),0);
    await field('prompt').fill('Draft with @Image-3, @Video-1 and @Audio-1');
    await field('send').click();
    assert.deepEqual(await page.evaluate(()=>uploads),['ref.png','ref.mp4','ref.wav']);
    assert.deepEqual(await page.evaluate(()=>calls.find(c=>c.action==='send')),{
      action:'send',thread:'existing',text:'Draft with @Image-3, @Video-1 and @Audio-1',
      refs:['ref1','ref2','ref3']
    });
    assert.equal(await field('status').textContent(),'Writing the video prompt…');
    await page.getByText('Done!',{exact:true}).waitFor();
    await field('draft').click();
    assert.equal(await field('draft-text').inputValue(),'Pan from @Image-3 toward @Video-1');
    assert.equal(await field('video-advice').innerText(),'Good for varied camera motion.');
    assert.equal(await field('draft-ink').locator('.sr-chat-tag').count(),2);
    assert.equal(await field('review').locator('img,video,audio').count(),0);
    await field('apply-draft').click();
    assert.deepEqual(await page.evaluate(()=>window.applied),{
      prompt:'Pan from @Image-1 toward @Video-1',files:['ref.png','ref.mp4','ref.wav']
    });
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='send').length),1);
    await field('close-draft').click();
    await page.evaluate(()=>{window.unrelatedReply();return chat.refresh()});
    await field('draft').click();
    assert.equal(await field('draft-text').inputValue(),'');
    await field('close-draft').click();
    await field('prompt').fill('My current video using Pika');
    await field('draft').click();
    assert.equal(await field('draft-text').inputValue(),'My current video using Pika');
    assert.equal(await field('video-advice').isVisible(),false);
    assert.equal(await field('draft-model').inputValue(),'pika');
    assert.deepEqual(await page.evaluate(()=>window.planned),{text:'My current video using Pika',count:0});
    await field('close-draft').click();
    await field('prompt').fill('');
    await page.evaluate(()=>{window.pollJob=true;return chat.refresh()});
    await page.waitForFunction(()=>!!window.resumePoll,null,{timeout:8000});
    assert.equal(await field('new').isEnabled(),true);
    await field('new').click();
    await page.evaluate(()=>window.resumePoll());
    assert.equal(await field('prompt').inputValue(),'My unsent draft');
    await field('prompt').fill('Reject');
    await field('send').click();
    assert.equal(await field('prompt').inputValue(),'Reject');
    await history();
    await selectChat('Renamed');
    await history();
    await more('Renamed');
    await preview('actions');
    await field('hide').click();
    assert.equal(await titleButton('Renamed').count(),0);
    await titleButton('Sound sketch').waitFor();
    await page.evaluate(()=>{window.delayFolder=true});
    const openHidden=async()=>{
      assert.equal(await field('hidden').isVisible(),false);
      assert.equal(await field('main').isVisible(),false);
      await field('options').click();
      await field('hidden').waitFor();
      await preview('folder-options');
      await field('hidden').click();
    };
    await openHidden();
    await closeHistory();
    await history();
    await page.evaluate(()=>{window.delayFolder=false;window.releaseFolder()});
    await page.waitForFunction(()=>!document.querySelector('[data-chat=hidden]').disabled);
    assert.equal(await titleButton('Renamed').count(),0);
    assert.equal(await field('folder-title').textContent(),'Chats');
    await openHidden();
    await titleButton('Renamed').waitFor();
    assert.equal(await titleButton('Sound sketch').count(),0);
    await preview('hidden');
    await selectChat('Renamed');
    assert.equal(await field('name').textContent(),'Hidden · Renamed');
    await field('prompt').fill('Another hidden message');
    await field('send').click();
    await page.waitForFunction(()=>calls.at(-1).action==='state'&&calls.at(-1).hidden===true&&calls.at(-1).thread==='existing');
    assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='send').at(-1).hidden),true);
    await field('prompt').fill('Draft in hidden conversation');
    await page.evaluate(()=>{window.deliverHidden=pickHidden()});
    await history();
    await more('Renamed');
    await page.evaluate(()=>chat.cover());
    assert.equal(await page.evaluate(()=>deliverHidden()),true);
    assert.equal(await field('files').getByText('covered.png').count(),0);
    assert.doesNotMatch(await page.locator('section').textContent(),/Renamed|Another hidden message/);
    assert.equal(await field('prompt').inputValue(),'Reject');
    await page.evaluate(()=>chat.refresh());
    await history();
    assert.equal(await field('folder-title').textContent(),'Chats');
    await openHidden();
    await more('Renamed');
    await field('autoTitle').click();
    await more('Desktop conversation');
    await field('restore').click();
    await closeHistory();
    await history();
    await titleButton('Desktop conversation').waitFor();
    assert.equal(await field('prompt').inputValue(),'Reject');
    await selectChat('Desktop conversation');
    assert.equal(await field('prompt').inputValue(),'Draft in hidden conversation');
    assert.equal(await field('files').getByText('covered.png').count(),1);
    await field('files').getByRole('button',{name:'Remove covered.png'}).click();
    await history();
    for(const [width,height] of [[640,340],[320,580]]){
      await page.setViewportSize({width,height});
      await more('Sound sketch');
      await preview('actions-'+width);
      await field('delete').click();
      await preview('confirm-'+width);
      await field('cancel-delete').click();
      await field('close-actions').click();
      await titleButton('Sound sketch').waitFor();
    }
    assert.equal(await page.evaluate(()=>calls.some(c=>c.action==='delete')),false);
    await more('Sound sketch');
    await field('delete').click();
    await field('confirm-delete').click();
    assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{action:'delete',thread:'other',hidden:false,confirmDelete:true});
    assert.equal(await titleButton('Sound sketch').count(),0);
    assert.equal(await field('prompt').inputValue(),'Draft in hidden conversation');
    await more('Desktop conversation');
    await field('delete').click();
    await field('confirm-delete').click();
    await closeHistory();
    assert.equal(await field('prompt').inputValue(),'Reject');
    await page.evaluate(()=>{window.privacy=false});
    await field('picker').setInputFiles({name:'ref.png',mimeType:'image/png',buffer:Buffer.from('offline')});
    assert.equal(await field('files').locator('img').count(),1);
    await page.evaluate(()=>chat.cover());
    assert.equal(await field('files').locator('img').count(),0);
    await page.evaluate(()=>chat.refresh());
    assert.equal(await field('files').locator('img').count(),1);
    const choice=field('video-choice'),cancelChoice=choice.locator('[data-video-cancel]');
    const jobs=()=>page.evaluate(()=>video.jobs);
    const command='Generate a 15s video';
    const uploadsBefore=await page.evaluate(()=>uploads.length);
    await page.evaluate(()=>{window.video={jobs:[],messages:[]}});
    await field('prompt').fill(command);
    await field('send').click();
    await choice.waitFor();
    assert.equal(await choice.getByRole('heading').textContent(),'Choose a video model');
    assert.match(await choice.innerText(),/15s/);
    const first=choice.locator('[data-video-model=hyperflow]');
    assert.match(await first.innerText(),/Recommended/i);
    assert.match(await first.innerText(),/Fast with high detail/);
    assert.match(await first.innerText(),/Generate/);
    assert.equal(await field('send').isEnabled(),false);
    await fit();await preview('video-choice');
    await cancelChoice.click();
    await choice.waitFor({state:'hidden'});
    assert.equal(await field('prompt').inputValue(),command);
    assert.equal(await field('files').locator('.sr-ref').count(),1);
    assert.deepEqual(await jobs(),[]);
    await field('send').click();
    await choice.waitFor();
    await page.evaluate(()=>chat.cover());
    await choice.waitFor({state:'hidden'});
    await page.evaluate(()=>chat.refresh());
    assert.deepEqual(await jobs(),[]);
    assert.equal(await field('prompt').inputValue(),command);
    await field('send').click();
    await choice.waitFor();
    await choice.locator('[data-video-model=pika]').evaluate(b=>{b.click();b.click()});
    await field('messages').getByText('Queued').waitFor();
    assert.equal(await page.evaluate(()=>uploads.length),uploadsBefore+1);
    assert.deepEqual(await jobs(),[{action:'send',text:command,thread:'',refs:['ref'+(uploadsBefore+1)],model:'video:choice-one:pika'}]);
    const edited='Make a 15s video of afternoon sunlight';
    await field('prompt').fill('Unrelated unsent draft');
    await field('messages').locator('[data-revise=edit]').click();
    await field('revision-text').fill(edited);
    await field('confirm-revision').click();
    await choice.waitFor();
    assert.match(await field('messages').textContent(),/Queued/);
    await page.keyboard.press('Escape');
    await field('revise').waitFor();
    assert.equal(await field('revision-text').inputValue(),edited);
    assert.equal((await jobs()).length,1);
    await field('confirm-revision').click();
    await first.click();
    await field('messages').getByText(edited+' using HyperFlow H3 Flash').waitFor();
    assert.equal(await field('prompt').inputValue(),'Unrelated unsent draft');
    assert.deepEqual((await jobs())[1],{action:'edit',text:edited+' using HyperFlow H3 Flash',turn:'video-one',thread:'clip',hidden:false});
    await field('prompt').fill(command);
    await field('send').click();
    await choice.waitFor();
    await page.evaluate(()=>chat.reset());
    await choice.waitFor({state:'hidden'});
    assert.equal((await jobs()).length,2);
    assert.equal(await page.locator('img').count(),0);
    assert.equal(await field('prompt').inputValue(),'');
    assert.equal(await field('messages').textContent(),'');
    assert.deepEqual(errors,[]);
    assert.deepEqual(unexpected,[]);
    console.log(browser.browserType().name()+' Phone Chat offline OK: history, model picker, rename, automatic title, hide, hidden polling, restore, confirmed deletion, drafts, privacy, uploads, tags, Library, video choice, reset.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
