// Run with NODE_PATH pointing to playwright-core. Only in-memory local files.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const web=path.resolve(__dirname,'../local_generation_studio/web');
const html='<!doctype html><meta charset="utf-8">'+
  ['assistant','chat-hover','attachment-privacy'].map(name=>'<link rel="stylesheet" href="/'+name+'.css">').join('')+
  '<style>*{box-sizing:border-box}#assistantPanel{display:block!important;padding:8px}'+
  '.as-chat-input textarea{width:100%;height:66px;resize:none}.as-rich{width:120px}</style>'+
  '<section id="assistantPanel"><div class="as-rich"><mark class="matched-mention">@image_3</mark></div>'+
  '<button class="as-ok">@Video1</button><span class="as-ok">@Audio-1</span>'+
  '<span class="as-missing">@Image-2</span><textarea></textarea></section>'+
  '<main id="creator" hidden><div id="media"></div><div class="promptbox"><textarea id="prompt"></textarea></div>'+
  '<div id="tags"><button title="Insert @Image-1">@Image-1</button><button>@Video-1</button><button>@Audio-1</button></div></main>';

async function main(){
  const browser=await chromium.launch({headless:true,args:['--mute-audio','--disable-gpu','--disable-background-networking']});
  try{
    const errors=[],context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:360,height:480}});
    await context.route('**/*',route=>{
      const {origin,pathname:p}=new URL(route.request().url());
      if(origin==='https://offline.invalid'){
        if(p==='/')return route.fulfill({body:html,contentType:'text/html'});
        if(/^\/[\w-]+\.(mjs|css)$/.test(p))return route.fulfill({path:path.join(web,p.slice(1)),
          contentType:p.endsWith('mjs')?'text/javascript':'text/css'});
        if(p==='/favicon.ico')return route.fulfill({status:204});
      }
      errors.push(p);return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(3000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto('https://offline.invalid/');
    await page.evaluate(async()=>{
      const {installTagHover}=await import('/chat-hover.mjs');
      const {highlightChat}=await import('/chat-highlight.mjs');
      const c=document.createElement('canvas');
      const png=await new Promise(resolve=>c.toBlob(resolve));
      const files=[
        {tag:'@Image-3',name:'still.png',type:'image',file:new File([png],'still.png',{type:'image/png'})},
        {tag:'@Video-1',name:'clip.webm',type:'video',file:new File([],'clip.webm',{type:'video/webm'})},
        {tag:'@Audio-1',name:'rain.wav',type:'audio',file:new File([],'rain.wav',{type:'audio/wav'})}
      ];
      window.files=files;
      const input=document.querySelector('textarea');
      input.value='line 1\nline 2\nline 3\nline 4\n@image3';
      highlightChat(input,files);
      input.scrollTop=input.scrollHeight;
      const create=URL.createObjectURL.bind(URL),release=URL.revokeObjectURL.bind(URL);
      window.urls=0;window.freed=0;window.privateMode=false;
      URL.createObjectURL=file=>{urls++;return create(file)};
      URL.revokeObjectURL=url=>{freed++;release(url)};
      window.controller=installTagHover(document.querySelector('section'),
        tag=>files.find(item=>item.tag===tag),()=>privateMode);
    });
    const tip=page.getByRole('tooltip');
    const name=tip.locator('.as-tag-name');
    const mark=page.locator('.as-rich mark');
    const chip=page.locator('button.as-ok');
    await mark.hover();
    await tip.locator('img').waitFor();
    assert.equal(await name.innerText(),'still.png');
    const box=await tip.boundingBox();
    assert(box.x>=0&&box.y>=0&&box.x+box.width<=360&&box.y+box.height<=480);
    await page.mouse.move(320,420);
    await tip.waitFor({state:'detached'});
    await chip.focus();
    assert.equal(await name.innerText(),'clip.webm');
    assert(await tip.locator('video').evaluate(el=>el.muted&&el.playsInline&&!el.controls));
    await page.keyboard.press('Escape');
    await tip.waitFor({state:'detached'});
    await page.locator('span.as-ok').focus();
    assert.equal(await name.innerText(),'rain.wav');
    assert.equal(await tip.locator('audio,img,video').count(),0);
    await page.locator('.as-missing').hover();
    await tip.waitFor({state:'detached'});
    const hit=await page.locator('.as-chat-highlights mark').boundingBox();
    await page.mouse.move(hit.x+3,hit.y+7);
    await tip.locator('img').waitFor();
    assert.equal(await name.innerText(),'still.png');
    const before=await page.evaluate(()=>{
      privateMode=true;
      window.dispatchEvent(new Event('studio-privacy'));
      return urls;
    });
    await tip.waitFor({state:'detached'});
    await mark.hover();
    assert.equal(await name.innerText(),'still.png');
    assert.equal(await tip.locator('img,video').count(),0);
    await chip.hover();
    await page.waitForFunction(()=>document.querySelector('.as-tag-name')?.textContent==='clip.webm');
    assert.equal(await tip.locator('img,video').count(),0);
    assert.deepEqual(await page.evaluate(()=>[urls,freed]),[before,before]);
    await page.evaluate(()=>document.querySelector('button').remove());
    await tip.waitFor({state:'detached'});
    // Let the pointer leave the reflowed row before testing keyboard focus.
    // A delayed pointerout from that row would dismiss the newly focused tip.
    await page.mouse.move(320,420);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await mark.focus();
    await tip.waitFor();
    await page.evaluate(()=>controller.destroy());
    await tip.waitFor({state:'detached'});
    // The editor uses a separate highlight layer and hides attachments independently.
    await page.evaluate(async()=>{
      const {installEditorTagHover}=await import('/chat-hover.mjs');
      const {syncMentionHighlights}=await import('/mentions.mjs');
      const root=document.querySelector('main');
      privateMode=false;
      document.querySelector('section').hidden=true;root.hidden=false;
      const state=window.editor={mode:'edit',model:'h3',refs:[files[0]]};
      const prompt=document.getElementById('prompt');
      prompt.value='@image1 as the source';
      syncMentionHighlights(state);
      window.editorHover=installEditorTagHover(root,()=>state,()=>privateMode);
    });
    const editorImage=page.locator('#tags button').first();
    await editorImage.hover();
    await tip.locator('img').waitFor();
    assert.equal(await name.innerText(),'still.png');
    assert.equal(await editorImage.getAttribute('title'),null);
    await page.evaluate(()=>document.querySelector('#media').classList.add('attachments-private'));
    await tip.waitFor({state:'detached'});
    assert.equal(await editorImage.getAttribute('title'),'Insert @Image-1');
    const point=await page.locator('#mentionHighlights mark').boundingBox();
    await page.mouse.move(point.x+6,point.y+6);
    assert.equal(await name.innerText(),'still.png');
    assert.equal(await tip.locator('img,video').count(),0);
    await page.evaluate(async()=>{
      const {syncMentionHighlights}=await import('/mentions.mjs');
      document.querySelector('#media').classList.remove('attachments-private');
      editor.mode='omni';
      editor.refs.push({...files[1],sound:true});
      document.querySelector('#prompt').value='@video_1';
      syncMentionHighlights(editor);
    });
    const videoPoint=await page.locator('#mentionHighlights mark').boundingBox();
    await page.mouse.move(videoPoint.x+4,videoPoint.y+5);
    await tip.locator('video').waitFor();
    assert.equal(await name.innerText(),'clip.webm');
    await page.locator('#tags button').last().focus();
    assert.equal(await name.innerText(),'clip.webm');
    assert.equal(await tip.locator('img,video,audio').count(),0,'A video soundtrack alias has no visual preview');
    await page.evaluate(async()=>{
      const {syncMentionHighlights}=await import('/mentions.mjs');
      Object.assign(editor,{mode:'frames',refs:[],first:files[0]});
      document.querySelector('#prompt').value='@image_1 @image_2';
      syncMentionHighlights(editor);
    });
    await editorImage.focus();
    await tip.locator('img').waitFor();
    assert.equal(await name.innerText(),'still.png');
    assert.equal(await page.locator('#mentionHighlights mark.missing-mention').innerText(),'@image_2');
    await page.evaluate(()=>editorHover.destroy());
    const allReleased=await page.evaluate(()=>urls===freed);
    assert(allReleased);
    assert.deepEqual(errors,[]);
    console.log('Offline tag previews passed. Typed, sent and focused references, privacy, cleanup, scrolled composer, image editor and video editor.');
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
