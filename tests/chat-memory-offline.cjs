// NODE_PATH must point to playwright-core. Uses a local, isolated browser
// profile, a fake language model and two solid-color PNGs. No Studio jobs.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const web=path.resolve(__dirname,'../local_generation_studio/web');
const origin='https://chat-memory.invalid';
const html='<!doctype html><meta charset="utf-8">'+
  ['studio','suite','assistant','chat-hover'].map(name=>'<link rel="stylesheet" href="/'+name+'.css">').join('')+
  '<section class="studioSpace" id="assistantPanel"></section><script type="module">'+
  'import {mountAssistant} from "/assistant.mjs";'+
  'window.notes=[];window.shield=true;const api={busy:()=>false,project:()=>({id:"demo",title:"Demo"}),toast:x=>notes.push(x),privacy:()=>window.shield,'+
  'getDraft:()=>({kind:"video",mode:"text",model:"pika",prompt:"",refs:[]}),jobs:()=>[],'+
  'models:()=>[{name:"Pika H3",id:"pika",kind:"video",modes:["text","omni","frames"]},'+
  '{name:"MiniMax H3 Image",id:"h3",kind:"image",modes:["text","edit"]}],'+
  'applyMedia:async(text,target,files)=>{window.opened={text,target,files}}};'+
  'mountAssistant(document.querySelector("section"),api).refresh()</script>';

