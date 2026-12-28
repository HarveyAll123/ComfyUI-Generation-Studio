// Run with NODE_PATH pointing at playwright-core and Chromium installed.
// All browser requests are intercepted, including uploads, jobs and their results.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');

const web=path.resolve(__dirname,'../local_generation_studio/web');
const origin='https://studio.invalid',folder='H3_Studio';
const sourceNames=['front.png','detail.png'];
const inventory={
  diffusion_models:['minimax_h3_image_pruned_bf16','minimax_h3_fl2va_pruned_bf16','minimax_h3_ref2va_pruned_bf16'],
  loras:['pika_h3_flex_ref2va_v1_bf16','pika_h3_flex_fl2va_v1_bf16'],
  vae:['minimax_h3_image_vae_fp16','minimax_h3_video_vae_int8_convrot','minimax_h3_audio_vae_fp32'],
  text_encoders:['qwen3vl_32b_minimax_h3_bf16','t5gemma_b_b_ul2'],
  checkpoints:['stable_audio_3_medium']
};
const files=name=>(inventory[name]||[]).map(stem=>stem+'.safetensors');
const node=required=>({input:{required}});
const nodes={
  ...Object.fromEntries(('UNETLoader VAELoader VAEDecode SaveImage ConditioningZeroOut MiniMaxH3ImageConditioning '+
    'KSamplerSelect SamplerCustomAdvanced BasicGuider RandomNoise CreateVideo SaveVideo ModelAttentionBackend '+
    'LoraLoaderModelOnly ManualSigmas BasicScheduler MiniMaxH3ReferenceToVideo LoadImage LoadVideo GetVideoComponents '+
    'MiniMaxH3ImageToVideo ImageScale LoadAudio VAEDecodeAudio CLIPTextEncode SaveAudio').split(' ').map(k=>[k,{}])),
  CheckpointLoaderSimple:node({ckpt_name:[files('checkpoints')]}),
  CLIPLoader:node({clip_name:[files('text_encoders')],type:[['stable_audio','minimax']]}),
  EmptyLatentAudio:node({seconds:['FLOAT',{min:1,max:1000}]}),
  KSampler:node({sampler_name:[['lcm']],scheduler:[['simple']]})
};
const stats={system:{ram_total:128*2**30,ram_free:96*2**30},devices:[{
  type:'cuda',name:'Mock GPU',vram_total:32*2**30,vram_free:31*2**30}]};
const model={name:'Test model',id:'fixture',size:1024,disk:1024,vision:true,locations:[
  {uid:'fixture',path:'/fake/test.gguf',name:'test.gguf',source:'Folder'}]};
const stale='Unrelated editor draft';
const video='A slow push-in on the boy from @Image-1, ending on the expression in @Image-2.';
const image='A still life of an amber vase in sunlight.';
const audio='Steady rainfall on a tin roof.';

// Small, in-memory fixtures exercise the browser's real media controls. There
// is no camera, microphone, model or third-party asset involved.
const webm=require('./fixtures/preview-clip.cjs');
function silentWav(){
  const bytes=Buffer.alloc(16044);
  bytes.write('RIFF');bytes.write('WAVEfmt ',8);bytes.write('data',36);
  for(const [at,value] of [[4,16036],[16,16],[24,8000],[28,16000],[40,16000]])bytes.writeUInt32LE(value,at);
  for(const [at,value] of [[20,1],[22,1],[32,2],[34,16]])bytes.writeUInt16LE(value,at);
  return bytes;
}

