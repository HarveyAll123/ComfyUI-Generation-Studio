// Real desktop Chat with a local, offline, fully mocked runtime and queue.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const web=path.resolve(__dirname,'../local_generation_studio/web');
const origin='https://chat-remote.invalid';
const storage='studio.assistant.v1.project.demo';
const name='phone-'+'a'.repeat(32)+'.png';
const reference={type:'image',name,path:'H3_Studio/'+name};
const audioName='phone-'+'b'.repeat(32)+'.wav';
const audio={type:'audio',name:audioName,path:'H3_Studio/'+audioName};
async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--mute-audio']});
  try{
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
    const errors=[],calls=[];
    let reply='Welcome!',revoke=false,pendingChat,pendingFile;
    const responses=[];
    function hold(){
      let release;
      const gate=new Promise(resolve=>{release=resolve});
      return {gate,release};
    }
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4000);
    await ctx.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      assert.equal(url.origin,origin);
      if(p==='/')return route.fulfill({body:'<!doctype html><section hidden></section>',contentType:'text/html'});
      if(/^\/[\w-]+\.mjs$/.test(p))return route.fulfill({path:path.join(web,p.slice(1)),contentType:'text/javascript'});
      if(p==='/api/generation-studio/chat-output'){
        assert.equal(req.headers()['x-studio-remote'],'1');
        assert.equal(req.postDataJSON().name,'qwen-edit_00002_.png');
        return route.fulfill({body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
      }
      if(p==='/api/view'&&url.searchParams.get('type')==='input'&&url.searchParams.get('filename')===name){
        if(pendingFile)await pendingFile.gate;
        return route.fulfill({body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'),contentType:'image/png'});
      }
      if(p==='/api/view'&&url.searchParams.get('type')==='input'&&url.searchParams.get('filename')===audioName)
        return route.fulfill({path:path.resolve(__dirname,'../mobile/android/res/raw/studio_chat.wav'),contentType:'audio/wav'});
      if(p==='/api/generation-studio/assistant/info')return route.fulfill({json:{runtime:true}});
      if(p==='/api/generation-studio/assistant/scan')return route.fulfill({json:{runtime:true,issues:[],profiles:[],
        transcription:true,transcriptionModel:'fixture',classification:true,soloVoice:true,
        models:['test','other'].map(id=>({id,name:'Model '+id,size:1000,vision:id==='test',audio:id==='other',
          locations:[{uid:id,path:'/private/'+id+'.gguf'}]}))}});
      if(p==='/api/generation-studio/assistant/cancel')return route.fulfill({json:{ok:true}});
      if(p==='/api/generation-studio/assistant/chat'){
        calls.push(req.postDataJSON());
        if(pendingChat)await pendingChat.gate;
        if(revoke)await page.evaluate(()=>window.allowed=false);
        const response=responses.shift()||{reply};
        return route.fulfill({status:response.error?400:200,json:response});
      }
      if(p!=='/favicon.ico')errors.push(p);
      return route.abort();
    });
    await page.goto(origin);
    const mount=async key=>{
      if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({selected:0,threads:[{input:'Private unsent message',messages:[{role:'user',content:'A story'}],
        proposal:'Private draft',proposalSource:'Original answer'}],hiddenThreads:[{title:'Hidden',remoteId:'hidden',
          input:'Private hidden draft',messages:[{role:'user',content:'Archived content'}]}],
        setup:{model:'test',profile:'base',version:1,location:'/private/test.gguf',adapters:[],settings:{}}}));
      localStorage.setItem('studio.assistant.v1.preferences',JSON.stringify({device:'cpu',profiles:[],defaults:{},
        roots:[{source:'Folder',path:'/private',enabled:true}]}));
      const {mountAssistant}=await import('/assistant.mjs');
      const {planRender}=await import('/chat-render-settings.mjs');
      const mediaModels=[{kind:'image',id:'pic',modes:['text','edit']},
        {kind:'video',id:'pika',modes:['text','omni','frames'],seconds:[5,10,15]}];
      window.allowed=true;window.results=[];window.nav=[];window.outcomes=[];window.directorRuns=[];window.renderAttempts=0;
      const app=mountAssistant(document.querySelector('section'),{
        project:()=>({id:'demo'}),toast:()=>{},getDraft:()=>({prompt:'Secret desktop prompt',refs:[]}),
        busy:()=>false,privacy:()=>true,jobs:()=>[],models:()=>[{kind:'image',id:'pic',modes:['text','edit']}],
        planChat:async(question,kind,items)=>kind==='video'?
          planRender({question,kind,models:mediaModels,items}):{kind},
        navigate:target=>window.nav.push(target),
        notifyChat:failed=>window.outcomes.push(failed),
        runDirector:async action=>{window.directorRuns.push(action);return {text:'Draft added',added:['draft']}},
        renderChat:async(plan,prompt,items,brief,id,check)=>{
          window.renderAttempts++;
          await check.authorize();check();
          if(window.rejectJob)throw Error('Synthetic queue failure.');
          window.results.push({plan,prompt,tags:items.map(x=>x.tag)});return {id:'job-one'};
        }
      });
      window.app=app;
      window.cmd=data=>app.remoteCommand(data,async()=>{if(!window.allowed)throw Error('Device removed.')});
    };
    await page.evaluate(mount,storage);
    const cmd=data=>page.evaluate(data=>window.cmd(data),data);
    const read=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),storage);
    const wait=async (thread,hidden=false)=>{
      for(let i=0;i<120;i++){
        const state=await cmd({action:'state',thread,hidden});
        if(!state.busy)return state;
        await page.waitForTimeout(15);
      }
      throw Error('Timed out waiting for the offline runtime.');
    };
    let state=await wait('');
    assert.equal(state.threads.length,1);
    assert.equal(state.model,'test');
    assert.equal(state.hidden,false);
    assert.deepEqual(state.models,[{id:'test',name:'Model test',vision:true,audio:false,size:1000},
      {id:'other',name:'Model other',vision:false,audio:true,size:1000}]);
    assert.doesNotMatch(JSON.stringify(state),/Hidden|Archived|Private|private|gguf|Secret/);
    await assert.rejects(cmd({action:'state',thread:'hidden'}));
    await assert.rejects(cmd({action:'state',hidden:1,thread:'hidden'}));
    const folder=await cmd({action:'state',hidden:true});
    assert.equal(folder.hidden,true);
    assert.equal(folder.thread,'');
    assert.deepEqual(folder.threads,[{id:'hidden',title:'Hidden',custom:true}]);
    assert.deepEqual(folder.messages,[]);
    assert.doesNotMatch(JSON.stringify(folder),/Private|Archived/);
    assert.equal((await cmd({action:'state',hidden:true,thread:'hidden'})).messages[0].text,'Archived content');
    await assert.rejects(cmd({action:'send',hidden:true,thread:'',text:'hello'}));
    for(const action of ['hide','restore','rename','autoTitle','delete']){
      await assert.rejects(cmd({action,title:'No',confirmDelete:true}));
      await assert.rejects(cmd({action,thread:'',title:'No',confirmDelete:true}));
      await assert.rejects(cmd({action,thread:'hidden',title:'No',confirmDelete:true}));
    }
    await assert.rejects(cmd({action:'model',model:'unknown'}));
    const existing=state.threads[0].id;
    state=await cmd({action:'model',model:'other',thread:existing});
    assert.equal(state.model,'other');
    state=await cmd({action:'send',text:'hi',thread:''});
    assert(state.busy&&state.thread&&state.thread!==existing);
    const thread=state.thread;
    state=await wait(thread);
    assert.equal(state.messages.at(-1).text,'Welcome!');
    assert.equal(calls.at(-1).model,'other');
    assert.equal(calls.at(-1).attachments,undefined);
    await cmd({action:'send',thread,text:'Describe this sound',refs:[audio],sound:'off'});
    state=await wait(thread);
    assert.equal(state.sound,'native');
    assert.equal(calls.at(-1).transcribe,false);
    assert.equal(calls.at(-1).classify,false);
    assert.match(calls.at(-1).attachments[0].audio,/^data:audio\/wav;base64,/);
    state=await cmd({action:'model',model:'test',thread});
    assert.equal(state.analyzeVisual,true);
    assert.equal(state.sound,'both');
    await cmd({action:'send',thread,text:'Describe @Audio-1 again'});
    state=await wait(thread);
    assert.equal(calls.at(-1).transcribe,true);
    assert.equal(calls.at(-1).classify,true);
    assert.equal(calls.at(-1).soloVoice,true);
    assert.match(calls.at(-1).attachments[0].audio,/^data:audio\/wav;base64,/);
    assert.doesNotMatch(JSON.stringify(state),/data:audio/);
    assert.equal((await cmd({action:'rename',thread,title:'My phone'})).threads[0].title,'My phone');
    reply='A red paper kite with @Image-1.';
    await cmd({action:'send',thread,text:'Draft an image prompt with @Image-1',refs:[reference],labels:['Origami.png'],visual:false,sound:'off'});
    state=await wait(thread);
    assert.match(calls.at(-1).attachments[0].images[0],/^data:image\/jpeg;base64,/);
    assert.doesNotMatch(JSON.stringify(state),/data:image/);
    assert.deepEqual(state.tags,['@Audio-1','@Image-1']);
    assert.deepEqual(state.references.at(-1),{tag:'@Image-1',name:'Origami.png'});
    const poster=await cmd({action:'preview',thread,tag:'@Image-1'});
    assert.deepEqual(Object.keys(poster).sort(),['poster','tag']);
    assert.match(poster.poster,/^\/9j\//);
    const audioCard=await cmd({action:'preview',thread,tag:'@Audio-1'});
    assert.equal(audioCard.peaks.length,48);
    await assert.rejects(cmd({action:'preview',thread:existing,tag:'@Image-1'}));
    await assert.rejects(cmd({action:'preview',thread,tag:'@Video-1'}));
    await assert.rejects(cmd({action:'preview',thread,tag:'../Origami.png'}));
    assert.equal(await page.evaluate(()=>results.length),0);
    await cmd({action:'send',thread,text:'Generate it'});
    state=await wait(thread);
    assert.deepEqual(state.messages.at(-1).jobIds,['job-one']);
    assert.deepEqual(await page.evaluate(()=>results[0].tags),['@Image-1']);
    await cmd({action:'send',thread:existing,text:'Open Phone'});
    assert.equal((await wait(existing)).messages.at(-1).target,'phone');
    assert.deepEqual(await page.evaluate(()=>nav),[]);
    const session=await read();
    assert.equal(session.threads[session.selected].input,'Private unsent message');
    assert.equal(session.threads[session.selected].proposal,'Private draft');
    assert.doesNotMatch(JSON.stringify(calls),/Private unsent message|Secret desktop prompt/);
    await cmd({action:'send',thread,text:'Describe @Image-2',refs:[{...reference,path:'invalid'}]});
    assert.match((await wait(thread)).error,/Studio upload/);
    state=await cmd({action:'hide',thread});
    await assert.rejects(cmd({action:'preview',thread,tag:'@Image-1'}));
    assert.equal(state.threads.length,1);
    assert.equal(state.thread,'');
    assert.equal(state.hidden,false);
    assert.deepEqual(state.messages,[]);
    assert.doesNotMatch(JSON.stringify(state),/My phone|Hidden|Private|Archived/);
    await assert.rejects(cmd({action:'state',thread}));
    await assert.rejects(cmd({action:'hide',thread,hidden:true}));
    await assert.rejects(cmd({action:'restore',thread:existing}));
    await assert.rejects(cmd({action:'delete',thread,hidden:true,confirmDelete:'true'}));
    const automatic=await cmd({action:'autoTitle',thread,hidden:true});
    assert.equal(automatic.threads[0].custom,false);
    assert.notEqual(automatic.threads[0].title,'My phone');
    const renamed=await cmd({action:'rename',hidden:true,thread,title:'On my phone'});
    assert.equal(renamed.threads[0].custom,true);
    assert.equal(renamed.threads[0].title,'On my phone');
    assert.equal(renamed.threads.length,2);
    assert.deepEqual(renamed.tags,['@Audio-1','@Image-1']);
    reply='Back in the hidden chat.';
    await cmd({action:'send',hidden:true,thread,text:'Hello'});
    state=await wait(thread,true);
    assert.equal(state.messages.at(-1).text,reply);
    assert.doesNotMatch(JSON.stringify(await wait('')),/Back in the hidden chat|On my phone/);
    const restored=await cmd({action:'restore',thread,hidden:true});
    assert.deepEqual(restored.threads,folder.threads);
    assert.equal(restored.hidden,true);
    assert.equal(restored.thread,'');
    assert.deepEqual(restored.messages,[]);
    await assert.rejects(cmd({action:'delete',thread,hidden:true,confirmDelete:true}));
    assert.equal((await wait(thread)).messages.at(-1).text,reply);
    const book=await read();
    assert.equal(book.threads[book.selected].remoteId,existing);
    assert.equal(book.threads[book.selected].input,'Private unsent message');
    assert.equal(book.threads[0].title,'On my phone');
    assert.equal(book.hiddenThreads[0].input,'Private hidden draft');
    await assert.rejects(cmd({action:'delete',thread}));
    // A failed PC storage write leaves both the list and the original chat intact.
    await page.evaluate(()=>{window.realSet=Storage.prototype.setItem;Storage.prototype.setItem=()=>{throw Error('Storage full')}});
    await assert.rejects(cmd({action:'delete',thread,confirmDelete:true}));
    await page.evaluate(()=>{Storage.prototype.setItem=window.realSet});
    assert.deepEqual(await read(),book);
    assert.equal((await wait(thread)).messages.at(-1).text,reply);
    const deleted=await cmd({action:'delete',thread,confirmDelete:true});
    assert.equal(deleted.thread,'');
    assert.deepEqual(deleted.threads.map(t=>t.id),[existing]);
    await assert.rejects(cmd({action:'state',thread}));
    await assert.rejects(cmd({action:'delete',thread,confirmDelete:true}));
    state=await cmd({action:'delete',hidden:true,thread:'hidden',confirmDelete:true});
    assert.equal(state.hidden,true);
    assert.deepEqual(state.threads,[]);
    assert.equal((await read()).hiddenThreads.length,0);
    revoke=true;reply='A small kite.';
    await cmd({action:'send',thread:existing,text:'Generate an image of a paper kite'});
    await page.waitForFunction(()=>!window.allowed);
    await assert.rejects(cmd({action:'state',thread:existing}));
    await assert.rejects(cmd({action:'delete',thread:existing,confirmDelete:true}));
    await page.evaluate(()=>window.allowed=true);
    assert.match((await wait(existing)).error,/Device removed/);
    assert.equal(await page.evaluate(()=>results.length),1);
    const empty=await cmd({action:'delete',thread:existing,confirmDelete:true});
    assert.deepEqual(empty.threads,[]);
    assert.equal((await read()).selected,-1);
    assert.deepEqual((await cmd({action:'state'})).threads,[]);
    assert.deepEqual((await wait('')).messages,[]);
    revoke=false;
    const upload=await cmd({action:'send',thread:'',text:'Describe @Image-1',refs:[{...reference,path:'invalid'}]});
    const failedFirst=await wait(upload.thread);
    assert.match(failedFirst.error,/Studio upload/);
    assert.deepEqual(failedFirst.threads,[]);
    assert.deepEqual((await read()).threads,[]);
    assert.deepEqual((await wait('')).threads,[]);
    // A fresh phone chat must be readable before a reference finishes loading.
    // Switching back and editing an unrelated PC draft must not reroute the reply.
    await page.evaluate(()=>{document.querySelector('section').hidden=false;window.app.refresh()});
    const input=page.getByLabel('Creative brief'),side=page.locator('.as-conversations');
    const stop=page.getByRole('button',{name:'Stop',exact:true});
    const send=page.getByRole('button',{name:'Send',exact:true});
    const feed=page.locator('.as-feed');
    const desktopChat=page.getByRole('button',{name:'New chat',exact:true});
    const phoneChat=side.locator('.as-receiving');
    await desktopChat.click();
    await desktopChat.click();
    await input.fill('A desktop draft');
    assert.deepEqual((await wait('')).threads,[]);
    assert.deepEqual((await read()).threads,[]);
    pendingChat=hold();pendingFile=hold();
    reply='A clear blue sky and a red paper kite.';
    const request='Describe the kite in @Image-1';
    const phone=await cmd({action:'send',thread:'',text:request,refs:[reference]});
    assert(phone.thread&&phone.busy);
    assert.equal(phone.messages.at(-1).text,request);
    assert.equal(await input.inputValue(),'A desktop draft');
    assert.equal(await send.isDisabled(),true);
    assert.equal(await stop.count(),0);
    assert.match(await phoneChat.innerText(),/kite/);
    await phoneChat.click();
    assert.match(await feed.innerText(),/Describe the kite/);
    assert.match(await feed.innerText(),/Preparing phone request/);
    assert.equal(await input.inputValue(),'');
    assert.equal(await send.isDisabled(),true);
    await assert.rejects(cmd({action:'delete',thread:phone.thread,confirmDelete:true}));
    pendingFile.release();
    await stop.waitFor();
    await feed.getByText(/Writing a reply/).waitFor();
    assert.equal(await feed.locator('.as-user').count(),1);
    assert.equal(await side.locator('.as-current .as-more').isDisabled(),true);
    await desktopChat.click();
    assert.doesNotMatch(await feed.innerText(),/Writing a reply|kite/);
    assert.equal(await stop.count(),0);
    assert.equal(await input.inputValue(),'A desktop draft');
    await input.fill('An edited desktop draft');
    await phoneChat.click();
    assert.equal(await stop.isEnabled(),true);
    await desktopChat.click();
    pendingChat.release();
    assert.equal((await wait(phone.thread)).messages.at(-1).text,reply);
    assert.equal(await phoneChat.count(),0);
    assert.equal(await send.isEnabled(),true);
    assert.equal(await input.inputValue(),'An edited desktop draft');
    const saved=await read();
    assert.equal(saved.selected,-1);
    assert.equal(saved.unsent.input,'An edited desktop draft');
    assert.equal(saved.threads.length,1);
    assert.deepEqual(saved.threads[0].messages.map(msg=>msg.content),[request,reply]);
    await side.locator('.as-thread').filter({hasText:/kite/}).click();
    assert.match(await feed.innerText(),/clear blue sky/);
    // A remote hidden chat only appears after explicitly opening its folder.
    await cmd({action:'hide',thread:phone.thread});
    pendingChat=hold();
    await cmd({action:'send',hidden:true,thread:phone.thread,text:'A hidden follow-up'});
    assert.equal(await phoneChat.count(),0);
    assert.doesNotMatch(await page.locator('section').innerText(),/kite|hidden follow-up/);
    await page.getByRole('button',{name:'Conversation options'}).click();
    await page.getByRole('button',{name:'Hidden conversations'}).click();
    await phoneChat.click();
    await feed.getByText(/hidden follow-up/).waitFor();
    await stop.waitFor();
    await page.evaluate(()=>{window.app.cover();window.app.refresh()});
    assert.equal(await phoneChat.count(),0);
    assert.doesNotMatch(await page.locator('section').innerText(),/kite|hidden follow-up/);
    pendingChat.release();
    await wait(phone.thread,true);
    reply='The sky over the hills. '.repeat(800)+'The end. 🌄';
    const long=await cmd({action:'send',thread:'',text:'Tell me a story'});
    assert.equal((await wait(long.thread)).messages.at(-1).text,reply);
    // A partial completion stays readable but cannot become a render or storyboard.
    const partial='A red kite on a windy hill. '.repeat(6).trim();
    for(const [text,answers] of [
      ['Generate an image of a kite',[{reply:'[[studio:image]] '+partial,incomplete:true}]],
      ['Generate an image',[{reply:partial,incomplete:true}]],
      ['Create a storyboard in Director',[{reply:'[{"title":"Sky","prompt":"A kite","kind":"image","seconds":5}]',incomplete:true}]]
    ]){
      responses.push(...answers);
      const {thread:id}=await cmd({action:'send',thread:long.thread,text});
      const out=await wait(id);
      assert.equal(responses.length,0);
      assert.equal(calls.at(-1).openEnded,text==='Generate an image');
      assert.match(out.messages.at(-1).text,/model limit/);
      const last=(await read()).threads[0].messages.at(-1);
      assert.equal(last.mode,'chat');
      assert.equal(last.incomplete,true);
      assert.equal(last.content,answers.at(-1).reply.replace('[[studio:image]] ',''));
      assert.equal(await feed.locator('.as-assistant').last().getByRole('button',{name:/draft|Review/}).count(),0);
      assert.equal(await page.evaluate(()=>window.outcomes.at(-1)),true);
      assert.deepEqual(await page.evaluate(()=>window.directorRuns),[]);
      assert.equal(await page.evaluate(()=>window.results.length),1);
    }
    // Revisions address a particular user/reply pair. A second device with
    // an old view must never overwrite the new reply at the same position.
    reply='An indigo paper crane made of folded origami paper.';
    const original='Generate an image of the indigo crane from @Image-1';
    const start=await cmd({action:'send',thread:'',text:original,refs:[reference],labels:['Crane.png']});
    const revisionThread=start.thread;
    const snapshot=()=>wait(revisionThread);
    const revise=(action,turn,options={})=>cmd({action,thread:revisionThread,hidden:false,turn,...options});
    const turnOf=(messages,i)=>{
      const turn=messages[i].turn;
      assert.match(turn,/^turn-[0-9a-f-]{36}$/);
      assert.equal(messages[i+1].turn,turn);
      return turn;
    };
    const before=await snapshot(),initial=turnOf(before.messages,0);
    const originalPreview=turn=>cmd({action:'preview',thread:revisionThread,turn,tag:'@Image-1'});
    assert.match((await originalPreview(initial)).poster,/^\/9j\//);
    assert.equal(turnOf((await snapshot()).messages,0),initial);
    assert.deepEqual(before.messages[1].jobIds,['job-one']);
    const file=calls.at(-1).attachments[0];
    assert.equal(file.tag,'@Image-1');
    assert.equal(file.name,'Crane.png');
    const actions=()=>page.evaluate(()=>[renderAttempts,results.length,directorRuns.length,nav.length]);
    const originalActions=await actions();
    reply='The bird stands on a quiet pier.';
    await cmd({action:'send',thread:revisionThread,text:'What is the scenery?'});
    const old=await snapshot();
    assert.equal(old.messages.length,4);
    const previous=turnOf(old.messages,0),later=turnOf(old.messages,2);
    await assert.rejects(originalPreview(initial));
    await assert.rejects(originalPreview(later));
    assert.notEqual(previous,later);
    const callCount=calls.length;
    await assert.rejects(revise('regenerate',initial));
    await assert.rejects(revise('edit',previous,{text:'Wrong folder',hidden:true}));
    await assert.rejects(revise('regenerate',previous,{thread:long.thread}));
    await assert.rejects(revise('regenerate','0'));
    await revise('edit',previous,{text:'Describe a different @Image-2.'});
    const missingFile=await snapshot();
    assert(missingFile.error);
    assert.deepEqual(missingFile.messages,old.messages);
    assert.equal(calls.length,callCount);
    // A failed rewrite must preserve both the original exchange and the
    // later follow-up. The original reference is retrieved from Chat memory.
    const storedTurns=async()=>(await read()).threads.find(t=>t.remoteId===revisionThread).messages;
    const pendingRevision=(state,question)=>{
      assert.equal(state.busy,true);
      assert.equal(state.revising,true);
      assert.equal(state.stage,'Generating reply…');
      assert.deepEqual(state.messages.map(m=>[m.role,m.text]),[['user',question]]);
      assert.deepEqual(state.messages[0].files,before.messages[0].files);
      assert.equal(state.messages[0].turn,undefined);
    };
    const oldStored=await storedTurns();
    await side.locator('.as-thread').first().click();
    assert.match(await feed.innerText(),/quiet pier/);
    const pendingFeed=async phrase=>{
      assert.equal(await feed.locator('.as-user').count(),1);
      assert.equal(await feed.locator('.as-assistant,.as-render').count(),0);
      assert.match(await feed.locator('.as-user').textContent(),phrase);
      assert.match(await feed.innerText(),/Generating reply…/);
    };
    responses.push({error:'Synthetic runtime failure.'});
    pendingChat=hold();
    const failedQuestion='Describe @Image-1 with more detail.';
    pendingRevision(await revise('edit',previous,{text:failedQuestion}),failedQuestion);
    await pendingFeed(/more detail/);
    assert.deepEqual(await storedTurns(),oldStored);
    pendingChat.release();
    const failed=await snapshot();
    assert(failed.error);
    assert.deepEqual(failed.messages,old.messages);
    assert(!failed.revising);
    assert.match(await feed.innerText(),/quiet pier/);
    assert.equal(await feed.locator('.as-render').count(),1);
    assert.deepEqual(await storedTurns(),oldStored);
    assert.deepEqual(calls.at(-1).attachments,[file]);
    responses.push({reply:'A partial replacement that could not finish',incomplete:true});
    pendingChat=hold();
    pendingRevision(await revise('regenerate',previous),original);
    await pendingFeed(/indigo crane/);
    pendingChat.release();
    const partialRetry=await snapshot();
    assert.match(partialRetry.error,/model limit/);
    assert.deepEqual(partialRetry.messages,old.messages);
    // Omitting the tag in the edited text must still use the original file.
    const editText='Draft an image prompt of the copper crane from this picture';
    reply='A copper paper crane beside a candle.';
    pendingChat=hold();
    const writing=page.waitForRequest(r=>r.url().endsWith('/assistant/chat'));
    pendingRevision(await revise('edit',previous,{text:editText}),editText);
    await writing;
    pendingRevision(await cmd({action:'state',thread:revisionThread}),editText);
    await pendingFeed(/copper crane/);
    assert.deepEqual(await storedTurns(),oldStored);
    const otherChat=await cmd({action:'state',thread:long.thread});
    assert(!otherChat.revising);
    assert.doesNotMatch(JSON.stringify(otherChat.messages),/copper crane/);
    await assert.rejects(revise('regenerate',previous));
    pendingChat.release();
    const edited=await snapshot(),afterEdit=turnOf(edited.messages,0);
    assert(!edited.error&&!edited.revising);
    assert.equal(edited.messages.length,2);
    assert.doesNotMatch(await feed.innerText(),/indigo|quiet pier|scenery|Generating reply…/);
    assert.equal(await feed.locator('.as-render').count(),0);
    assert.equal(edited.messages.at(-2).revisionKind,'edit');
    assert.equal(edited.messages.at(-2).text,editText);
    assert.deepEqual(edited.messages.at(-2).files,before.messages[0].files);
    assert.ok(edited.messages.at(-1).text.includes(reply));
    assert.notEqual(afterEdit,previous);
    assert.deepEqual(calls.at(-1).attachments,[file]);
    assert.doesNotMatch(JSON.stringify(calls.at(-1).messages),/indigo|quiet pier|scenery|more detail/);
    assert.deepEqual((await storedTurns()).map(m=>m.content),[editText,reply]);
    assert.equal(edited.messages.at(-1).jobIds,undefined);
    assert.deepEqual(await actions(),originalActions);
    await assert.rejects(revise('edit',previous,{text:'Stale request'}));
    await assert.rejects(revise('regenerate',later));
    reply='The copper crane catches a shaft of moonlight.';
    await revise('regenerate',afterEdit);
    const revised=await snapshot(),afterRedo=turnOf(revised.messages,0);
    assert.notEqual(afterRedo,afterEdit);
    assert.equal(revised.messages.length,2);
    assert.equal(revised.messages.at(-2).text,editText);
    assert.equal(revised.messages.at(-2).revisionKind,'regenerate');
    assert.ok(revised.messages.at(-1).text.includes(reply));
    assert.doesNotMatch(JSON.stringify(calls.at(-1).messages),/indigo|quiet pier|scenery|beside a candle/);
    assert.deepEqual(calls.at(-1).attachments,[file]);
    assert.deepEqual(await actions(),originalActions);
    await assert.rejects(revise('regenerate',afterEdit));

    // Desktop controls can revise a phone conversation without consuming
    // an unsent draft, losing its reference, or queueing another render.
    // Add a later exchange and revise the first turn using desktop controls.
    reply='This answer should disappear during the edit.';
    await cmd({action:'send',thread:revisionThread,text:'A later question'});
    const withLater=await snapshot();
    assert.equal(withLater.messages.length,4);
    const button=(root,name)=>root.getByRole('button',{name,exact:true});
    const dialog=page.locator('dialog.as-revise[open]');
    assert.equal(await feed.locator('.as-label').filter({hasText:'Earlier version'}).count(),0);
    const edit=button(feed.locator('.as-user').first(),'Edit');
    const regenerate=button(feed.locator('.as-assistant').first(),'Regenerate reply');
    const unsent='Unsent work for a different idea';
    await input.fill(unsent);
    const n=calls.length;
    await edit.click();
    const editedInput=dialog.getByRole('textbox',{name:'Edit message'});
    assert.equal(await editedInput.inputValue(),editText);
    assert.match(await dialog.textContent(),/later messages/i);
    assert.match(await dialog.textContent(),/if .*fail/i);
    assert.match(await dialog.getByRole('list',{name:'Original attachments'}).innerText(),/Crane\.png/);
    await editedInput.fill('   ');
    assert(await button(dialog,'Send edit').isDisabled());
    await editedInput.fill('Discard this change');
    await dialog.getByRole('checkbox',{name:/Don.t show again/}).check();
    await button(dialog,'Cancel').click();
    await regenerate.click();
    await dialog.getByText('Regenerate reply?',{exact:true}).waitFor();
    await button(dialog,'Cancel').click();
    assert.equal(calls.length,n);
    assert.deepEqual((await snapshot()).messages,withLater.messages);
    // A failed desktop retry restores all later messages on both devices.
    pendingChat=hold();
    responses.push({error:'Synthetic retry failure.'});
    await regenerate.click();
    await button(dialog,'Regenerate').click();
    await pendingFeed(/copper crane/);
    pendingRevision(await cmd({action:'state',thread:revisionThread}),editText);
    pendingChat.release();
    const desktopFailure=await snapshot();
    assert(desktopFailure.error);
    assert.deepEqual(desktopFailure.messages,withLater.messages);
    assert.match(await feed.innerText(),/A later question/);
    assert.equal(await input.inputValue(),unsent);
    // Stopping a revision is also a failure even when a late answer arrives.
    pendingChat=hold();
    const retryStarted=page.waitForRequest(r=>r.url().endsWith('/assistant/chat'));
    await regenerate.click();
    await button(dialog,'Regenerate').click();
    await retryStarted;
    await stop.click();
    pendingChat.release();
    assert.deepEqual((await snapshot()).messages,withLater.messages);
    assert.match(await feed.innerText(),/A later question/);
    await edit.click();
    const pcText='Draft an image prompt of a moonlit crane from @Image-1';
    await editedInput.fill(pcText);
    assert.equal(await dialog.locator('mark.matched-mention').count(),1);
    await dialog.getByRole('checkbox',{name:/Don.t show again/}).check();
    reply='Moonlight on the crane’s wings.';
    pendingChat=hold();
    await button(dialog,'Send edit').click();
    await pendingFeed(/moonlit crane/);
    pendingRevision(await cmd({action:'state',thread:revisionThread}),pcText);
    assert.equal((await storedTurns()).length,4);
    pendingChat.release();
    await feed.getByText(reply,{exact:false}).first().waitFor();
    const pcEdited=await snapshot();
    assert.equal(pcEdited.messages.at(-2).text,pcText);
    assert.equal(pcEdited.messages.at(-2).revisionKind,'edit');
    assert.equal(pcEdited.messages.length,2);
    assert.deepEqual((await storedTurns()).map(m=>m.content),[pcText,reply]);
    const editHandle=turnOf(pcEdited.messages,0);
    assert.notEqual(editHandle,afterRedo);
    assert.equal(await input.inputValue(),unsent);
    assert.deepEqual(calls.at(-1).attachments,[file]);
    assert.doesNotMatch(JSON.stringify(calls.at(-1).messages),/Unsent work/);
    await assert.rejects(revise('regenerate',afterRedo));
    reply='Moonlight outlines one paper wing.';
    pendingChat=hold();
    await regenerate.click();
    await pendingFeed(/moonlit crane/);
    pendingRevision(await cmd({action:'state',thread:revisionThread}),pcText);
    pendingChat.release();
    await feed.getByText(reply,{exact:false}).first().waitFor();
    assert.equal(await dialog.count(),0);
    const pcRedo=await snapshot();
    assert.equal(pcRedo.messages.at(-2).text,pcText);
    assert.equal(pcRedo.messages.at(-2).revisionKind,'regenerate');
    assert.ok(pcRedo.messages.at(-1).text.includes(reply));
    assert.equal(await input.inputValue(),unsent);
    assert.deepEqual(calls.at(-1).attachments,[file]);
    await edit.click();
    assert.equal(await editedInput.inputValue(),pcText);
    assert.equal(await dialog.getByRole('checkbox').count(),0);
    await assert.rejects(revise('regenerate',editHandle));
    await button(dialog,'Cancel').click();
    // Regenerating a later response preserves its prefix, including hidden
    // conversations. Rewriting a command cannot launch a Director project.
    reply='The lake is completely still.';
    await cmd({action:'send',thread:revisionThread,text:'Describe the water.'});
    const extended=await snapshot();
    await cmd({action:'hide',thread:revisionThread});
    const archive=await wait(revisionThread,true);
    const archivedTurn=turnOf(archive.messages,archive.messages.length-2);
    await assert.rejects(revise('regenerate',archivedTurn));
    reply='[{"title":"Pier","kind":"image","prompt":"The pier at sunset","seconds":4}]';
    await revise('edit',archivedTurn,{hidden:true,text:'Create a storyboard in Director'});
    const storyboard=await wait(revisionThread,true);
    assert(!storyboard.error);
    assert.equal(storyboard.messages.length,extended.messages.length);
    assert.deepEqual(storyboard.messages.slice(0,-2).map(m=>m.text),extended.messages.slice(0,-2).map(m=>m.text));
    assert(!storyboard.messages.some(m=>m.earlier));
    assert.match(JSON.stringify(calls.at(-1).messages),/Moonlight outlines one paper wing/);
    assert.doesNotMatch(JSON.stringify(calls.at(-1).messages),/indigo|quiet pier|scenery|beside a candle|Describe the water/);
    assert.match(storyboard.messages.at(-1).text,/pier at sunset/);
    assert.doesNotMatch(await page.locator('section').innerText(),/moonlit crane|pier at sunset/);
    assert.deepEqual(await actions(),originalActions);
    // An explicit media edit uses the original attachments. A queue failure
    // restores the old conversation, including the turns after the edit.
    reply='A white paper boat.';
    const boat=await cmd({action:'send',thread:'',text:'Describe @Image-1',refs:[reference],labels:['Boat.png']});
    await wait(boat.thread);
    reply='A pale blue lake.';
    await cmd({action:'send',thread:boat.thread,text:'Describe the scenery.'});
    const beforeBoat=await wait(boat.thread);
    const boatStored=async()=>(await read()).threads.find(t=>t.remoteId===boat.thread).messages;
    const originalBoat=await boatStored(),boatTurn=turnOf(beforeBoat.messages,0);
    const renderBoat='Generate an image of a paper boat from @Image-1';
    reply='A paper boat floating on a pond in @Image-1.';
    await page.evaluate(()=>{window.rejectJob=true});
    await cmd({action:'edit',thread:boat.thread,turn:boatTurn,text:renderBoat});
    const failedBoat=await wait(boat.thread);
    assert(failedBoat.error);
    assert.deepEqual(failedBoat.messages,beforeBoat.messages);
    assert.deepEqual(await boatStored(),originalBoat);
    const [attempts,queued]=originalActions;
    assert.deepEqual((await actions()).slice(0,2),[attempts+1,queued]);
    await page.evaluate(()=>{window.rejectJob=false});
    await side.locator('.as-thread').first().click();
    await edit.click();
    await editedInput.fill(renderBoat);
    pendingChat=hold();
    const preparing=page.waitForRequest(r=>r.url().endsWith('/assistant/chat'));
    await button(dialog,'Send edit').click();
    await preparing;
    assert.equal(await feed.locator('.as-assistant').count(),0);
    assert.deepEqual(await boatStored(),originalBoat);
    assert.deepEqual((await actions()).slice(0,2),[attempts+1,queued]);
    pendingChat.release();
    const renderedBoat=await wait(boat.thread);
    assert(!renderedBoat.error);
    assert.deepEqual(renderedBoat.messages.map(m=>m.text),[renderBoat,reply]);
    assert.deepEqual(renderedBoat.messages[0].files,beforeBoat.messages[0].files);
    assert.deepEqual(renderedBoat.messages[1].jobIds,['job-one']);
    assert.equal((await boatStored())[1].job.id,'job-one');
    assert.equal(await feed.locator('.as-render').count(),1);
    assert.deepEqual((await actions()).slice(0,2),[attempts+2,queued+1]);
    assert.deepEqual(await page.evaluate(()=>results.at(-1).tags),['@Image-1']);
    assert.equal(await page.evaluate(()=>results.at(-1).prompt),reply);
    assert.equal(calls.at(-1).attachments[0].name,'Boat.png');
    // Regenerating a successful media edit writes a fresh reply only.
    reply='A different paper boat.';
    await regenerate.click();
    const boatRetry=await wait(boat.thread);
    assert.equal(boatRetry.messages[1].text,reply);
    assert.equal(boatRetry.messages[1].jobIds,undefined);
    assert.deepEqual((await actions()).slice(0,2),[attempts+2,queued+1]);
    // The phone and the desktop share the exact same render pipeline.
    // While the LLM response is in flight, no prompt job may reach the queue.
    for(const [kind,request,caption] of [
      ['image','Make an image of a red umbrella','A crimson umbrella in the rain.'],
      ['video','Generate a video of a boat using Pika H3','The boat follows the current.'],
      ['audio','Make a sound effect of light rain','Soft, steady rain on a window.']
    ]){
      const count=await page.evaluate(()=>results.length);
      pendingChat=hold();reply=caption;
      const waiting=page.waitForRequest(r=>r.url().endsWith('/assistant/chat'));
      const initial=await cmd({action:'send',thread:'',text:request});
      await waiting;
      assert.equal(await page.evaluate(()=>results.length),count);
      const status=await cmd({action:'state',thread:initial.thread});
      assert.equal(status.busy,true);
      assert.match(status.stage,new RegExp('Writing the '+kind));
      assert.equal(calls.at(-1).device,'cpu','explicit CPU stays selected');
      pendingChat.release();pendingChat=null;
      const result=await wait(initial.thread);
      assert.deepEqual(result.messages.at(-1).jobIds,['job-one']);
      assert.equal(result.messages.at(-1).draft.kind,kind);
      assert.equal(await page.evaluate(()=>results.length),count+1);
      const last=await page.evaluate(()=>results.at(-1));
      assert.equal(last.plan.kind,kind);
      assert.equal(last.prompt,caption);
      const n=calls.length;
      await cmd({action:'send',thread:initial.thread,text:'make it'});
      const again=await wait(initial.thread);
      assert.deepEqual(again.messages.at(-1).jobIds,['job-one']);
      assert.equal(calls.length,n,'reuse finished draft without a second LLM pass');
      assert.equal(await page.evaluate(()=>results.length),count+2);
      // A plain edited brief can start a new job. Regenerate on the
      // same explicit command still must not replay that job.
      const editedBrief=request+' at sunset';
      await cmd({action:'edit',thread:initial.thread,text:editedBrief,turn:turnOf(again.messages,0)});
      const editedMedia=await wait(initial.thread);
      assert(!editedMedia.error);
      assert.equal(editedMedia.messages.length,2);
      assert.equal(editedMedia.messages[0].text,editedBrief);
      assert.deepEqual(editedMedia.messages[1].jobIds,['job-one']);
      assert.equal(await page.evaluate(()=>results.length),count+3);
      assert.equal(await page.evaluate(()=>results.at(-1).plan.kind),kind);
      await cmd({action:'regenerate',thread:initial.thread,turn:turnOf(editedMedia.messages,0)});
      assert.equal((await wait(initial.thread)).messages[1].jobIds,undefined);
      assert.equal(await page.evaluate(()=>results.length),count+3);
    }
    assert.deepEqual(errors,[]);
    const record={name:'qwen-edit_00002_.png',library:true,size:68,stamp:'1234567891011121314',type:'image'};
    reply='Balance the colors of @Image-1.';
    const fromLibrary=await cmd({action:'send',thread:'',refs:[record],text:'edit these images using the best and fastest image model with high quality'});
    const out=await wait(fromLibrary.thread);
    assert.equal(out.error,undefined);
    assert.deepEqual(out.messages.at(-1).jobIds,['job-one']);
    assert.deepEqual(await page.evaluate(()=>results.at(-1).tags),['@Image-1']);
    await cmd({action:'send',thread:fromLibrary.thread,text:'Generate selected shots in Director'});
    const review=(await wait(fromLibrary.thread)).messages.at(-1);
    assert.equal(review.target,'director');
    assert.equal(review.review,'selected');
    assert.deepEqual(await page.evaluate(()=>nav),[]);
    // The Library file is the third permanent tag in this existing chat,
    // but only that single image is active for the new frame request.
    reply='Two reference images.';
    const stored=await cmd({action:'send',thread:'',refs:[reference,reference],text:'Describe the images.'});
    assert.equal((await wait(stored.thread)).error,undefined);
    reply='A slow pan across @Image-3.';
    const clip=await cmd({action:'send',thread:stored.thread,refs:[record],
      text:'Make a video from this frame @Image-3 using Pika or HyperFlow at 16:9 and 15s duration'});
    const sent=await wait(clip.thread);
    assert.equal(sent.error,undefined);
    assert.deepEqual(sent.messages.at(-1).jobIds,['job-one']);
    const posted=await page.evaluate(()=>results.at(-1));
    assert.equal(posted.plan.model,'pika');
    assert.equal(posted.plan.mode,'frames');
    assert.equal(posted.plan.seconds,15);
    assert.equal(posted.plan.ratio,'16:9');
    assert.deepEqual(posted.tags,['@Image-3']);
    // Release the suggested image from a different medium on a paired phone.
    reply='[[studio:image]] A still photo of a kite from @Image-1 over @Image-2.';
    await cmd({action:'send',thread:clip.thread,text:'Would this make a good poster with @Image-1 and @Image-2?'});
    const expectedImage=(await wait(clip.thread)).messages.at(-1);
    assert.equal(expectedImage.draft.kind,'image');
    const beforeRelease=calls.length;
    await cmd({action:'send',thread:clip.thread,text:'Ok generate the image please dont ask me to open the draft just generate it'});
    const immediate=(await wait(clip.thread)).messages.at(-1);
    assert.deepEqual(immediate.jobIds,['job-one']);
    assert.equal(await page.evaluate(()=>results.at(-1).plan.kind),'image');
    assert.deepEqual(await page.evaluate(()=>results.at(-1).tags),['@Image-1','@Image-2']);
    assert.equal(calls.length,beforeRelease,'an existing image draft needs no second model response');
    const beforeSwitch=await page.evaluate(()=>results.length);
    for(let i=0;i<4;i++){
      reply='The color stays consistent.';
      await cmd({action:'send',thread:clip.thread,text:'What about the lighting?'});
      await wait(clip.thread);
    }
    reply='Here is the idea.\n**[[studio:image]]** A white sailboat in calm water.';
    await cmd({action:'send',thread:clip.thread,text:'Draft an image prompt for a sailboat'});
    const draftOnly=(await wait(clip.thread)).messages.at(-1);
    assert.equal(draftOnly.draft.kind,'image');
    assert.doesNotMatch(draftOnly.text,/\[\[studio:/);
    assert.equal(await page.evaluate(()=>results.length),beforeSwitch);
    await cmd({action:'send',thread:clip.thread,text:'Come on generate it'});
    assert.deepEqual((await wait(clip.thread)).messages.at(-1).jobIds,['job-one']);
    assert.equal(await page.evaluate(()=>results.at(-1).plan.kind),'image');
    assert.equal(await page.evaluate(()=>results.at(-1).prompt),'A white sailboat in calm water.');
    reply='A new idea.\n[[studio:video]] [[studio:image]] A white sail in bright sunshine.';
    await cmd({action:'send',thread:clip.thread,text:'Ok, now generate another image of the sailboat'});
    const finished=(await wait(clip.thread)).messages.at(-1);
    assert.deepEqual(finished.jobIds,['job-one']);
    assert.equal(finished.draft.kind,'image');
    assert.equal(await page.evaluate(()=>results.length),beforeSwitch+2);
    assert.equal(await page.evaluate(()=>results.at(-1).prompt),'A white sail in bright sunshine.');
    // Reopen a legacy gallery conversation in a fresh browser process context
    // (only project metadata and IndexedDB survive). Later replies still
    // mention the tags, even though these old versions stored no direct refs.
    const legacyId=stored.thread;
    await page.evaluate(({key,id})=>{
      const book=JSON.parse(localStorage.getItem(key));
      const t=book.threads.find(t=>t.remoteId===id);
      t.messages=t.messages.slice(0,4);
      t.messages.push({role:'user',content:'Draft an image prompt using these photos.',refs:[],files:[]},
        {role:'assistant',mode:'prompt',kind:'video',brief:'Generate a video using Pika H3.',
          content:'[[studio:image]] Bright sky with @Image-1 and @image_2.',refs:[]});
      for(let i=0;i<6;i++)t.messages.push({role:'user',content:'Tell me about light.'},
        {role:'assistant',mode:'chat',content:'Diffusion softens the shadows.'});
      delete t.draftTags;delete t.proposalSource;
      localStorage.setItem(key,JSON.stringify(book));
    },{key:storage,id:legacyId});
    await page.reload();await page.evaluate(mount,storage);
    await wait(legacyId);
    const paired=()=>page.evaluate(id=>app.remoteCommand({action:'state',thread:id},async()=>{},'phone-A'),legacyId);
    const reopened=await paired(),legacyDraft=reopened.messages[5].draft;
    assert.equal(legacyDraft.kind,'image');
    assert.equal(legacyDraft.mode,'edit');
    assert.deepEqual(legacyDraft.inputs.map(r=>r.tag),['@Image-1','@Image-2']);
    const handle=legacyDraft.inputs[0].source.savedId;
    assert.match(handle,/^[0-9a-f]{24}$/);
    assert.equal((await paired()).messages[5].draft.inputs[0].source.savedId,handle);
    assert.equal(await page.evaluate(key=>app.lookupPhoneInput(key,'phone-A').file.size>0,handle),true);
    await assert.rejects(page.evaluate(key=>app.lookupPhoneInput(key,'phone-B'),handle));
    assert.equal(await page.evaluate(()=>results.length),0);
    await cmd({action:'send',thread:legacyId,text:'Please generate the earlier image.'});
    const released=await wait(legacyId);
    assert.equal(released.error,undefined);
    assert.deepEqual(released.messages.at(-1).jobIds,['job-one']);
    assert.deepEqual(await page.evaluate(()=>results.at(-1).tags),['@Image-1','@Image-2']);
    assert.equal(await page.evaluate(()=>results.at(-1).plan.kind),'image');
    assert.equal(await page.evaluate(()=>results.at(-1).prompt),'Bright sky with @Image-1 and @image_2.');
    // A previous attempt held only for the missing tag can be retried with
    // a fresh explicit request. Loading the failed reply itself queues nothing.
    await page.evaluate(({key,id})=>{
      const book=JSON.parse(localStorage.getItem(key)),t=book.threads.find(t=>t.remoteId===id);
      const [request,answer]=t.messages.slice(-2);
      request.refs=[];request.files=[];delete answer.refs;delete answer.job;
      answer.held='Add @Image-1 to the draft or remove its tag.';
      localStorage.setItem(key,JSON.stringify(book));
    },{key:storage,id:legacyId});
    await page.reload();await page.evaluate(mount,storage);await wait(legacyId);
    assert.equal((await paired()).messages.at(-1).draft.inputs.length,2);
    await assert.rejects(page.evaluate(key=>app.lookupPhoneInput(key,'phone-A'),handle));
    assert.equal(await page.evaluate(()=>results.length),0);
    await cmd({action:'send',thread:legacyId,text:'Generate it.'});
    const recovered=await wait(legacyId);
    assert.equal(recovered.error,undefined);
    assert.deepEqual(recovered.messages.at(-1).jobIds,['job-one']);
    assert.deepEqual(await page.evaluate(()=>results.at(-1).tags),['@Image-1','@Image-2']);
    assert.equal(await page.evaluate(()=>results.length),1);
    assert.deepEqual(errors,[]);
    // An old mobile conversation can have multiple useful drafts separated
    // by casual chat and a different medium. Only the newest image applies.
    const releaseText='Ok generate the image please dont ask me to open the draft just generate it';
    await page.evaluate(({key,id})=>{
      const book=JSON.parse(localStorage[key]),t=book.threads.find(t=>t.remoteId===id);
      t.messages.push({role:'user',content:'Draft an image of a small ferry using @Image-2.'},
        {role:'assistant',mode:'prompt',kind:'image',content:'A small ferry on the lake in @Image-2.'},
        {role:'user',content:'Draft a video of the view.'},
        {role:'assistant',mode:'prompt',kind:'video',content:'Follow the view along the river.'});
      for(let i=0;i<4;i++)t.messages.push({role:'user',content:'What do you think?'},
        {role:'assistant',mode:'chat',content:'A quiet scene.'});
      localStorage[key]=JSON.stringify(book);
    },{key:storage,id:legacyId});
    await page.reload();await page.evaluate(mount,storage);await wait(legacyId);
    const beforeNew=calls.length;
    await cmd({action:'send',thread:legacyId,text:releaseText});
    const requested=await wait(legacyId);
    assert.deepEqual(requested.messages.at(-1).jobIds,['job-one']);
    assert.equal(calls.length,beforeNew);
    assert.equal(await page.evaluate(()=>results.length),1);
    assert.deepEqual(await page.evaluate(()=>results[0].tags),['@Image-2']);
    assert.equal(await page.evaluate(()=>results[0].plan.kind),'image');
    assert.equal(await page.evaluate(()=>results[0].prompt),'A small ferry on the lake in @Image-2.');
    // With no finished proposal, the assistant writes one and queues it.
    reply='A watercolor of a family of green turtles in clear blue water.';
    const newRequest=await cmd({action:'send',thread:'',text:releaseText});
    const noDraft=await wait(newRequest.thread);
    assert.deepEqual(noDraft.messages.at(-1).jobIds,['job-one']);
    assert.equal(await page.evaluate(()=>results.length),2);
    assert.equal(await page.evaluate(()=>results[1].prompt),reply);
    assert.equal(calls.length,beforeNew+1);
    assert.equal(calls.at(-1).openEnded,true);
    await cmd({action:'send',thread:newRequest.thread,text:releaseText+' but wait until I approve.'});
    assert.equal((await wait(newRequest.thread)).messages.at(-1).jobIds,undefined);
    assert.equal(await page.evaluate(()=>results.length),2);
    // Edit a casual line in an older conversation. The replacement may
    // reuse the preceding image draft, never a draft after the edited line.
    reply='A newer image of a spaceship.';
    await cmd({action:'send',thread:legacyId,text:'Draft an image prompt about a spaceship.'});
    const priorEdit=await wait(legacyId);
    const previousIndex=requested.messages.length-4;
    assert.equal(priorEdit.messages[previousIndex].text,'What do you think?');
    const beforeReuse=calls.length;
    const reuseEdit={action:'edit',thread:legacyId,turn:turnOf(priorEdit.messages,previousIndex),text:releaseText};
    const legacyStored=async()=>(await read()).threads.find(t=>t.remoteId===legacyId).messages;
    const previousStored=await legacyStored();
    await page.evaluate(()=>{window.rejectJob=true});
    await cmd(reuseEdit);
    const failedRelease=await wait(legacyId);
    assert(failedRelease.error);
    assert.deepEqual(failedRelease.messages,priorEdit.messages);
    assert.deepEqual(await legacyStored(),previousStored);
    assert.equal(await page.evaluate(()=>results.length),2);
    await page.evaluate(()=>{window.rejectJob=false});
    await cmd(reuseEdit);
    const editReuse=await wait(legacyId);
    assert(!editReuse.error);
    assert.equal(editReuse.messages.length,previousIndex+2);
    assert.deepEqual(editReuse.messages.at(-1).jobIds,['job-one']);
    assert.equal(calls.length,beforeReuse);
    assert.equal(await page.evaluate(()=>results.length),3);
    assert.deepEqual(await page.evaluate(()=>results.at(-1).tags),['@Image-2']);
    assert.equal(await page.evaluate(()=>results.at(-1).prompt),'A small ferry on the lake in @Image-2.');
    await cmd({...reuseEdit,turn:turnOf(editReuse.messages,previousIndex),text:releaseText+' but wait until I approve.'});
    const heldEdit=await wait(legacyId);
    assert(!heldEdit.error);
    assert.equal(heldEdit.messages.at(-1).jobIds,undefined);
    assert.equal(await page.evaluate(()=>results.length),3);
    // Even a full 80-message chat must keep its complete rollback copy
    // until the new answer is committed and discard exactly the suffix.
    const fullId='full-version-test';
    await page.evaluate(({key,id})=>{
      const book=JSON.parse(localStorage[key]);
      const messages=Array.from({length:40},(_,i)=>[
        {role:'user',content:'A different idea '+i},
        {role:'assistant',content:'Original answer '+i,mode:'chat'}
      ]).flat();
      book.threads.push({messages,remoteId:id});
      localStorage[key]=JSON.stringify(book);
    },{key:storage,id:fullId});
    await page.reload();await page.evaluate(mount,storage);
    const complete=await wait(fullId);
    assert.equal(complete.messages.length,80);
    pendingChat=hold();
    reply='Fresh answer.';
    const replacing=await cmd({action:'edit',thread:fullId,turn:turnOf(complete.messages,6),text:'What is the time?'});
    const prefix=complete.messages.slice(0,6).map(m=>m.text);
    assert.deepEqual(replacing.messages.map(m=>m.text),[...prefix,'What is the time?']);
    assert.equal(replacing.revising,true);
    assert.equal((await read()).threads.find(t=>t.remoteId===fullId).messages.length,80);
    pendingChat.release();
    const savedRevision=await wait(fullId);
    assert.deepEqual(savedRevision.messages.map(m=>m.text),[...prefix,'What is the time?',reply]);
    assert.match(JSON.stringify(calls.at(-1).messages),/Original answer 2/);
    assert.doesNotMatch(JSON.stringify(calls.at(-1).messages),/Original answer 3/);
    await page.reload();await page.evaluate(mount,storage);
    const reopenedRevision=await wait(fullId);
    assert.deepEqual(reopenedRevision.messages.map(m=>m.text),savedRevision.messages.map(m=>m.text));
    assert(!reopenedRevision.messages.some(m=>m.earlier));
    reply='The sun is setting.';
    await cmd({action:'send',thread:fullId,text:'What about the sun?'});
    const newVersion=await wait(fullId);
    assert.equal(newVersion.messages.length,10);
    assert.match(JSON.stringify(calls.at(-1).messages),/Fresh answer/);
    assert.doesNotMatch(JSON.stringify(calls.at(-1).messages),/Original answer 3/);
    // Regenerating the first reply removes every later message.
    reply='Back to an earlier thought.';
    await cmd({action:'regenerate',thread:fullId,turn:turnOf(newVersion.messages,0)});
    const retried=await wait(fullId);
    assert.deepEqual(retried.messages.map(m=>m.text),[prefix[0],reply]);
    assert.doesNotMatch(JSON.stringify(calls.at(-1).messages),/Fresh answer|The sun is setting|Original answer/);
    assert.deepEqual(errors,[]);
    console.log('Remote desktop Chat passed folder isolation, hide, rename, restore, confirmed delete, persistence, model choices, local drafts, files, generation, revocation, edit and regenerate.');
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