async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--mute-audio']});
  try{
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block',reducedMotion:'reduce',
      viewport:{width:1496,height:970}});
    const calls=[],errors=[];
    await ctx.addInitScript(()=>{
      const key='studio.assistant.v1.project.demo';
      if(localStorage.getItem(key))return;
      const setup={model:'test',profile:'base',name:'Studio · Base model only',location:'/fake/test.gguf',version:1,
        adapters:[],settings:{context:4096,temperature:.7,topP:.95,template:'',stop:[],system:''}};
      localStorage.setItem(key,JSON.stringify({selected:1,setup,threads:[{input:'',messages:[]},{input:'Recovered draft',messages:[]}]}));
      localStorage.setItem('studio.assistant.v1.preferences',JSON.stringify({device:'cpu',profiles:[],defaults:{},
        roots:[{source:'Folder',path:'/fake',enabled:true}]}));
    });
    await ctx.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin===origin){
        if(p==='/')return route.fulfill({body:html,contentType:'text/html'});
        if(/^\/[\w-]+\.(mjs|css)$/.test(p))return route.fulfill({path:path.join(web,p.slice(1)),
          contentType:p.endsWith('mjs')?'text/javascript':'text/css'});
        if(p.startsWith('/fonts/')||p==='/favicon.ico')return route.fulfill({status:204});
        if(p.startsWith('/api/generation-studio/assistant/')&&req.method()==='POST'){
          switch(p.split('/').pop()){
            case 'info':return route.fulfill({json:{folders:{Folder:['/fake']},runtime:true}});
            case 'scan':return route.fulfill({json:{runtime:true,issues:[],profiles:[],models:[
              {id:'test',name:'Test model',vision:true,size:1000,disk:1000,locations:[{uid:'test',path:'/fake/test.gguf',
                source:'Folder',name:'test.gguf'}]}]}});
            case 'chat':
              calls.push(req.postDataJSON());
              return route.fulfill({json:{reply:'Response '+calls.length}});
          }
        }
      }
      errors.push('Unexpected request '+url.href);return route.abort();
    });
    const page=await ctx.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(5500);
    const button=(name,root=page)=>root.getByRole('button',{name,exact:true});
    const input=page.getByLabel('Creative brief',{exact:true});
    const composer=page.locator('.as-composer');
    const ready=()=>page.locator('.as-new:enabled').waitFor();
    const covered=async()=>{
      assert.equal(await page.locator('img,video').count(),0,'privacy must cover saved media');
      assert(!await page.evaluate(()=>JSON.stringify(localStorage).includes('base64,')));
    };
    const matched=async()=>{
      const mark=composer.locator('.as-chat-highlights mark.matched-mention');
      await mark.waitFor();
      assert.equal(await mark.textContent(),'@Image-1');
      assert.equal(await input.getAttribute('aria-invalid'),null);
    };
    const send=async n=>{
      await input.fill('Describe @Image-1');
      await matched();
      await button('Send',composer).click();
      await page.getByText('Response '+n,{exact:true}).waitFor();
      const message=calls[n-1].messages.at(-1);
      assert.equal(calls[n-1].attachments.length,1);
      assert.equal(calls[n-1].attachments[0].tag,'@Image-1');
      assert.match(calls[n-1].attachments[0].images[0],/^data:image\/jpeg;base64,/);
      assert.match(message.content,/front\.png/);
      assert.match(message.content,/Fixture notes/);
      await covered();
    };
    const dialog=page.locator('dialog[open]').last();
    const openFiles=async()=>{
      if(!await dialog.isVisible())await button('Saved files').click();
      await dialog.waitFor();await covered();
    };
    const closeFiles=async()=>{
      if(await dialog.isVisible())await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
    };
    // Confirm the bytes on disk, including prior versions with the same name.
    const checkData=async expected=>page.waitForFunction(async expected=>{
      const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('generation-studio-chat-media');
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      try{
        const files=await new Promise((resolve,reject)=>{
          const get=db.transaction('files').objectStore('files').getAll();
          get.onsuccess=()=>resolve(get.result);get.onerror=()=>reject(get.error);
        });
        if(files.length!==expected.length)return false;
        const saved=await Promise.all(files.map(async file=>{
          const bytes=new Uint8Array(await file.arrayBuffer());
          return btoa(String.fromCharCode(...bytes));
        }));
        return saved.sort().join(',')===expected.sort().join(',');
      }finally{db.close()}
    },expected);
    await page.goto(origin+'/');await ready();
    const historical=await page.evaluate(async()=>{
      const {turnRefs}=await import('/chat-history.mjs');
      const item={tag:'@Image-1',id:'id1',name:'front.png',type:'image'};
      const question={role:'user',content:'Draft a video.'},reply={role:'assistant',content:'Sunset.'};
      const thread={messages:[question,reply],savedFiles:[item]};
      const unrelated=turnRefs(thread,reply);
      Object.assign(thread,{draftTags:['@image_1'],proposalSource:'Sunset.'});
      const original=turnRefs(thread,reply);
      thread.fileHistory=[{...item,id:'id2'}];
      const ambiguous=turnRefs(thread,reply);
      question.files=['@Image-1 · front.png'];
      const ambiguousLabel=turnRefs(thread,reply);
      reply.refs=[thread.fileHistory[0]];
      const exact=turnRefs(thread,reply);
      return {unrelated,original,ambiguous,ambiguousLabel,exact};
    });
    assert.deepEqual(historical.unrelated,[]);
    assert.equal(historical.original[0].id,'id1');
    assert.equal(historical.ambiguous[0].missing,true);
    assert.equal(historical.ambiguousLabel[0].missing,true);
    assert.equal(historical.exact[0].id,'id2');
    const book=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('studio.assistant.v1.project.demo')));
    assert.equal(await input.inputValue(),'Recovered draft');
    assert.deepEqual((await book()).threads,[]);
    const samples=await page.evaluate(()=>['#145','#ac7'].map(color=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=12;
      const context=canvas.getContext('2d');context.fillStyle=color;context.fillRect(0,0,12,12);
      return canvas.toDataURL().split(',')[1];
    }));
    const fixture=i=>({name:'front.png',mimeType:'image/png',buffer:Buffer.from(samples[i],'base64')});
    await composer.locator('input[type=file]').first().setInputFiles(fixture(0));
    assert.equal(await composer.locator('input[type=checkbox], select').count(),0);
    assert.equal(calls.length,0,'analysis only runs on Send');
    await page.getByLabel('@Image-1 notes').fill('Fixture notes');
    await button('New chat').click();
    assert.equal(await page.getByLabel('@Image-1 notes').inputValue(),'Fixture notes');
    assert.equal(await input.inputValue(),'Recovered draft');
    assert.deepEqual((await book()).threads,[]);
    await covered();
    await send(1);
    assert.equal((await book()).threads.length,1);
    assert.equal((await book()).unsent,undefined);
    await checkData([samples[0]]);
    await button('Clear',composer).click();
    await input.fill('Describe @Image-1');
    await matched();
    await page.reload();await ready();await covered();
    await send(2);
    await openFiles();
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),button('Replace @Image-1',dialog).click()]);
    await picker.setFiles(fixture(1));
    await checkData(samples);
    await openFiles();
    await button('Use @Image-1',dialog).click();
    await closeFiles();
    await input.fill('Describe @Image-1');await matched();await covered();
    const earlier=page.locator('.as-user .as-rich mark.matched-mention').first();
    const current=page.locator('.as-upload button.as-ok').first();
    const hoverTag=async node=>{
      await node.scrollIntoViewIfNeeded();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await node.hover();
    };
    await hoverTag(earlier);
    await page.locator('.as-tag-hover .as-tag-name').waitFor();
    await covered();
    const privacy=on=>page.evaluate(on=>{
      window.shield=on;
      window.dispatchEvent(new CustomEvent('studio-privacy',{detail:on}));
    },on);
    await privacy(false);
    const previewBytes=async target=>{
      await hoverTag(target);
      const hover=page.locator('.as-tag-hover img');
      await hover.waitFor();
      return hover.evaluate(async img=>{
        await img.decode();
        const c=document.createElement('canvas');c.width=c.height=12;
        c.getContext('2d').drawImage(img,0,0);
        return c.toDataURL().split(',')[1];
      });
    };
    assert.equal(await previewBytes(current),samples[1],'new sends use the replacement');
    assert.equal(await previewBytes(earlier),samples[0],'old messages use the original file');
    assert.equal(await previewBytes(page.locator('.as-sent').first()),samples[0],'the original attachment chip uses the saved version');
    await button('Saved files').click();
    await dialog.waitFor();
    assert.equal(await previewBytes(dialog.locator('.as-saved-file .as-ok').first()),samples[1]);
    assert.equal(await previewBytes(dialog.locator('.as-saved-file .as-ok').last()),samples[0]);
    await closeFiles();
    await privacy(true);await covered();
    const legacy=async deleted=>{
      await page.evaluate(deleted=>{
        const key='studio.assistant.v1.project.demo',book=JSON.parse(localStorage[key]),active=book.threads[0];
        active.input='';
        const [request,reply]=active.messages.slice(-2);
        request.content='Make a prompt for editing this image in MiniMax H3 Image.';
        reply.mode='prompt';reply.kind='image';
        if(deleted){
          delete request.files;
          request.refs=[{...active.fileHistory[0],deleted:true}];
        }
        localStorage[key]=JSON.stringify(book);
      },deleted);
      await page.reload();await ready();await covered();
      await button('Draft').click();
      assert.equal(await page.getByLabel('Draft destination').inputValue(),'image');
      assert.equal(await page.getByLabel('Draft model').inputValue(),'h3');
    };
    await legacy(false);
    await button('Open draft').click();
    assert.equal(await page.evaluate(()=>window.opened.target),'image');
    assert.equal(await page.evaluate(async()=>{
      const file=window.opened.files[0].file;
      return btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
    }),samples[0],'opening an old turn restores its original bytes after replacement and reload');
    await legacy(true);
    assert.equal(await button('Open draft').isDisabled(),true);
    assert.match(await page.locator('.as-draft-files').innerText(),/File unavailable/);
    await button('Done').first().click();
    await openFiles();
    await button('Delete front.png',dialog).first().click();
    await button('Delete file').click();
    await checkData([samples[0]]);await closeFiles();
    await input.fill('Describe @Image-1');
    await composer.locator('.as-chat-highlights mark.missing-mention').waitFor();
    assert.equal(await input.getAttribute('aria-invalid'),'true');
    await covered();
    await openFiles();
    await button('Delete front.png',dialog).click();
    await button('Delete file').click();
    await checkData([]);
    await covered();
    assert.equal(calls.length,2,'file management should not send a Chat request');
    assert.deepEqual(errors,[]);
    console.log('Offline Chat memory passed. Private attachments, saved tags, reload, notes, replace, reuse and deletion.');
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