async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--mute-audio',
    '--disable-sync','--no-first-run']});
  const errors=[],jobs=[],uploads=[],history=new Map(),calls=[],phoneOps=[];
  const sources=new Map(),outputs=new Map(),continuations=[];
  let allowedVisual='',missingVisual=false;
  let reply,rejectNext=false;
  try {
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block',reducedMotion:'reduce',
      viewport:{width:1440,height:920}});
    await ctx.addInitScript(()=>{
      localStorage.setItem('studio1:privacy','true');
      localStorage.setItem('studio.hideAttachments','1');
    });
    await ctx.routeWebSocket('**/*',()=>{});
    await ctx.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      const json=data=>route.fulfill({json:data});
      try{
        assert.equal(url.origin,origin);
        if(req.method()==='POST'){
          if(p==='/api/generation-studio/remote'){
            const {op}=req.postDataJSON();
            phoneOps.push(op);
            assert(['hello','status'].includes(op),'Chat must leave remote access and approval to the user');
            return json({enabled:false,devices:[],interfaces:[],pending:null});
          }
          if(p.endsWith('/assistant/info'))return json({folders:{Folder:['/fake']},runtime:true});
          if(p.endsWith('/assistant/scan'))return json({models:[model],profiles:[],issues:[],runtime:true,
            transcription:true,transcriptionModel:'fixture',classification:true,soloVoice:true});
          if(p.endsWith('/assistant/chat')){
            const body=req.postDataJSON();
            calls.push(body);
            assert.doesNotMatch(JSON.stringify(body.messages),/Unrelated editor draft/);
            return json({reply});
          }
          if(p==='/api/generation-studio/director/frame'){
            assert.equal(req.headers()['x-studio-director'],'1');
            const body=req.postDataJSON();
            assert.equal(body.kind,'video');
            assert.equal(outputs.get(body.filename)?.[0],'video/webm');
            const name='continuation-'+continuations.length+'.png';
            continuations.push({...body,name});
            return json({name,path:folder+'/'+name,type:'image',width:64,height:64});
          }
          if(p==='/api/upload/image'){
            const raw=req.postDataBuffer(),name=/filename="([^"]+)"/.exec(raw.toString('latin1'))?.[1];
            assert(sources.has(name)&&raw.includes(sources.get(name))&&raw.includes(folder),'unexpected reference');
            uploads.push(name);
            return json({name,subfolder:folder,type:'input'});
          }
          if(p==='/api/prompt'){
            const {prompt:graph,prompt_id:id}=req.postDataJSON();
            assert(id&&!history.has(id),'missing or replayed job ID');
            jobs.push(graph);
            if(rejectNext){
              rejectNext=false;
              return route.fulfill({status:400,json:{error:{message:'Fixture rejected this workflow.'}}});
            }
            const [save,key,ext]=graph[92]?[92,'videos','mp4']:graph[9]?[9,'images','png']:[8,'audio','flac'];
            const prefix=path.basename(graph[save].inputs.filename_prefix);
            let n=1,filename;
            do{filename=prefix+'_'+String(n++).padStart(5,'0')+'_.'+ext}while(outputs.has(filename));
            outputs.set(filename,ext==='png'?['image/png',sources.get(sourceNames[0])]:
              ext==='mp4'?['video/webm',webm]:['audio/wav',silentWav()]);
            history.set(id,{status:{completed:true,status_str:'success',messages:[]},
              outputs:{[save]:{[key]:[{filename,subfolder:folder,type:'output'}]}}});
            return json({prompt_id:id});
          }
        }
        if(p==='/api/view'){
          const name=url.searchParams.get('filename');
          if(url.searchParams.get('type')==='input'){
            if(continuations.some(f=>f.name===name)){
              assert.equal(req.method(),'HEAD','the hidden continuation needs only an input existence check');
              return route.fulfill({status:200,contentType:'image/png',body:''});
            }
            assert(uploads.includes(name));
            return route.fulfill({contentType:'image/png',body:req.method()==='HEAD'?'':sources.get(name)});
          }
          assert.equal(url.searchParams.get('type'),'output');
          assert.equal(url.searchParams.get('subfolder'),folder);
          assert(outputs.has(name),'unknown result '+name);
          const [contentType,bytes]=outputs.get(name);
          if(!contentType.startsWith('audio/'))assert.equal(name,allowedVisual,'privacy fetched a hidden result');
          if(missingVisual&&!contentType.startsWith('audio/'))return route.fulfill({status:404,body:''});
          const range=req.headers().range?.match(/^bytes=(\d+)-(\d*)$/);
          const start=Number(range?.[1]||0),end=Math.min(Number(range?.[2]||bytes.length-1),bytes.length-1);
          const headers={'accept-ranges':'bytes','cache-control':'no-store'};
          if(range)headers['content-range']='bytes '+start+'-'+end+'/'+bytes.length;
          return route.fulfill({status:range?206:200,contentType,headers,body:bytes.subarray(start,end+1)});
        }
        assert.equal(req.method(),'GET','unexpected write to '+p);
        if(p.startsWith('/api/models/'))return json(files(p.split('/').at(-1)));
        if(p==='/api/object_info')return json(nodes);
        if(p==='/api/system_stats')return json(stats);
        if(p==='/api/features')return json({max_upload_size:104857600});
        if(p==='/api/generation-studio/capabilities')return json({});
        if(p==='/api/generation-studio/creations')return json({items:[],total:0});
        if(p==='/api/generation-studio/remote')return json({enabled:false,devices:[],hosts:[],pending:null});
        if(p==='/api/queue')return json({queue_pending:[],queue_running:[]});
        if(p==='/api/jobs')return json({jobs:[],pagination:{total:0}});
        if(p.startsWith('/api/history/')){
          const id=p.split('/').at(-1);
          return json(history.has(id)?{[id]:history.get(id)}:{});
        }
        if(p==='/remote.mjs'){
          // Expose the actual workspace consumer to this isolated mock only.
          const src=require('node:fs').readFileSync(path.join(web,'remote.mjs'),'utf8');
          return route.fulfill({contentType:'text/javascript',body:src.replace('function mountRemote(root,api){',
            'function mountRemote(root,api){window.testWorkspace=api;')});
        }
        if(p.startsWith('/fonts/')||p==='/favicon.ico')return route.fulfill({status:204,body:''});
        assert.match(p,/^\/(?:[\w-]+\.(?:mjs|html|css|svg)|art\/[\w-]+\.svg|graphs\/[\w-]+\.json)$/);
        return route.fulfill({path:path.join(web,p.slice(1)),...(p.endsWith('.mjs')?{contentType:'text/javascript'}:{})});
      }catch(e){errors.push(e.message);return route.abort()}
    });

    const page=await ctx.newPage();
    page.setDefaultTimeout(6500);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',async d=>{errors.push('Unexpected confirmation '+d.message());await d.dismiss()});
    const chat=page.locator('#assistantPanel');
    const click=name=>chat.getByRole('button',{name,exact:true}).first().click();
    const ready=()=>page.waitForFunction(()=>document.documentElement.dataset.studioReady==='true');
    const send=async(question,answer)=>{
      reply=answer;
      await chat.getByLabel('Creative brief').fill(question);
      await click('Send');
    };
    const result=chat.locator('.as-render').first();
    const resultButton=name=>result.getByRole('button',{name,exact:true});
    const covered=async()=>{
      await resultButton('Show').waitFor();
      assert.equal(await result.locator('img,video').count(),0,'hidden results have no visual player');
      allowedVisual='';
    };
    const lastName=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('studio1:results'))[0].file.filename);
    const decodedImage=async()=>{
      const img=result.locator('img');
      await img.waitFor();
      await img.scrollIntoViewIfNeeded();
      await page.waitForFunction(()=>document.querySelector('.as-render img')?.naturalWidth===64);
    };
    const canPlay=async kind=>{
      const player=result.locator(kind);
      await player.waitFor();
      assert(await player.evaluate(el=>el.controls&&!el.autoplay&&el.paused),'expected paused, user-controlled '+kind);
      await player.evaluate(async el=>{
        await el.play();
        if(el.paused)throw Error('Playback did not start');
        el.pause();
      });
      assert.equal(await player.evaluate(el=>el.paused),true);
    };
    const completed=async(kind,count,visible=false,editorPrompt=stale)=>{
      try {
        await page.waitForFunction(({kind,count})=>{
          const recent=JSON.parse(localStorage.getItem('studio1:results')||'[]');
          return recent.length>=count&&recent[0].kind===kind;
        },{kind,count});
      }catch(e){
        console.error({kind,jobs:jobs.length,uploads,errors,chat:(await chat.innerText()).slice(-650),
          work:await page.evaluate(()=>localStorage.getItem('studio1:work')?.slice(0,180))});
        throw e;
      }
      await chat.locator('.as-render').getByRole('button',{name:'Open result'}).first().waitFor();
      // On webviews with no native bridge the completion card must leave Send accessible.
      const card=page.locator('.readyCard');
      if(await card.isVisible()){
        const box=await card.boundingBox();
        const send=await chat.getByRole('button',{name:'Send',exact:true}).boundingBox();
        assert(box.y+box.height<send.y,'notification obscures Send');
      }
      assert.equal(jobs.length,count,'one submission per request');
      if(!visible)assert.equal(await chat.locator('.as-render img, .as-render video, .as-sample').count(),0);
      assert(await chat.isVisible());
      assert.equal(await page.inputValue('#prompt'),editorPrompt);
      assert.deepEqual(errors,[]);
      return page.evaluate(()=>JSON.parse(localStorage.getItem('studio1:results'))[0].recipe);
    };
    await page.goto(origin+'/index.html?desktop=1');
    await ready();
    await page.fill('#prompt',stale);
    await page.click('[data-space=assistant]');
    await click('Language models');
    await click('Scan installed models');
    await chat.locator('.as-inspector select').filter({has:page.locator('option[value="fixture"]')}).selectOption('fixture');
    await click('Done');

    // The user asked for advice or a prompt only. Even a model-generated marker cannot authorize a render.
    await send('How does a video prompt work?','[[studio:video]] A drone rises above a forest.');
    await chat.getByText('A drone rises above a forest.',{exact:true}).first().waitFor();
    await send('Write a video prompt for a snowy hill.','Snow settles on a hillside.');
    await chat.getByText('Snow settles on a hillside.',{exact:true}).first().waitFor();
    assert.deepEqual(jobs,[]);
    assert.deepEqual(uploads,[]);
    await click('New chat');

    // Solid colors make each upload identifiable without borrowing any personal files.
    const pixels=await page.evaluate(()=>['#124','#fc4'].map(color=>{
      const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;
      const c=canvas.getContext('2d');c.fillStyle=color;c.fillRect(0,0,64,64);
      return canvas.toDataURL().split(',')[1];
    }));
    sourceNames.forEach((name,i)=>sources.set(name,Buffer.from(pixels[i],'base64')));
    await chat.locator('.as-composer input[type=file]').setInputFiles(
      [...sources].map(([name,buffer])=>({name,buffer,mimeType:'image/png'})));
    assert.equal(await chat.locator('.as-sample').count(),0);
    await page.click('#privacy');
    assert.equal(await page.getAttribute('#privacy','aria-pressed'),'false');
    const previews=chat.locator('.as-upload img');
    await previews.nth(1).waitFor();
    assert.equal(await previews.count(),2);
    const menu=page.locator('#chatMentions');
    await click('@');
    await menu.locator('.mentionOption img').nth(1).waitFor();
    const option=menu.locator('.mentionOption').nth(1);
    await option.hover();
    await page.locator('.as-tag-hover img').waitFor();
    assert.equal(await page.locator('.as-tag-name').innerText(),sourceNames[1]);
    assert.equal(await option.getAttribute('tabindex'),'-1');
    await page.keyboard.press('Escape');
    await chat.getByLabel('Creative brief').fill('');
    await page.click('#privacy');
    assert.equal(await page.getAttribute('#privacy','aria-pressed'),'true');
    assert.equal(await chat.locator('.as-sample').count(),0);
    assert.deepEqual(await chat.locator('.as-upload .as-filename:visible').allTextContents(),sourceNames);
    const composer=chat.getByLabel('Creative brief');
    await composer.fill('Use ');
    await click('@');
    assert.equal(await menu.locator('[role=option]').count(),2);
    assert.equal(await menu.locator('img,video').count(),0);
    await composer.press('ArrowDown');
    await composer.press('Enter');
    assert.equal(await composer.inputValue(),'Use @Image-2 ');
    assert.equal(calls.length,2,'selecting a tag by keyboard cannot send Chat');
    await composer.evaluate(el=>{
      const data=new DataTransfer();
      data.setData('text/plain','@image_1 @Video-1 @Audio2');
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    });
    assert.equal(await composer.inputValue(),'Use @Image-2 @Image-1 @Video-1 @Audio-2');
    await composer.fill('Use @image_1 and @Video-1 together.');
    for(const [label,category] of [['@image_1','matched'],['@Video-1','missing']]){
      const tag=chat.locator('.as-chat-highlights mark.'+category+'-mention');
      assert(await tag.isVisible(),label+' must be highlighted');
      assert.equal(await tag.innerText(),label);
      const [r,g,b]=await tag.evaluate(mark=>getComputedStyle(mark).color.match(/\d+/g).map(Number));
      assert(category==='matched'?g>r&&g>b:r>g&&r>b,label+' highlight color');
    }
    await composer.fill('');
    assert.equal(await chat.locator('.as-chat-highlights mark:visible').count(),0);
    await send('Generate a video using @Video-1.','Should not ask the model for a missing file.');
    await chat.locator('.as-foot.as-warning').filter({hasText:/@Video-1/}).waitFor();
    assert.equal(calls.length,2);
    assert.equal(uploads.length,0);
    assert.equal(jobs.length,0);
    await send('generate a video with this boy 15s using pika h3',video);
    const recipe=await completed('video',1);
    assert.deepEqual(calls.at(-1).attachments.map(a=>a.images.length),[1,1]);
    assert.equal(calls.at(-1).transcribe,false);
    assert.equal(calls.at(-1).device,'auto','new setups allow GPU offload');
    assert.equal(recipe.model,'pika');
    assert.match(await chat.locator('.as-render').innerText(),/Pika H3 Flex.*Omni.*15s/);
    assert.deepEqual(await chat.locator('.as-assistant .as-content mark.matched-mention').allTextContents(),['@Image-1','@Image-2']);
    assert.equal(recipe.mode,'omni');
    assert.equal(recipe.settings.seconds,15);
    assert.equal(recipe.prompt,video);
    assert.deepEqual(recipe.refs.map(r=>r.name),sourceNames);
    assert.deepEqual([...uploads].sort(),[...sourceNames].sort());
    const graph=jobs[0],inputs=graph[136].inputs;
    assert.equal(graph[136].class_type,'MiniMaxH3ReferenceToVideo');
    assert.equal(graph[145].inputs.lora_name,'pika_h3_flex_ref2va_v1_bf16.safetensors');
    assert.equal(graph[92].inputs.filename_prefix,'H3_Studio/pika-omni');
    assert.equal(inputs.length,362,'H3 time compression requires 17n+5 frames at 24 fps');
    assert.equal(inputs.prompt,video.replace('@Image-1','<Picture 1>').replace('@Image-2','<Picture 2>'));
    sourceNames.forEach((name,i)=>{
      const [id]=inputs['ref_images.ref_image_'+i];
      assert.equal(graph[id].class_type,'LoadImage');
      assert.equal(graph[id].inputs.image,folder+'/'+name);
    });
    // Revealing just one private card never disables Privacy for the app.
    await covered();
    allowedVisual=await lastName();
    await resultButton('Show').click();
    await canPlay('video');
    assert.equal(await page.getAttribute('#privacy','aria-pressed'),'true');
    await resultButton('Hide').click();
    await covered();
    allowedVisual=await lastName();
    await resultButton('Show').click();
    await result.locator('video').waitFor();
    await page.keyboard.press('Escape');
    await covered();
    allowedVisual=await lastName();
    await resultButton('Show').click();
    await result.locator('video').waitFor();
    await resultButton('Open result').click();
    await page.locator('#reveal').waitFor();
    assert.equal(await page.locator('#coverTitle').innerText(),'Video ready');
    assert.equal(await page.locator('#visual img, #visual video').count(),0);
    await page.click('[data-space=assistant]');
    await covered();
    await composer.fill('Generate a video from @image1 and @Image_2');
    await click('Remove front.png');
    assert.equal(await composer.inputValue(),'Generate a video from @image1 and @Image_2');
    assert.equal(await chat.locator('.as-chat-highlights mark.missing-mention').count(),0);
    assert.deepEqual(await chat.locator('.as-chat-highlights mark.matched-mention').allTextContents(),['@image1','@Image_2']);
    await click('New chat');
    await page.click('#privacy');
    allowedVisual='h3-text_00001_.png';
    await send('**Generate an image** of an amber vase.',image);
    const still=await completed('image',2,true);
    await page.locator('.readyCard img[src^="data:image/jpeg"]').waitFor();
    await page.click('#privacy');
    assert.equal(still.mode,'text');
    assert.equal(jobs[1][32].inputs.prompt,image);
    assert.equal(jobs[1][9].inputs.filename_prefix,'H3_Studio/h3-text');
    await covered();
    allowedVisual=await lastName();
    await resultButton('Show').click();
    await decodedImage();
    await resultButton('Hide').click();
    await covered();
    allowedVisual=await lastName();
    await page.click('#privacy');
    await decodedImage();
    await page.click('#privacy');
    await covered();
    await click('New chat');
    await send('Generate a 7 second sound effect of rain.',audio);
    const sound=await completed('audio',3);
    assert.equal(sound.model,'stable-audio-3');
    await canPlay('audio');
    assert.equal(await resultButton('Show').count(),0,'audio does not need a privacy gate');
    assert.equal(jobs[2][3].inputs.text,audio);
    assert.equal(jobs[2][5].inputs.seconds,7);
    assert.equal(uploads.length,2);
    assert.equal(calls.length,5);

    // Requests for review take precedence. The next instruction dispatches exactly
    // that held prompt without spending another turn on a new model completion.
    await click('New chat');
    const held='A misty city skyline at dawn.';
    await send('Generate a video of a city 12s using Pika H3, but show me the prompt first.',held);
    await chat.getByText(held,{exact:true}).first().waitFor();
    assert.equal(jobs.length,3);
    assert.equal(calls.length,6);
    const refined='A pale dawn breaks over a misty city.';
    await send('Refine it with softer light.','[[title:City at first light]]\n**'+refined+'**');
    await chat.getByText(refined,{exact:true}).first().waitFor();
    await chat.locator('.as-thread').filter({hasText:'City at first light'}).first().waitFor();
    assert(!((await chat.innerText()).includes('[[title:')));
    assert.equal(jobs.length,3,'refinement must not submit a render');
    assert.equal(calls.length,7);
    await send('generate it now','Unexpected second model reply.');
    const resumed=await completed('video',4);
    assert.equal(calls.length,7,'releasing the held prompt should not call the model');
    assert.equal(resumed.model,'pika');
    assert.equal(resumed.settings.seconds,12);
    assert.equal(jobs[3][136].inputs.prompt,refined);
    assert.equal(jobs[3][136].inputs.length,294);
    assert.equal(jobs[3][92].inputs.filename_prefix,'H3_Studio/pika-text');
    await covered();
    allowedVisual=await lastName();
    await page.click('#privacy');
    await canPlay('video');
    await page.click('#privacy');
    await covered();

    await click('New chat');
    await send('Generate an image.','Which subject should I show?');
    await chat.locator('.as-warning').filter({hasText:/clarification/i}).waitFor();
    assert.equal(jobs.length,4,'a clarification question cannot become a prompt');

    // ComfyUI rejections should be visible without leaving Chat, and never retried automatically.
    await click('New chat');
    rejectNext=true;
    await send('Generate an image of a starry sky.','A field of stars at night.');
    await chat.locator('.as-render').filter({hasText:/failed/i}).first().waitFor();
    await page.locator('.readyCard.failed .readyMark svg').first().waitFor();
    assert.equal(await page.locator('.readyCard.failed img').count(),0);
    assert.equal(jobs.length,5);
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('base64,')),false);
    await page.reload();await ready();await page.click('[data-space=assistant]');
    await chat.locator('.as-new:enabled').waitFor();
    // A restored card needs only the saved output, never the original inputs.
    await chat.locator('.as-thread').filter({hasText:/amber vase/i}).click();
    await covered();
    allowedVisual='h3-text_00001_.png';
    missingVisual=true;
    await resultButton('Show').click();
    await result.locator('img').scrollIntoViewIfNeeded();
    await result.locator('.as-output-error').waitFor();
    await resultButton('Hide').click();
    await covered();
    assert.equal(await result.locator('.as-output-error').count(),0);
    missingVisual=false;
    allowedVisual='h3-text_00001_.png';
    await resultButton('Show').click();
    await decodedImage();
    assert.equal(await result.getByRole('link',{name:'Download'}).getAttribute('download'),allowedVisual);
    await resultButton('Hide').click();
    await covered();
    await chat.locator('.as-thread').filter({hasText:/sound effect/i}).click();
    await canPlay('audio');
    assert.equal(jobs.length,5,'reopening a chat must never replay a render');

    // Creative advice, planning and revision stay in Chat even when a request
    // includes a render verb.
    await click('New chat');
    const before=calls.length;
    for(const [request,response] of [
      ['Help me make a video of a train.','Where should the train arrive?'],
      ['Plan an image of a station.','Start with the platform in the foreground.'],
      ['Refine this audio prompt: generate a train whistle.','A distant train whistle in the mountains.']
    ]){
      await composer.fill(request);
      assert.match(await chat.locator('.as-foot').innerText(),/Chat only/);
      await send(request,response);
      await chat.getByText(response,{exact:true}).first().waitFor();
      assert.equal(await chat.locator('.as-render').count(),0);
      assert.equal(await page.locator('.readyCard.failed').count(),0);
      assert.equal(jobs.length,5);
    }
    assert.equal(calls.length,before+3);
    assert.match(JSON.stringify(calls[before].messages),/creative collaborator/);

    // Help replies stay in Chat. An explicit workspace request opens Phone
    // without enabling remote access, issuing an invitation or granting trust.
    await send('How do I connect my phone?','');
    await chat.getByText(/Approve only if the six digits match/).first().waitFor();
    await chat.getByRole('button',{name:'Open Phone'}).waitFor();
    assert.deepEqual(phoneOps,[]);
    await send('Connect my phone','');
    const phone=page.locator('#remotePanel');
    await phone.getByText('No trusted phones yet.').waitFor();
    assert.equal(await phone.locator('[data-sr=state]').innerText(),'Off');
    assert.deepEqual(phoneOps,['hello']);
    await page.click('[data-space=assistant]');
    await send('Open video','');
    await page.locator('header [data-kind=video][aria-pressed=true]').waitFor();
    await page.click('[data-space=assistant]');
    assert.equal(calls.length,before+3,'local workspace commands need no model');

    // Only an explicit Director request changes the project. Re-sending a
    // saved storyboard must never duplicate shots or bypass the review.
    const project=()=>page.evaluate(()=>{
      const book=JSON.parse(localStorage.getItem('studio1:director-v1'));
      return book.projects.find(p=>p.id===book.current);
    });
    const scene={title:'Arrival',prompt:'A train arrives at the platform.',kind:'video',seconds:5,transition:'cut'};
    await click('New chat');
    await send('Plan a storyboard about a train.',JSON.stringify([scene]));
    await chat.getByRole('button',{name:'Review scenes'}).waitFor();
    assert.equal((await project()).scenes.length,0,'a storyboard draft should stay in Chat');
    await send('Send this storyboard to Director','');
    await chat.getByText(/Added 1 shot/).first().waitFor();
    const first=await project();
    assert.deepEqual(first.scenes.map(s=>s.prompt),[scene.prompt]);
    await send('Send this storyboard to Director','');
    await chat.getByText(/already in Director/).first().waitFor();
    assert.deepEqual(await project(),first);
    await click('Open Director');
    await page.locator('#directorPanel').getByText('Arrival',{exact:true}).first().waitFor();
    await page.click('[data-space=assistant]');
    await click('New chat');
    const next={...scene,title:'Departure',prompt:'The train leaves at dusk.'};
    await send('Create a storyboard in Director about a departing train.',JSON.stringify([next]));
    await chat.locator('.as-status').filter({hasText:'Added 1 shot'}).waitFor();
    const created=await project();
    assert.deepEqual(created.scenes.map(s=>s.prompt),[scene.prompt,next.prompt]);
    await send('Send this storyboard to Director','');
    await chat.getByText(/already in Director/).first().waitFor();
    assert.deepEqual(await project(),created);
    await send('Director status','');
    await chat.getByText(/0 of 2 shots ready/).first().waitFor();
    await send('Generate project','');
    const review=page.locator('.dr-review[open]');
    await review.getByRole('button',{name:'Approve & queue'}).waitFor();
    assert.match(await review.innerText(),/A train arrives at the platform/);
    await review.getByRole('button',{name:'Back'}).click();
    assert.deepEqual(await project(),created);
    assert.equal(calls.length,before+5,'only writing the storyboards should use the model');
    assert.equal(jobs.length,5,'no submissions without project approval');
    assert.deepEqual(phoneOps,['hello']);
    await require('./clipboard-offline.cjs')(page);
    assert.deepEqual(errors,[]);

    // Start a clean, isolated session. Speed up the mock queue and Director
    // timers without making the hidden editor fetch a single video frame.
    allowedVisual='';jobs.length=0;calls.length=0;uploads.length=0;
    outputs.clear();history.clear();
    await page.evaluate(()=>localStorage.clear());
    await page.addInitScript(()=>{
      const epoch=Date.now(),start=performance.now();
      Date.now=()=>epoch+Math.floor((performance.now()-start)*20);
      const interval=window.setInterval.bind(window);
      window.setInterval=(fn,ms,...args)=>interval(fn,[1000,1300].includes(ms)?75:ms,...args);
      window.alertCount=0;
      window.Audio=class{async play(){window.alertCount++}};
    });
    await page.reload();await ready();
    await page.click('header [data-kind=video]');
    await page.selectOption('#model','h3');
    await page.click('[data-space=assistant]');
    await click('Language models');await click('Scan installed models');
    await chat.locator('.as-inspector select').filter({has:page.locator('option[value="fixture"]')}).selectOption('fixture');
    await click('Done');
    const sequence=async(count,total)=>{
      try{
        await page.waitForFunction(count=>{
          const book=JSON.parse(localStorage.getItem('studio1:director-v1'));
          const current=book.projects.find(p=>p.id===book.current);
          return !current.plan?.length&&document.querySelectorAll('#assistantPanel .as-render[data-status=completed]').length===count;
        },count,{timeout:15000});
      }catch(e){
        console.error({jobs:jobs.length,errors,chat:(await chat.innerText()).slice(-620),plan:(await project()).plan?.[0]?.i});
        throw e;
      }
      const saved=(await project()).scenes.at(-1);
      assert.equal(saved.seconds,total);
      assert.equal(saved.parts.length,count);
      assert.equal(new Set(saved.parts.map(p=>p.file.filename)).size,count);
      assert.equal(await chat.locator('.as-render img, .as-render video').count(),0);
      assert.equal(await page.locator('#visual img,#visual video,.readyCard img').count(),0);
      assert.equal(await page.getAttribute('#privacy','aria-pressed'),'true');
      assert.deepEqual(errors,[]);
      return saved;
    };
    const shots=['A train leaves the canyon.','The train crosses a river.','It reaches the station.'];
    await send('Make a 31 second video of a train using Pika H3',shots.join('\n\n'));
    const train=await sequence(3,31);
    assert.equal(train.model,'pika');
    assert.equal(await page.evaluate(()=>window.alertCount),1,'one completion alert for the entire video');
    assert.deepEqual(train.parts.map(p=>p.length),[15,11,5]);
    assert.equal(jobs.length,3);
    assert.deepEqual(jobs.map(g=>g[136].inputs.prompt),shots);
    assert.deepEqual(jobs.map(g=>g[136].inputs.length),[362,277,124]);
    assert.deepEqual(continuations.map(f=>[f.filename,f.end]),train.parts.slice(0,2).map(p=>[p.file.filename,p.length]));
    for(const [i,g] of jobs.entries()){
      assert.equal(g[145].inputs.lora_name,'pika_h3_flex_fl2va_v1_bf16.safetensors');
      assert.equal(g[136].class_type,'MiniMaxH3ImageToVideo');
      if(!i){assert.equal(g[136].inputs.first_frame,undefined);continue}
      const scaled=g[g[136].inputs.first_frame[0]];
      assert.equal(scaled.class_type,'ImageScale');
      assert.equal(g[scaled.inputs.image[0]].inputs.image,folder+'/'+continuations[i-1].name);
    }
    await click('New chat');
    const rain=['Light rain on the leaves.','The rain gradually fades.'];
    await send('Make 170 seconds of audio of gentle rain',rain.join('\n\n'));
    const weather=await sequence(2,170);
    assert.equal(weather.model,'stable-audio-3');
    assert.equal(await page.evaluate(()=>window.alertCount),2,'one more alert for the entire audio sequence');
    assert.equal(jobs.length,5);
    assert.deepEqual(jobs.slice(3).map(g=>g[3].inputs.text),rain);
    assert.deepEqual(jobs.slice(3).map(g=>g[5].inputs.seconds),[150,20]);
    assert.equal(continuations.length,2,'audio segments must never extract picture frames');
    assert.equal(await chat.locator('.as-render audio').count(),2);

    // An explicit draft retains its own model even when an unrelated model
    // is open in the editor and the generated prose omits every model name.
    await click('New chat');
    const trainPrompt='A steam train emerges from a misty valley.';
    await send('Make a video prompt of a train using Pika H3, 12s',trainPrompt);
    await click('Review video prompt');
    assert.equal(await chat.getByLabel('Draft model',{exact:true}).inputValue(),'pika');
    assert.equal(await page.inputValue('#model'),'h3');
    await click('Open draft');
    await page.locator('header [data-kind=video][aria-pressed=true]').waitFor();
    assert.equal(await page.inputValue('#model'),'pika');
    assert.equal(await page.inputValue('#duration'),'12');
    assert.equal(await page.inputValue('#prompt'),trainPrompt);
    assert.equal(jobs.length,5,'a draft must never auto-submit');
    assert.equal(calls.length,3,'one assistant reply per user request');
    await page.click('[data-space=assistant]');
    await click('New chat');
    await send('Make a draft for a 31 second video of the coast using Pika H3','Waves break on the sand.');
    await click('Review video prompt');
    await click('Open draft');
    await page.locator('#directorPanel .dr-split').filter({hasText:'15s + 11s + 5s'}).waitFor();
    const pending=await project();
    assert.equal(pending.scenes.at(-1).model,'pika');
    assert.equal(pending.scenes.at(-1).seconds,31);
    assert.equal(pending.plan?.length||0,0);
    assert.equal(jobs.length,5,'opening a long draft must also wait for generation approval');
    await page.click('[data-space=assistant]');
    await click('New chat');
    await chat.locator('.as-composer input[type=file]').setInputFiles([
      {name:'silent.webm',mimeType:'video/webm',buffer:webm},
      {name:'track.wav',mimeType:'audio/wav',buffer:silentWav()}]);
    assert.equal(await chat.locator('.as-attachments input[type=checkbox],.as-attachments select').count(),0);
    await send('Hi','Hi there!');
    await chat.getByText('Hi there!',{exact:true}).waitFor();
    const media=calls.at(-1);
    assert.deepEqual(media.attachments.map(a=>a.images.length),[3,0]);
    assert.match(media.attachments[1].audio,/^data:audio\/wav;base64,/);
    assert(media.transcribe&&media.classify&&media.soloVoice);
    assert.equal(media.attachments[0].audio,undefined);
    assert.match(await chat.locator('.as-assistant').last().textContent(),/No readable audio/);
    assert.equal(jobs.length,5,'attachments alone do not authorize generation');
    assert.deepEqual(errors,[]);
    await click('New chat');
    await send('Draft a vertical 12s video of a lantern with Pika H3','A lantern moves across the water.');
    await chat.getByText('A lantern moves across the water.',{exact:true}).first().waitFor();
    assert.equal(jobs.length,5);
    reply='A lantern turns slowly above a pond.';
    await composer.fill('Make it using MiniMax H3');
    await composer.press('Enter');
    const changed=await completed('video',6,false,trainPrompt);
    assert.equal(changed.model,'h3');
    assert.equal(changed.settings.seconds,12);
    assert.equal(changed.settings.ratio,'9:16');
    assert.equal(changed.prompt,reply);
    const written=calls.length;
    await composer.fill('Generate');
    await composer.press('Enter');
    assert.equal((await completed('video',7,false,trainPrompt)).prompt,reply);
    assert.equal(calls.length,written);
    await click('New chat');
    const request='generate an image using minimax h3 image, with ratio 16:9 ratio, at max resolution of the model';
    await send(request,image);
    const wide=await completed('image',8,false,trainPrompt);
    assert.equal(wide.model,'h3');
    assert.equal(wide.settings.pixels,4096);
    assert.equal(wide.settings.ratio,'16:9');
    assert.equal(calls.at(-1).openEnded,true);
    const freshBrief='Draft a vertical 8s video of a red boat using Pika H3';
    await composer.fill(freshBrief);
    if(await page.locator('.dismissReady').isVisible())await page.click('.dismissReady');
    await click('Draft');
    assert.equal(await chat.locator('.as-draft').inputValue(),freshBrief);
    assert.equal(await chat.getByLabel('Draft model',{exact:true}).inputValue(),'pika');
    await click('Done');
    assert.equal(await composer.inputValue(),freshBrief);
    await click('New chat');
    await chat.locator('.as-composer input[type=file]').setInputFiles(
      [...sources].map(([name,buffer])=>({name,buffer,mimeType:'image/png'})));
    await send('edit these images using the best and fastest image model with high quality',
      'Relight @Image-1 with the color palette of @Image-2.');
    const edited=await completed('image',9,false,trainPrompt);
    assert.equal(edited.mode,'edit');
    assert.equal(edited.refs.length,2);
    // Keep both images in conversation memory without attaching them again.
    await chat.locator('.as-composer').getByRole('button',{name:'Clear',exact:true}).click();
    await click('New chat');
    await send("Don't generate it, just draft a 9s video of the coast using Pika H3",'The camera follows the waves.');
    await chat.getByText('The camera follows the waves.',{exact:true}).first().waitFor();
    assert.equal(jobs.length,9);
    assert.deepEqual(errors,[]);
    const libraryClip='from-library.flac';
    const libraryImage='qwen-edit_00002_.png';
    sources.set(libraryImage,sources.get(sourceNames[0]));
    outputs.set(libraryImage,['image/png',sources.get(libraryImage)]);
    outputs.set(libraryClip,['audio/wav',silentWav()]);
    await page.route('**/generation-studio/creations*',route=>route.fulfill({json:{total:2,
      items:[{kind:'audio',subfolder:folder,filename:libraryClip,modified:Date.now()},
        {kind:'image',subfolder:folder,filename:libraryImage,modified:Date.now()}]}}));
    await page.route('**/generation-studio/library-metadata*',route=>route.fulfill({json:{}}));
    await page.click('header [data-kind=image]');
    // The user is about to reveal the entire Library. Keep the earlier
    // one-file privacy checks in place until this explicit action.
    await page.route('**/api/view?*',route=>{
      const entry=outputs.get(new URL(route.request().url()).searchParams.get('filename'));
      if(!entry||entry[0].startsWith('audio/'))return route.fallback();
      return route.fulfill({contentType:entry[0],body:entry[1]});
    });
    if(await page.locator('.dismissReady').isVisible())await page.click('.dismissReady');
    if(await page.getAttribute('#toggleShelf','aria-expanded')==='false')await page.click('#toggleShelf');
    if(!await page.locator('#gallery').isVisible())await page.click('#recent');
    await page.click('#gallery');
    await page.click('[data-filter=audio]');
    await page.locator('#galleryGrid .soundCard[title*="from-library"]').click();
    await page.click('#au-chat');
    await page.locator('#libraryChat [aria-label="Hidden conversations"]').click();
    assert.equal(await page.locator('#libraryChat .pickNew').isVisible(),false);
    await page.locator('#libraryChat [aria-label="Back to conversations"]').click();
    await page.click('#libraryChat .pickNew');
    await chat.getByText(libraryClip,{exact:true}).first().waitFor();
    assert.equal(await composer.inputValue(),'');
    assert.equal(jobs.length,9,'Library attachments must wait for an explicit message');
    assert.deepEqual(errors,[]);
    await page.click('header [data-kind=image]');
    await page.click('#gallery');
    await page.click('[data-filter=image]');
    await page.locator('#galleryGrid .creation[title*="qwen-edit_00002_"]').click();
    await page.click('#actions .sendToChat');
    // An unsent Library attachment stays in the composer outside history.
    assert.equal(await page.locator('#libraryChat .pickChat').filter({hasText:'New chat'}).count(),0);
    await page.locator('#libraryChat .pickChat').nth(1).click();
    await chat.getByText(libraryImage,{exact:true}).first().waitFor();
    assert.equal(jobs.length,9);
    const unchanged=await page.inputValue('#prompt');
    await send('Make a video from this frame @Image-3 ('+libraryImage+') using Pika or HyperFlow at 16:9 and 15s duration','The camera moves toward @Image-3.');
    const transferred=await completed('video',10,false,unchanged);
    assert.equal(transferred.model,'pika');
    assert.equal(transferred.mode,'frames');
    assert.equal(transferred.settings.seconds,15);
    assert.equal(transferred.settings.ratio,'16:9');
    assert.equal(uploads.at(-1),libraryImage);
    await click('New chat');
    // The earlier, unsent audio attachment is restored to this composer.
    await chat.getByText(libraryClip,{exact:true}).first().waitFor();
    await chat.locator('.as-composer').getByRole('button',{name:'Clear',exact:true}).click();
    await chat.locator('.as-composer input[type=file]').setInputFiles(
      sourceNames.map(name=>({name,buffer:sources.get(name),mimeType:'image/png'})));
    if(await page.locator('.dismissReady').isVisible())await page.click('.dismissReady');
    await composer.fill('Use @Image-1 as the first frame for a video with Pika H3');
    await click('Draft');
    const destination=chat.getByLabel('Draft destination',{exact:true});
    assert.equal(await destination.inputValue(),'video-frames');
    assert.equal(await chat.getByLabel('Draft model',{exact:true}).inputValue(),'pika');
    await chat.locator('.as-draft').fill('Edit @Image-1 using MiniMax H3 Image');
    assert.equal(await destination.inputValue(),'image');
    assert.match(await chat.locator('.as-draft-files').innerText(),/@Image-1.*\n@Image-2/);
    await click('Open draft');
    await page.locator('header [data-kind=image][aria-pressed=true]').waitFor();
    assert.equal(await page.inputValue('#model'),'h3');
    assert.equal(jobs.length,10);
    assert.deepEqual(errors,[]);
    // A saved phone-style turn can predate per-message IDs. With an empty
    // composer, restore the two labelled files in order, even if the response
    // only describes the scene and the last active editor was Image.
    await page.click('[data-space=assistant]');
    const legacy='A balloon drifts across the mountains.';
    await send('Draft a 12s video with Pika H3 using these as first and last frames.',legacy);
    await chat.getByText(legacy,{exact:true}).first().waitFor();
    await page.evaluate(legacy=>{
      const key=Object.keys(localStorage).find(k=>k.startsWith('studio.assistant.v1.project.')&&
        JSON.parse(localStorage[k]).threads.some(t=>t.messages.at(-1)?.content===legacy));
      const book=JSON.parse(localStorage[key]),thread=book.threads[book.selected];
      const [request,response]=thread.messages.slice(-2);
      if(request.files.length!==2)throw Error('Expected two saved image labels.');
      delete request.refs;delete response.refs;delete response.brief;delete thread.draftTags;
      localStorage[key]=JSON.stringify(book);
    },legacy);
    await page.reload();await ready();await page.click('[data-space=assistant]');
    await chat.locator('.as-new:enabled').waitFor();
    assert.equal(await chat.locator('.as-upload').count(),0);
    await click('Draft');
    await chat.getByRole('button',{name:'Open draft',exact:true}).and(chat.locator('button:enabled')).waitFor();
    assert.equal(await destination.inputValue(),'video-frames');
    assert.equal(await chat.getByLabel('Draft model',{exact:true}).inputValue(),'pika');
    assert.match(await chat.locator('.as-draft-files').innerText(),/@Image-1.*front.png\n@Image-2.*detail.png/);
    await click('Open draft');
    await page.locator('header [data-kind=video][aria-pressed=true]').waitFor();
    assert.deepEqual(await page.locator('#media .attachment-name').allTextContents(),sourceNames);
    assert.equal(await page.inputValue('#model'),'pika');
    assert.equal(await page.inputValue('#duration'),'12');
    assert.equal(await page.inputValue('#prompt'),legacy);
    assert.equal(jobs.length,10,'draft restoration cannot submit a job');
    const originalCount=uploads.length;
    const prepared=await page.evaluate(async()=>{
      const api=window.testWorkspace;
      const phone='test-phone',verify=async()=>{};
      const chat=await api.phoneCommand('chat',{action:'state'},verify,phone);
      const draft=chat.messages.at(-1).draft;
      if(!draft.inputs.every(r=>r.source?.savedId))throw Error('Reloaded Chat sources unavailable.');
      const refs=[];
      for(const {source} of draft.inputs){
        const {type}=await api.phoneCommand('attachSaved',{id:source.savedId},verify,phone);
        refs.push({type,savedId:source.savedId});
      }
      await api.submit({kind:draft.kind,model:draft.model,mode:draft.mode,prompt:draft.prompt||chat.messages.at(-1).text,
        refs,ratio:'auto',seconds:12},'phone:legacy',verify,phone);
      return {kind:draft.kind,model:draft.model,mode:draft.mode};
    });
    assert.deepEqual(prepared,{kind:'video',model:'pika',mode:'frames'});
    assert.deepEqual(uploads.slice(originalCount),sourceNames);
    for(let i=0;i<80&&jobs.length===10;i++)await page.waitForTimeout(50);
    assert.equal(jobs.length,11,'one mocked phone submission should reach the ComfyUI graph');
    const loads=Object.values(jobs.at(-1)).filter(n=>n.class_type==='LoadImage').map(n=>n.inputs.image);
    assert.deepEqual(loads,sourceNames.map(name=>folder+'/'+name));
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('studio1:results')||'[]').length>=11);
    // Simulate a historic image proposal following a video in this thread.
    // Exercise the Send button and actual desktop compiler, with no real jobs.
    await page.evaluate(()=>{
      const key=Object.keys(localStorage).find(k=>k.startsWith('studio.assistant.v1.project.')&&
        JSON.parse(localStorage[k]).threads.some(t=>t.savedFiles?.length));
      const book=JSON.parse(localStorage[key]),t=book.threads[book.selected];
      const refs=t.savedFiles;
      if(refs.length!==2)throw Error('Expected two saved gallery files.');
      t.messages.push({role:'user',content:'Could this be a still image?',refs,files:refs.map(x=>x.tag+' · '+x.name)},
        {role:'assistant',mode:'chat',content:'[[studio:image]] A blue kite from @Image-1 over the field in @Image-2.',refs});
      localStorage[key]=JSON.stringify(book);
    });
    await page.reload();await ready();await page.click('[data-space=assistant]');
    await chat.locator('.as-new:enabled').waitFor();
    await chat.getByRole('button',{name:'Review image prompt',exact:true}).last().waitFor();
    const callsAtRelease=calls.length;
    const skipDraft='Ok generate the image please dont ask me to open the draft just generate it';
    await composer.fill(skipDraft);
    await chat.locator('.as-will-render').waitFor();
    await composer.press('Enter');
    for(let i=0;i<110&&jobs.length===11;i++)await page.waitForTimeout(50);
    assert.equal(calls.length,callsAtRelease,'a finished image prompt can be released directly');
    assert.equal(jobs.length,12,'one render for a repeated command in the same message');
    assert(jobs.at(-1)[9],'the new job saves an image, not another video');
    assert.deepEqual(uploads.slice(-2),sourceNames);
    const afterJob=count=>page.waitForFunction(count=>JSON.parse(localStorage.getItem('studio1:results')||'[]').length>=count,count);
    await afterJob(12);
    // An old thread can have several image proposals, a previous video
    // and dozens of ordinary messages. Release just the latest matching
    // proposal with its own files from the phone, even after a reload.
    const photo='A bright yellow kite from @Image-1.';
    await page.evaluate(photo=>{
      const key=Object.keys(localStorage).find(k=>k.startsWith('studio.assistant.v1.project.')&&
        JSON.parse(localStorage[k]).threads.some(t=>t.savedFiles?.length));
      const book=JSON.parse(localStorage[key]),t=book.threads[book.selected];
      const refs=t.savedFiles.slice(0,1);
      t.messages.push({role:'user',content:'Draft a still image with MiniMax H3 Image and @Image-1.',refs},
        {role:'assistant',mode:'prompt',kind:'image',content:photo,refs});
      for(let i=0;i<10;i++)t.messages.push({role:'user',content:'How did you light it?'},
        {role:'assistant',mode:'chat',content:'With indirect sunlight.'});
      t.messages.push({role:'user',content:'How can I see that?'},
        {role:'assistant',mode:'chat',content:'Open Draft at the top of Chat.'});
      localStorage[key]=JSON.stringify(book);
    },photo);
    await page.reload();await ready();await page.click('[data-space=assistant]');
    await chat.locator('.as-new:enabled').waitFor();
    const uploadCount=uploads.length;
    await page.evaluate(async text=>{
      const cmd=body=>window.testWorkspace.phoneCommand('chat',body,async()=>{},'test-phone');
      const {thread}=await cmd({action:'state'});
      await cmd({action:'send',thread,text});
    },skipDraft);
    await afterJob(13);
    assert.equal(calls.length,callsAtRelease);
    assert.equal(jobs.length,13);
    assert(jobs.at(-1)[9]);
    assert.deepEqual(uploads.slice(uploadCount),sourceNames.slice(0,1));
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage['studio1:results'])[0].recipe.prompt),photo);
    // A legacy conversation with no reusable draft needs fresh planning
    // followed by one submission. It must not send the navigation advice.
    await click('New chat');
    await send('Where do I find Draft?','Open Draft at the top of the conversation.');
    await chat.getByText('Open Draft at the top of the conversation.',{exact:true}).first().waitFor();
    reply='A sunset above a quiet lake.';
    await composer.fill(skipDraft);
    await chat.locator('.as-will-render').waitFor();
    await composer.press('Enter');
    await afterJob(14);
    assert.equal(calls.length,callsAtRelease+2);
    assert.equal(calls.at(-1).openEnded,true);
    assert.equal(jobs.length,14);
    assert.equal(jobs.at(-1)[32].inputs.prompt,reply);
    // An edit authorizes only the new request. Retrying its text response
    // cannot launch a second media job or remove a file from the Library.
    const dialog=chat.locator('dialog.as-revise[open]');
    await chat.getByRole('button',{name:'Edit',exact:true}).last().click();
    await dialog.getByRole('textbox',{name:'Edit message'}).fill('Generate an image of a mountain trail.');
    reply='A mountain trail at sunrise.';
    await dialog.getByRole('button',{name:'Send edit',exact:true}).click();
    await afterJob(15);
    assert.equal(jobs.length,15);
    assert.equal(jobs.at(-1)[32].inputs.prompt,reply);
    await chat.getByText(reply,{exact:true}).first().waitFor();
    await chat.getByRole('button',{name:'Regenerate reply',exact:true}).last().click();
    reply='An alpine path at dawn.';
    await dialog.getByRole('button',{name:'Regenerate',exact:true}).click();
    await chat.getByText(reply,{exact:true}).first().waitFor();
    assert.equal(calls.length,callsAtRelease+4);
    assert.equal(jobs.length,15,'a text-only retry cannot replay a media job');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage['studio1:results']).length),15);
    // The latest matching brief can be many turns outside the LLM's
    // context window and have an untyped reply giving navigation advice.
    await page.evaluate(()=>{
      const key=Object.keys(localStorage).find(k=>k.startsWith('studio.assistant.v1.project.')&&
        JSON.parse(localStorage[k]).threads.some(t=>t.savedFiles?.length));
      const book=JSON.parse(localStorage[key]),t=book.threads[book.selected];
      t.messages.push({role:'user',content:'Draft an image prompt of a cherry tree using MiniMax H3 Image.'},
        {role:'assistant',mode:'chat',content:'Open Draft to see the suggestion.'});
      for(let i=0;i<8;i++)t.messages.push({role:'user',content:'What is a gobo?'},
        {role:'assistant',mode:'chat',content:'It shapes light.'});
      localStorage[key]=JSON.stringify(book);
    });
    await page.reload();await ready();await page.click('[data-space=assistant]');
    await chat.locator('.as-new:enabled').waitFor();
    await send(skipDraft,'A cherry tree in blossom.');
    await afterJob(16);
    assert.equal(calls.length,callsAtRelease+5);
    assert.match(JSON.stringify(calls.at(-1).messages),/cherry tree/);
    assert.equal(jobs.length,16);
    assert.equal(jobs.at(-1)[32].inputs.prompt,'A cherry tree in blossom.');
    // Exercise the full queue path. A model can describe a short beat
    // without changing the requested clip length or latent frame count.
    const verifyVideo=async(count,model,seconds,frames)=>{
      await afterJob(count);
      assert.equal(jobs.length,count);
      const graph=jobs.at(-1);
      const recipe=await page.evaluate(()=>JSON.parse(localStorage['studio1:results'])[0].recipe);
      assert.equal(recipe.settings.seconds,seconds);
      assert.equal(graph[136].inputs.length,frames);
      assert.equal(recipe.model,model);
      assert.equal(graph[92].inputs.filename_prefix,'H3_Studio/'+model+'-text');
      if(model==='hyperflow'){
        assert.equal(graph[127].class_type,'HyperFlowLoader');
        assert.equal(graph[124].class_type,'HyperFlowSigmas');
        assert.equal(graph[124].inputs.steps,6);
      }
    };
    await click('New chat');
    // With no Flash weights available, Studio should pick the compatible
    // fast Pika model for this request and keep it through the follow-up.
    await send('Generate a video of a corridor for 5s.','Lights flicker in an empty corridor.');
    await verifyVideo(17,'pika',5,124);
    await send('Make it 15s','The camera glides down the corridor. At 5s the lights flicker.');
    await verifyVideo(18,'pika',15,362);

    // A legacy reply may have copied its brief from a previous 5s request.
    // Releasing it on the phone should respect the original 15s request.
    const projectKey=await page.evaluate(()=>Object.keys(localStorage).find(k=>
      k.startsWith('studio.assistant.v1.project.')&&JSON.parse(localStorage[k]).threads.some(t=>t.savedFiles?.length)));
    const phoneChat=data=>page.evaluate(data=>
      window.testWorkspace.phoneCommand('chat',data,async()=>{},'test-phone'),data);
    const phoneState=()=>phoneChat({action:'state'});
    const reloadChat=async()=>{
      await page.reload();await ready();await page.click('[data-space=assistant]');
      await chat.locator('.as-new:enabled').waitFor();
    };
    await page.evaluate(key=>{
      const book=JSON.parse(localStorage[key]),t=book.threads[book.selected];
      t.messages.push({role:'user',content:'Draft a 15s video of a hallway using Pika H3 Flex.'},
        {role:'assistant',mode:'prompt',kind:'video',brief:'Draft a 5s video of a hallway using Pika H3 Flex.',
          content:'A lamp slowly lights up at the end of a painted hallway.'});
      localStorage[key]=JSON.stringify(book);
    },projectKey);
    // Add a simulated Flash installation to the inventory for this reload.
    inventory.diffusion_models.push('minimax_h3_fl2va_hyperflow_flash_14b-int8_convrot');
    nodes.HyperFlowLoader=node({unet_name:[files('diffusion_models')]});
    nodes.HyperFlowSigmas={};
    await reloadChat();
    const older=await phoneState(),phoneDraft=older.messages.at(-1).draft;
    await phoneChat({action:'send',thread:older.thread,text:'Generate it now.'});
    await verifyVideo(19,'pika',15,362);
    assert.equal(phoneDraft.settings.seconds,15);
    assert.equal(phoneDraft.model,'pika');
    await click('New chat');
    const corridor='The first 5 seconds show the corridor. A lamp glows in the distance.';
    await send('Generate a video 15s','[[Corridor Scene Video]]\n'+corridor);
    await verifyVideo(20,'hyperflow',15,362);
    assert.equal(jobs.at(-1)[136].inputs.prompt,corridor);
    assert.doesNotMatch(await chat.locator('.as-feed').innerText(),/\[\[Corridor Scene Video\]\]/);
    await send('Generate a video of a river using MiniMax H3 - 15s. At 5s a boat appears.',
      'A paper boat drifts with the current.');
    await verifyVideo(21,'h3',15,362);
    // Refining the subject doesn't shorten the requested shot. The model's
    // rewritten description does not mention any duration or model.
    await click('New chat');
    const darkHall='A long hallway leads to a dark oak door.';
    const brightHall='Soft sunlight fills the hallway and falls across the oak door.';
    await send('Draft a 15s video of a corridor.',darkHall);
    await chat.getByText(darkHall,{exact:true}).waitFor();
    await send('Keep the hallway brighter',brightHall);
    await chat.getByText(brightHall,{exact:true}).waitFor();
    assert.equal(jobs.length,21,'draft-only refinements cannot queue the video');
    assert.equal((await phoneState()).messages.at(-1).draft.settings.seconds,15,'the revised draft should retain 15s on mobile');
    await send('Generate it',brightHall);
    await verifyVideo(22,'hyperflow',15,362);
    assert.equal(jobs.at(-1)[136].inputs.prompt,brightHall);

    // Older clients saved the refinement with no duration. Reload a copy
    // without the later job so only the initial user request can supply it.
    await page.evaluate(key=>{
      const book=JSON.parse(localStorage[key]),t=book.threads[book.selected];
      t.messages=t.messages.slice(0,4);
      t.messages[3].brief=t.messages[2].content;
      delete t.brief;
      localStorage[key]=JSON.stringify(book);
    },projectKey);
    await reloadChat();
    const recovered=await phoneState();
    assert.equal(recovered.messages.at(-1).draft.settings.seconds,15,'the old draft should recover its first request');
    await phoneChat({action:'send',thread:recovered.thread,text:'Generate it'});
    await verifyVideo(23,'hyperflow',15,362);
    assert.equal(jobs.at(-1)[136].inputs.prompt,brightHall);

    // A request to choose for speed and quality should compare compatible
    // models first, before any model call, submission or new conversation.
    await click('New chat');
    const compare='Generate a 15s video using the high quality and fast video model available';
    const choice=page.locator('dialog.as-video-choice[open]');
    const beforeChoice=calls.length,priorChats=(await phoneState()).threads.length;
    await send(compare,'Light sweeps through a glass gallery.');
    await choice.waitFor();
    assert.match(await choice.innerText(),/Pika H3 Flex/);
    assert.match(await choice.innerText(),/HyperFlow H3 Flash/);
    assert.equal(calls.length,beforeChoice);
    assert.equal(jobs.length,23);
    await choice.locator('[data-video-cancel]').click();
    await choice.waitFor({state:'hidden'});
    assert.equal(await composer.inputValue(),compare);
    assert.equal((await phoneState()).threads.length,priorChats);
    assert.equal(calls.length,beforeChoice);
    assert.equal(jobs.length,23);
    await click('Send');
    await choice.locator('[data-video-model=pika]').click();
    await verifyVideo(24,'pika',15,362);
    assert.equal(calls.length,beforeChoice+1);
    assert.equal(jobs.at(-1)[136].inputs.prompt,reply);

    // The remote receives the same decision without opening a desktop
    // dialog. The selection is scoped to this one pending send.
    const phoneRequest={action:'send',thread:'',text:compare};
    reply='The sun rises over a row of glasshouses.';
    const {videoChoice}=await phoneChat(phoneRequest);
    assert(videoChoice?.token);
    for(const id of ['hyperflow','pika']){
      const option=videoChoice.options.find(x=>x.id===id);
      assert(option?.name?.trim()&&option?.description?.trim(),'each model needs a label and a comparison');
    }
    assert.equal(await choice.count(),0);
    assert.equal((await phoneState()).threads.length,priorChats+1);
    assert.equal(calls.length,beforeChoice+1);
    assert.equal(jobs.length,24);
    const selectedVideo={...phoneRequest,model:'video:'+videoChoice.token+':hyperflow'};
    const accepted=await phoneChat(selectedVideo);
    assert(!accepted.videoChoice&&!accepted.error);
    await verifyVideo(25,'hyperflow',15,362);
    assert.equal(jobs.at(-1)[136].inputs.prompt,reply);
    assert.equal(calls.length,beforeChoice+2);
    const repeated=await phoneChat(selectedVideo).catch(e=>({error:e.message}));
    assert(repeated.error||repeated.videoChoice,'a used selection must not submit another job');
    assert.equal((await phoneState()).threads.length,priorChats+2);
    assert.equal(calls.length,beforeChoice+2);
    assert.equal(jobs.length,25);
    assert.deepEqual(errors,[]);
    console.log('Offline generation passed. Pika Omni, playback, privacy, restored results, drafts, failures, advice, Phone, Director, clipboard, 31s video continuation, 170s audio, 15s follow-ups and desktop/remote video model choices.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
