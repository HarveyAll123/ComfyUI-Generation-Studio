// Run with STUDIO_WEBKIT=1 to exercise the WebKit text, touch and viewport paths.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium,webkit}=require('playwright-core');
const web=path.resolve(__dirname,'../local_generation_studio/web');
const safari=process.env.STUDIO_WEBKIT==='1';
async function test(){
  const browser=await (safari?webkit.launch():chromium.launch({args:['--disable-gpu','--disable-background-networking']}));
  try{
    const ctx=await browser.newContext({offline:!safari,hasTouch:true,isMobile:true,serviceWorkers:'block',viewport:{width:360,height:370}});
    const errors=[];
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin==='https://offline.invalid'){
        if(url.protocol==='blob:')return route.continue();
        if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:
          '<meta name="viewport" content="width=device-width,initial-scale=1"><link rel=stylesheet href="/remote.css">'+
          '<body class="sr-mobile"><main class="sr-shell sr-chat-mode sr-short"><section data-page="chat"></section></main></body>'});
        if(['/phone-chat.mjs','/chat-markdown.mjs','/phone-controls.mjs','/remote.css'].includes(url.pathname))return route.fulfill({
          path:path.join(web,url.pathname),contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript'});
        if(url.pathname==='/favicon.ico')return route.abort();
      }
      errors.push(url.protocol);return route.abort();
    });
    const page=await ctx.newPage();
    page.setDefaultTimeout(4100);page.on('pageerror',err=>errors.push(err.message));
    await page.goto('https://offline.invalid/');
    await page.evaluate(async()=>{
      const {mountPhoneChat}=await import('/phone-chat.mjs');
      const canvas=document.createElement('canvas');
      canvas.width=120;canvas.height=100;
      const pen=canvas.getContext('2d');
      pen.fillStyle='#26585e';pen.fillRect(0,0,120,100);
      pen.fillStyle='#f4c064';pen.beginPath();pen.arc(60,50,31,0,Math.PI*2);pen.fill();
      const poster=canvas.toDataURL('image/jpeg').split(',')[1];
      const blob=await new Promise(resolve=>canvas.toBlob(resolve));
      window.calls=[];window.privacy=true;
      let sent=false;
      const {mountPhoneControls}=await import('/phone-controls.mjs');
      window.chat=mountPhoneChat(document.querySelector('section'),{
        mentions:mountPhoneControls(document.body,{}).mentions,
        privacy:()=>window.privacy,attach(picker,add){window.attach=()=>add([new File([blob],'sunrise.png',{type:'image/png'})])},
        notify:msg=>window.notice=msg,upload:async()=>'upload-1',
        async call(req){
          calls.push(req);
          if(window.branch&&req.action==='preview'&&req.turn==='turn-one')return {tag:req.tag,poster};
          if(window.branch){
            const next=window.branch;
            if(req.action==='edit'||req.action==='regenerate'){
              // Hold the first response for a simulated slow mobile network.
              await new Promise(resolve=>{window.releaseRevision=resolve});
              if(next.fail)throw Error('The conversation changed.');
              window.beforeRevision=structuredClone(next);
              const index=next.messages.findIndex(m=>m.role==='user'&&m.turn===req.turn);
              next.messages.splice(index+1);
              if(req.action==='edit')next.messages[index].text=req.text;
              next.messages[index].revisionKind=req.action;
              Object.assign(next,{busy:true,revising:true,stage:'Generating reply…',error:''});
            }
            return structuredClone(next);
          }
          if(req.action==='preview'){
            if(window.delay)await new Promise(resolve=>{window.release=resolve});
            return {tag:req.tag,poster};
          }
          if(req.action==='send')sent=true;
          const busy=req.action==='send';
          const messages=[{role:'user',text:'Use @Image-1 and @Video-2.'}];
          if(sent){
            messages.push({role:'user',text:'Plot a shot'});
            if(!busy)messages.push({role:'assistant',text:'Start of reply\n'+'Another line here.\n'.repeat(730)+'End of reply.'});
          }
          return {thread:'t',threads:[{id:'t',title:'Morning'}],busy,acceptsLabels:true,messages,
            tags:['@Image-1'],references:[{tag:'@Image-1',name:'dawn.jpg'}],reservedTags:['@Image-1']};
        }
      });
      await chat.refresh();window.attach();
    });
    const input=page.locator('[data-chat=prompt]'),tip=page.getByRole('tooltip');
    const marks=page.locator('[data-chat=ink] mark');
    const at=async n=>{await input.focus();await input.evaluate((el,p)=>{el.setSelectionRange(p,p);el.dispatchEvent(new Event('select'))},n)};
    const capture=async name=>{if(process.env.STUDIO_QA_DIR)await page.screenshot({animations:'disabled',path:path.join(process.env.STUDIO_QA_DIR,'tag-'+name+'.png')})};
    const source='Use @iMaGe_2 with @Video-3 and @image1.';
    await input.fill(source);
    assert.equal(await marks.count(),3);
    assert.equal(await input.inputValue(),source);
    assert.equal(await input.getAttribute('aria-invalid'),'true');
    assert.deepEqual(await marks.evaluateAll(ms=>ms.map(m=>getComputedStyle(m).color)),['rgb(124, 233, 168)','rgb(255, 147, 140)','rgb(124, 233, 168)']);
    assert.equal(await page.locator('.sr-turn mark.sr-chat-missing').count(),1);
    await at(7);await tip.waitFor();assert.equal(await tip.textContent(),'sunrise.png');
    assert.equal(await tip.locator('img,video,audio').count(),0);
    await capture('private');
    await at(source.indexOf('@image1')+2);
    await tip.getByText('dawn.jpg').waitFor();
    assert.equal(await page.evaluate(()=>calls.some(x=>x.action==='preview')),false);
    await at(source.indexOf('Video')+1);
    await tip.getByText('Missing reference').waitFor();
    await page.locator('[data-chat=send]').click();
    assert.match(await page.evaluate(()=>window.notice),/missing/);
    await page.evaluate(async()=>{chat.cover();window.privacy=false;await chat.refresh()});
    await at(7);
    await page.waitForFunction(()=>document.querySelector('[role=tooltip] img')?.naturalWidth===120);
    await capture('visible');
    await at(1);await tip.waitFor({state:'hidden'});
    const tag=page.locator('[data-chat=files] button[data-tag]').first();
    const down=async(locator,bounds)=>locator.dispatchEvent('pointerdown',{pointerType:'touch',isPrimary:true,clientX:bounds.x+5,clientY:bounds.y+7,bubbles:true});
    const up=async locator=>locator.dispatchEvent('pointerup',{pointerType:'touch',isPrimary:true,bubbles:true});
    await down(tag,await tag.boundingBox());await tip.locator('img').waitFor();
    await up(tag);await tag.evaluate(el=>el.click());assert.equal(await input.inputValue(),source);
    await input.dispatchEvent('keydown',{key:'Escape',bubbles:true});await tip.waitFor({state:'hidden'});
    await down(input,await marks.first().boundingBox());await tip.locator('img').waitFor();await up(input);
    await input.fill('a\nb\nc\nd\ne\n@Image-2 here');
    await input.evaluate(el=>el.scrollTop=el.scrollHeight);
    await page.waitForFunction(()=>{const t=document.querySelector('textarea'),ink=t.previousElementSibling;
      return t.scrollTop>0&&Math.abs(t.scrollTop-ink.scrollTop)<=1});
    const rect=await marks.first().boundingBox();
    const area=await input.boundingBox();
    assert(rect.y>=area.y-1&&rect.y+rect.height<=area.y+area.height+1);
    await input.dispatchEvent('pointermove',{pointerType:'mouse',bubbles:true,clientX:rect.x+6,clientY:rect.y+8});
    await tip.locator('img').waitFor();
    await input.fill('Try @Image-1 here');
    await at(7);await page.waitForFunction(()=>document.querySelector('[role=tooltip] img')?.naturalWidth===120);
    assert.equal(await tip.textContent(),'dawn.jpg');
    await at(0);await tip.waitFor({state:'hidden'});
    await page.evaluate(()=>window.delay=true);await at(7);await page.waitForFunction(()=>!!window.release);
    await page.evaluate(()=>{window.privacy=true;chat.cover();window.release()});
    await tip.waitFor({state:'hidden'});
    await page.evaluate(()=>chat.refresh());
    assert.equal(await page.locator('[role=tooltip] img').count(),0);
    await input.fill('Plot a shot');await page.locator('[data-chat=send]').click();
    await page.waitForFunction(()=>window.calls.some(x=>x.action==='send'));
    assert.deepEqual(await page.evaluate(()=>calls.find(x=>x.action==='send').labels),['sunrise.png']);
    await page.evaluate(()=>chat.refresh());
    const reply=page.locator('.sr-reply .sr-chat-body');
    await reply.waitFor();
    assert((await reply.textContent()).endsWith('End of reply.'));
    const log=page.locator('[data-chat=messages]');
    const start=(await reply.boundingBox()).y-(await log.boundingBox()).y;
    assert(start>=-1&&start<44,'First paragraph should stay in view, offset '+start);
    await page.locator('[data-chat=latest]').click();
    assert(await log.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<2));
    // Revision state is separate from the unsent draft. The file now stored for
    // Image-1 is deliberately different from the one sent with the old message.
    await page.setViewportSize({width:360,height:680});
    await page.evaluate(async()=>{
      window.branch={thread:'t',threads:[{id:'t',title:'Dawn'}],busy:false,
        tags:['@Image-1'],reservedTags:['@Image-1'],references:[{tag:'@Image-1',name:'new.jpg'}],
        messages:[{role:'user',text:'Keep this earlier message.'},
          {role:'user',turn:'turn-one',text:'Describe @Image-1',files:['@Image-1 · dawn.jpg']},
          {role:'assistant',turn:'turn-one',text:'A station at dawn.'},
          {role:'user',text:'Later message without an editable turn'}]};
      window.calls=[];window.privacy=false;await chat.refresh();window.attach();
    });
    const draft='Keep this unsent @Image-2';
    await input.fill(draft);
    const dialog=page.locator('dialog[data-chat=revise]');
    const edit=log.getByRole('button',{name:'Edit',exact:true});
    const regenerate=log.getByRole('button',{name:'Regenerate reply',exact:true});
    const sendEdit=dialog.getByRole('button',{name:'Send edit'});
    const change=dialog.getByRole('textbox'),skip=dialog.getByRole('checkbox');
    const cancel=dialog.getByRole('button',{name:'Cancel'});
    const calls=()=>page.evaluate(()=>window.calls.filter(x=>!['state','preview'].includes(x.action)));
    const intact=async()=>{
      assert.equal(await input.inputValue(),draft);
      assert.equal(await page.locator('[data-chat=files] .sr-ref').count(),1);
      assert.match(await page.locator('[data-chat=files]').textContent(),/sunrise.png/);
    };
    assert.equal(await edit.count(),1);
    await edit.click();
    assert.equal(await change.inputValue(),'Describe @Image-1');
    assert.match(await dialog.textContent(),/dawn.jpg/);
    assert.doesNotMatch(await dialog.textContent(),/new.jpg/);
    assert.match(await dialog.textContent(),/later messages will disappear/);
    assert.match(await dialog.textContent(),/If it fails, they’ll return/);
    assert.match(await dialog.textContent(),/Don’t show again/);
    const hint=dialog.locator('[data-chat=revision-hint]');
    assert.match(await hint.innerText(),/reuse the original attachments.*can queue a job/);
    assert.doesNotMatch(await dialog.innerText(),/No media will be generated/);
    assert.equal(await dialog.locator('mark.sr-chat-tag').count(),1);
    await capture('edit');
    await change.evaluate(el=>{el.setSelectionRange(11,11);el.dispatchEvent(new Event('select'))});
    await dialog.locator('[role=tooltip] img').waitFor();
    assert.equal(await dialog.locator('[role=tooltip]').textContent(),'dawn.jpg');
    assert.equal(await page.evaluate(()=>window.calls.findLast(c=>c.action==='preview').turn),'turn-one');
    await change.fill('Do not send');await skip.check();await cancel.click();
    assert.deepEqual(await calls(),[]);await intact();
    await regenerate.click();await dialog.waitFor();
    assert.equal(await skip.isChecked(),false);
    assert.equal(await change.isVisible(),false);
    assert.match(await hint.innerText(),/rewrite the reply.*No media will be generated/);
    assert(await dialog.getByRole('button',{name:'Regenerate',exact:true}).isVisible());
    await capture('regenerate');
    await cancel.click();assert.deepEqual(await calls(),[]);
    await edit.click();await change.fill('Missing @Image-2');
    await sendEdit.click();
    assert.equal(await dialog.locator('mark.sr-chat-missing').count(),1);
    assert.deepEqual(await calls(),[]);
    await page.setViewportSize({width:320,height:346});
    await change.fill('Redo @Image-1');
    await skip.check();
    await capture('edit-short');
    const rectConfirm=await sendEdit.boundingBox();
    assert(rectConfirm.y+rectConfirm.height<=346&&rectConfirm.x+rectConfirm.width<=320);
    const pending=log.locator('.sr-reply-pending');
    const pendingView=async()=>{
      assert.equal(await pending.innerText(),'Generating reply…');
      assert.equal(await log.locator('[data-revise]').count(),0);
      const transcript=await log.innerText();
      assert.match(transcript,/Keep this earlier message/);
      assert.match(transcript,/Redo @Image-1/);
      assert.match(transcript,/dawn.jpg/);
      assert.doesNotMatch(transcript,/Describe @Image-1|A station|Later message|Revised scene/);
      assert(await page.locator('[data-chat=send]').isDisabled());
      await intact();
    };
    const release=async()=>{
      await page.evaluate(()=>{window.releaseRevision();delete window.releaseRevision});
      await page.waitForFunction(()=>!document.querySelector('[data-chat=composer]').disabled);
    };
    await sendEdit.click();await dialog.waitFor({state:'hidden'});
    await pendingView();
    assert.deepEqual(await calls(),[{action:'edit',turn:'turn-one',thread:'t',hidden:false,text:'Redo @Image-1'}]);
    await release();await pendingView();
    await page.evaluate(async()=>{
      Object.assign(branch,{busy:false,revising:false});
      branch.messages.push({role:'assistant',turn:'turn-one',text:'A station at sunset.'},
        {role:'user',text:'Later message to remove on regenerate'});
      await chat.refresh();
    });
    assert.equal(await pending.count(),0);
    assert.match(await log.innerText(),/A station at sunset/);
    assert.doesNotMatch(await log.innerText(),/A station at dawn|Later message without/);
    await edit.click();await dialog.waitFor();
    assert.equal(await skip.isVisible(),false);
    assert.equal(await hint.isVisible(),true);
    assert.match(await hint.innerText(),/can queue a job/);
    const hintBox=await hint.boundingBox();
    assert(hintBox.y>=0&&hintBox.y+hintBox.height<=346);
    assert.equal(await change.inputValue(),'Redo @Image-1');
    await cancel.click();
    await regenerate.click();
    await pendingView();
    assert.equal(await dialog.isVisible(),false);
    assert.deepEqual((await calls()).at(-1),{action:'regenerate',thread:'t',hidden:false,turn:'turn-one'});
    await release();await pendingView();
    await page.evaluate(async()=>{
      window.branch={...beforeRevision,error:'Reply failed.'};await chat.refresh();
    });
    assert.equal(await pending.count(),0);
    assert.match(await log.innerText(),/A station at sunset/);
    assert.match(await log.innerText(),/Later message to remove on regenerate/);
    assert.match(await page.locator('[data-chat=status]').innerText(),/Reply failed/);
    await regenerate.click();await pendingView();await release();await pendingView();
    await page.evaluate(async()=>{
      Object.assign(branch,{busy:false,revising:false,fail:true});
      branch.messages.at(-1).turn='turn-two';
      branch.messages.push({role:'assistant',text:'Revised scene.',turn:'turn-two'});
      await chat.refresh();
    });
    assert.deepEqual(await log.locator('.sr-turn-version').allTextContents(),['Regenerated']);
    assert.doesNotMatch(await log.innerText(),/A station|Later message/);
    await intact();
    await regenerate.click();await pendingView();await release();
    await page.locator('[data-chat=status]').getByText('The conversation changed.').waitFor();
    assert.equal(await pending.count(),0);
    assert.match(await log.innerText(),/Revised scene/);
    await intact();
    assert.deepEqual(errors,[]);
    console.log(browser.browserType().name()+' phone tags, privacy, long replies, edit, regenerate, cancellation, busy state and draft preservation passed.');
  }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
