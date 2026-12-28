// Run with NODE_PATH pointing to playwright-core. No live app, model or network.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const web=path.resolve(__dirname,'../local_generation_studio/web');
const storage='studio.assistant.v1.project.demo';
const config={model:'test',profile:'base',name:'Studio · Base model only',location:'/fake/test.gguf',version:1,
  adapters:[],settings:{context:4096,temperature:.7,topP:.95,template:'',stop:[],system:''}};
const stale='Ten seconds of quiet, cinematic room tone.';
const fixture={selected:0,setup:config,threads:[{task:'prompt',input:'',proposal:stale,messages:[
  {role:'user',content:'hi'},{role:'assistant',mode:'prompt',content:stale,name:config.name}]}]};
const html='<!doctype html><meta charset="utf-8">'+
  ['studio','suite','assistant'].map(name=>'<link rel="stylesheet" href="/'+name+'.css">').join('')+
  '<section class="studioSpace" id="assistantPanel"></section><script type="module">'+
  'import {mountAssistant} from "/assistant.mjs";'+
  'window.alerts=[];window.drafts=[];window.notes=[];window.plans=[];'+
  'const api={notifyChat:failed=>alerts.push(failed),busy:()=>false,project:()=>({id:"demo",title:"Demo"}),toast:x=>notes.push(x),'+
  'getDraft:()=>({kind:"audio",mode:"text",model:"sound",prompt:"Unrelated editor audio draft",refs:[]}),'+
  'models:()=>[{kind:"image",id:"pic",modes:["text","edit"]},{kind:"video",id:"vid",modes:["text","omni"]}],'+
  'openEditor(){},openDirector(){},applyMedia:(...args)=>drafts.push(args),plan:scenes=>plans.push(scenes)};'+
  'mountAssistant(document.querySelector("section"),api).refresh()</script>';
const replies=['Hi there! How is your day going?', 'Hello! Good to hear from you.',
  'A kite drifts above the city.','The same kite catches the sunset.',
  JSON.stringify([{title:'Lift off',prompt:'A kite rises.',kind:'video',seconds:5},
                  {title:'Return',prompt:'The kite lands.',kind:'video',seconds:5}]),
  'A paper kite against blue sky.','A faint rustling paper sound.','A little kite dreamed of crossing the ocean.'];

async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking',
    '--disable-sync','--no-first-run']});
  try{
    const context=await browser.newContext({offline:true,serviceWorkers:'block',reducedMotion:'reduce',
      viewport:{width:1496,height:970}});
    const errors=[],calls=[];
    let scans=0;
    await context.addInitScript(({storage,fixture})=>{
      if(localStorage.getItem(storage)!==null)return;
      localStorage.setItem(storage,JSON.stringify(fixture));
      localStorage.setItem('studio.assistant.v1.preferences',JSON.stringify({device:'cpu',profiles:[],defaults:{},
        roots:[{source:'Folder',path:'/fake',enabled:true}]}));
    },{storage,fixture});
    await context.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin==='https://offline.invalid'){
        if(p==='/')return route.fulfill({body:html,contentType:'text/html'});
        if(/^\/[\w-]+\.(mjs|css)$/.test(p))return route.fulfill({path:path.join(web,p.slice(1)),
          contentType:p.endsWith('mjs')?'text/javascript':'text/css'});
        if(p.startsWith('/fonts/')||p==='/favicon.ico')return route.fulfill({status:204,body:''});
        if(p.startsWith('/api/generation-studio/assistant/')&&req.method()==='POST'){
          switch(p.split('/').pop()){
            case 'info':return route.fulfill({json:{folders:{Folder:['/fake']},runtime:true}});
            case 'scan':scans++;return route.fulfill({json:{runtime:true,issues:[],profiles:[],models:[
              {id:'test',name:'Test model',size:1000,disk:1000,locations:[{uid:'test',path:config.location,
                source:'Folder',name:'test.gguf'}]}]}});
            case 'chat':calls.push(req.postDataJSON());return route.fulfill({json:{reply:replies[calls.length-1]}});
          }
        }
      }
      errors.push('Unexpected request '+url.href);return route.abort();
    });
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(5000);
    const button=(name,root=page)=>root.getByRole('button',{name,exact:true});
    const composer=page.locator('.as-composer'),inspector=page.locator('.as-inspector');
    const input=page.getByLabel('Creative brief',{exact:true});
    const rows=page.locator('.as-thread-row'),titles=rows.locator('button.as-thread');
    const session=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),storage);
    const send=async text=>{await input.fill(text);await button('Send',composer).click()};
    const dialog=page.locator('dialog[open]');
    const menu=async (row,action)=>{
      await row.hover();await row.locator('.as-more').click();
      await button(action,row).click();await dialog.waitFor();
    };
    await page.goto('https://offline.invalid/');
    await input.waitFor();
    await page.waitForFunction(()=>!document.querySelector('.as-new')?.disabled);
    assert.equal(scans,1);
    assert.equal(await inspector.isVisible(),false);
    assert.equal(await composer.locator('select').count(),0);
    assert.equal(await titles.first().innerText(),'Greeting');
    assert.equal(await button('Attach',composer).isVisible(),true);
    await composer.locator('button').filter({hasText:/^@$/}).click();
    assert.equal(await input.inputValue(),'@');
    // An old task preference and stale Audio editor must not dictate future replies.
    for(const [index,word] of ['hi','hello'].entries()){
      await send(word);
      await page.getByText(replies[index],{exact:true}).first().waitFor();
      assert.equal(calls.length,index+1,'one local model call for each greeting');
      const request=calls[index];
      assert.equal(request.model,config.model);
      assert.deepEqual(request.messages.at(-1),{role:'user',content:word});
      assert.doesNotMatch(JSON.stringify(request.messages),/cinematic room tone|Unrelated editor audio draft|Project context|Hi! What would you like to work on/);
      const greeting=(await session()).threads[0].messages.at(-1);
      assert.equal(greeting.role,'assistant');
      assert.equal(greeting.mode,'chat');
      assert.equal(greeting.greeting,true);
      assert.equal(greeting.content,replies[index]);
      assert.equal(await page.evaluate(()=>alerts.at(-1)),false);
      assert.equal(await page.locator('.as-assistant').last().getByRole('button',{name:/Review|draft/}).count(),0);
      assert.equal(await inspector.isVisible(),false);
    }
    await send('Write a video prompt for a kite above the city.');
    await button('Review video prompt').click();
    const title=await titles.first().innerText();
    assert.match(title,/kite/i);
    assert.equal(await inspector.getByLabel('Draft destination').inputValue(),'video-text');
    await button('Open draft',inspector).click();
    assert.deepEqual(await page.evaluate(()=>drafts.map(args=>args.slice(0,3))),[[replies[2],'video-text',[]]]);
    await send('Make it warmer.');
    await page.getByText(replies[3],{exact:true}).first().waitFor();
    assert.equal(await button('Review video prompt').count(),2);
    assert.equal(await titles.first().innerText(),title);
    assert.ok(calls[3].messages.some(m=>m.content===replies[2]));
    await send('Create a storyboard with two connected scenes.');
    await button('Review scenes').click();
    await button('Review in Director',inspector).click();
    assert.equal(await page.evaluate(()=>plans[0].length),2);
    for(const [kind,question,target] of [['image','Write an image prompt for the kite.','image-text'],
      ['audio','Write a sound effect prompt for the kite.','audio']]){
      await send(question);
      await button('Review '+kind+' prompt').click();
      assert.equal(await inspector.getByLabel('Draft destination').inputValue(),target);
    }
    await send('Write a short story about the kite.');
    await page.getByText(replies[7],{exact:true}).first().waitFor();
    assert.equal((await session()).threads[0].messages.at(-1).mode,'chat');
    assert.equal(calls.length,8);
    for(const request of calls)assert.doesNotMatch(JSON.stringify(request.messages),/Unrelated editor audio draft|cinematic room tone/);

    await menu(rows.first(),'Rename');
    await dialog.getByLabel('Chat title').fill('Discard this edit');
    await button('Cancel',dialog).click();
    assert.equal(await titles.first().innerText(),title);
    await menu(rows.first(),'Rename');
    await dialog.getByLabel('Chat title').fill('Evening flight');
    await button('Save',dialog).click();
    await button('New chat').click();
    await button('New chat').click();
    assert.equal(await titles.count(),1);
    assert.equal((await session()).threads.length,1);
    assert.equal((await session()).unsent,undefined);
    await input.fill('Unsaved second chat');
    await titles.first().click();
    await button('New chat').click();
    assert.equal(await input.inputValue(),'Unsaved second chat');
    await page.reload();await input.waitFor();
    assert.equal(await input.inputValue(),'Unsaved second chat');
    const named=rows.filter({hasText:'Evening flight'});
    await menu(named,'Delete');
    await button('Cancel',dialog).click();
    assert.equal((await session()).threads.length,1);
    await menu(named,'Delete');
    await button('Delete',dialog).click();
    await page.reload();await input.waitFor();
    assert.equal(await input.inputValue(),'Unsaved second chat');
    assert.equal(await titles.count(),0);
    assert.doesNotMatch(JSON.stringify(await session()),/Evening flight|cinematic room tone/);
    assert.deepEqual((await session()).threads,[]);
    await input.fill('');
    await page.reload();await input.waitFor();
    assert.equal(await input.inputValue(),'');
    assert.equal((await session()).unsent,undefined);

    // Exercise the real message renderer and Copy buttons with an in-page clipboard.
    await page.waitForFunction(()=>!document.querySelector('.as-new')?.disabled);
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{
      value:{writeText:async text=>{window.copied=text}}
    }));
    const question='How would you develop **this idea** with *soft light*, __warm tones__ and `16:9` framing?';
    replies.push('**Draft a storyboard in Director**\n\n--\n\n- **Shot one** with @Image-1\n- Shot two -- dusk\n\nKeep <button>literal text</button> on the sign.');
    await send(question);
    const user=page.locator('.as-user'),answer=page.locator('.as-assistant');
    const content=answer.locator('.as-content');
    await content.waitFor();
    const userText=user.locator('.as-content');
    const checkUser=async()=>{
      assert.equal(await userText.locator('strong').textContent(),'this idea');
      assert.equal(await userText.locator('em').textContent(),'soft light');
      assert.equal(await userText.locator('u').textContent(),'warm tones');
      assert.equal(await userText.locator('code').textContent(),'16:9');
      assert.doesNotMatch(await userText.innerText(),/\*|__|`/);
      assert.equal((await session()).threads[0].messages.at(-2).content,question);
    };
    await checkUser();
    assert.equal(await content.locator('li').count(),2);
    assert.equal(await content.locator('li strong').first().textContent(),'Shot one');
    assert.equal(await content.locator('mark.missing-mention').textContent(),'@Image-1');
    assert.equal(await content.locator('button').count(),0,'model text cannot add controls');
    const clean=value=>{
      assert.match(value,/Draft a storyboard in Director/);
      assert.match(value,/Shot one with @Image-1/);
      assert.match(value,/Shot two.*dusk/);
      assert.match(value,/<button>literal text<\/button>/);
      assert.doesNotMatch(value,/\*\*|^\s*--+\s*$/m);
    };
    clean(await content.innerText());
    await button('Copy',answer).click();
    clean(await page.evaluate(()=>window.copied));
    await button('Copy',user).click();
    assert.equal(await page.evaluate(()=>window.copied),question);
    await page.reload();await content.waitFor();
    await checkUser();
    clean(await content.innerText());
    assert.equal(await content.locator('li').count(),2);

    // Collapsing the sidebar leaves the active conversation open across reloads.
    const unsent='Keep this unsent **draft** exactly as typed.';
    const count=calls.length;
    const side=page.locator('.as-side');
    const sidebarHidden=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('studio.assistant.v1.hideSidebar'))===true);
    await page.waitForFunction(()=>!document.querySelector('.as-new')?.disabled);
    await input.fill(unsent);
    await button('Hide sidebar').click();
    await side.waitFor({state:'hidden'});
    assert.equal(await sidebarHidden(),true);
    assert.equal(await content.isVisible(),true);
    assert.equal(await input.inputValue(),unsent);
    await page.reload();
    await input.waitFor();
    await button('Show sidebar').waitFor();
    assert.equal(await side.isVisible(),false);
    assert.equal(await input.inputValue(),unsent);
    clean(await content.innerText());
    await button('Show sidebar').click();
    await side.waitFor();
    assert.equal(await sidebarHidden(),false);
    assert.equal(await titles.count(),1);
    assert.equal(await input.inputValue(),unsent);

    // Hide moves a chat to this project's hidden folder. Browsing the folder
    // does not reveal its messages. Only Restore moves it back to the main list.
    const chatTitle=await titles.first().innerText();
    const options=button('Conversation options',side),folder=button('Hidden conversations',side);
    const discreet=async()=>{
      assert.equal(await options.getAttribute('aria-expanded'),'false');
      assert.equal(await folder.count(),0);
      assert.doesNotMatch(await side.innerText(),/hidden conversations/i);
      if(await rows.count())assert.doesNotMatch(await rows.first().locator('.as-more').getAttribute('title'),/hide|hidden/i);
    };
    await discreet();
    await options.press('ArrowDown');
    assert.equal(await folder.evaluate(node=>document.activeElement===node),true);
    await page.keyboard.press('Escape');
    assert.equal(await options.evaluate(node=>document.activeElement===node),true);
    await discreet();
    await options.click();
    await folder.waitFor();
    await rows.first().locator('.as-more').click();
    assert.equal(await button('Hide',rows.first()).isVisible(),true);
    assert.equal(await folder.count(),0);
    await options.click();
    await folder.waitFor();
    await input.click();
    await discreet();
    await options.press('Enter');
    await folder.press('Enter');
    await side.getByText('No hidden conversations.').waitFor();
    await page.keyboard.press('Escape');
    await discreet();
    const moveChat=async action=>{
      const row=rows.filter({hasText:chatTitle});
      await row.hover();
      await row.locator('.as-more').click();
      await button(action,row).click();
      assert.equal(await dialog.count(),0);
    };
    const blank=async()=>{
      assert.equal(await input.inputValue(),'');
      assert.equal(await content.isVisible(),false);
      const book=await session();
      assert.deepEqual(book.threads,[]);
      assert.equal(book.selected,-1);
      assert.equal(book.hiddenThreads.length,1);
      assert.equal(book.hiddenThreads[0].messages.length,2);
      assert.equal(book.hiddenThreads[0].input,unsent);
    };
    const openHidden=async()=>{
      await discreet();
      await options.click();
      await folder.click();
      await titles.filter({hasText:chatTitle}).waitFor();
      await blank();
    };
    await moveChat('Hide');
    await blank();
    assert.equal(await titles.filter({hasText:chatTitle}).count(),0);
    await openHidden();
    await titles.filter({hasText:chatTitle}).click();
    await content.waitFor();
    clean(await content.innerText());
    assert.equal(await input.inputValue(),unsent);
    assert.equal((await session()).hiddenThreads.length,1);
    await page.reload();
    await input.waitFor();
    await blank();
    assert.equal(await titles.filter({hasText:chatTitle}).count(),0);
    await openHidden();
    await moveChat('Restore');
    await content.waitFor();
    clean(await content.innerText());
    assert.equal(await input.inputValue(),unsent);
    assert.equal(await titles.filter({hasText:chatTitle}).count(),1);
    const restored=await session();
    assert.equal(restored.hiddenThreads.length,0);
    assert.equal(restored.threads[restored.selected].messages.length,2);
    assert.equal(restored.threads[restored.selected].input,unsent);
    assert.equal(calls.length,count,'hiding, restoring and reloading a conversation cannot send a message');
    replies.push(null);
    await send('What about a cozy kitchen?');
    await page.waitForFunction(()=>alerts.at(-1)===true);
    assert.equal(await input.inputValue(),'What about a cozy kitchen?');
    await button('New chat').click();
    const beforeFailure=await page.evaluate(()=>alerts.length);
    replies.push(null);
    await send('A first message with a failed response');
    await page.waitForFunction(n=>alerts.length>n&&alerts.at(-1)===true,beforeFailure);
    assert.equal(await titles.count(),1);
    assert.equal((await session()).threads.length,1);
    assert.equal((await session()).unsent.input,'A first message with a failed response');
    await page.reload();await input.waitFor();
    assert.equal(await input.inputValue(),'A first message with a failed response');
    assert.deepEqual(errors,[]);
    console.log('Offline chat passed. Model greetings, routing, draft review, titles, deletion, formatting, copy, sidebar and conversation privacy.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
