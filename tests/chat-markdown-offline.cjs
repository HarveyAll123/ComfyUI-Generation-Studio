// Exercise the two Chat renderers without a running server, models or clipboard access.
// Run with node tests/chat-markdown-offline.cjs. Set STUDIO_WEBKIT=1 for WebKit.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium,webkit}=require('playwright-core');
const dir=path.resolve(__dirname,'../local_generation_studio/web');
const origin='https://offline.invalid';

const prose='**Draft** for @Image-1, with `inline code` and <img src="https://outside.invalid/x">.';
const blocks=[
  ['md','Markdown','# One\n\n  - **bold** and @Image-1  \n    - \tmore'],
  ['markdown','Markdown','  # Two\n\n\n@Image-2 -- *literal*\n'],
  ['text','Text','    A line with spaces  \n\tindented line'],
  ['plaintext','Text','A long line '+'.'.repeat(180)],
  ['js','js','  const path = "/one";\n  const id = "@Image-3";'],
  ['','Code','<script>window.executed=true</script>\n<img src="https://outside.invalid/y">']
];
const example=blocks.map(([lang,,body],i)=>{
  const fence=i===1?'~~~':'```';
  return fence+lang+'\n'+body+'\n'+fence;
}).join('\n\nThen\n\n');

async function check(browser,phone){
  // WebKit blocks navigation before interception in offline mode. Never allow
  // a network request through the route handler on either engine.
  const ctx=await browser.newContext({offline:browser.browserType()!==webkit,serviceWorkers:'block',
    isMobile:phone,hasTouch:phone,viewport:{width:phone?320:800,height:680},reducedMotion:'reduce'});
  const errors=[];
  try{
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url()),name=url.pathname;
      if(url.origin===origin){
        if(name==='/')return route.fulfill({contentType:'text/html',body:
          '<meta name="viewport" content="width=device-width">'+(phone
            ?'<link rel="stylesheet" href="/remote.css"><body class="sr-mobile"><main class="sr-shell"><section data-page="chat"></section></main>'
            :'<link rel="stylesheet" href="/assistant.css"><main id="assistantPanel"><section></section></main>')});
        if(/^\/[a-z-]+\.(?:mjs|css)$/.test(name))return route.fulfill({
          path:path.join(dir,name),contentType:name.endsWith('.css')?'text/css':'text/javascript'});
        if(name==='/favicon.ico')return route.abort();
      }
      errors.push('Unexpected request for '+url.href);
      return route.abort();
    });
    const page=await ctx.newPage();
    page.setDefaultTimeout(4000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin);
    await page.evaluate(async({phone,prose,example})=>{
      window.copied=[];
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
        writeText:async text=>{copied.push(text)}
      }});
      const host=document.querySelector('section');
      if(!phone){
        const {richText}=await import('/chat-format.mjs');
        host.append(richText(prose,[{tag:'@Image-1'}]),richText(example));
        return;
      }
      const {mountPhoneChat}=await import('/phone-chat.mjs');
      const {mountPhoneControls}=await import('/phone-controls.mjs');
      const chat=mountPhoneChat(host,{
        mentions:mountPhoneControls(document.body,{}).mentions,privacy:()=>true,
        notify(message){window.notice=message},
        async call(request){
          if(request.action!=='state')throw Error('Unexpected action '+request.action);
          return {thread:'test',threads:[{id:'test',title:'Copy'}],model:'one',modelName:'One',
            models:[{id:'one',name:'One'}],tags:['@Image-1'],reservedTags:['@Image-1'],
            messages:[{role:'user',text:prose},{role:'assistant',text:example}]};
        }
      });
      await chat.refresh();
    },{phone,prose,example});
    const bodies=page.locator('section .as-rich');
    assert.equal(await bodies.count(),2,JSON.stringify(errors));
    const ordinary=bodies.first();
    assert.equal(await ordinary.locator('pre,.as-code-bar,button').count(),0);
    assert.equal(await ordinary.locator('strong').textContent(),'Draft');
    assert.equal(await ordinary.locator('code').textContent(),'inline code');
    assert.equal(await bodies.locator('img,script,a').count(),0);
    assert.equal(await page.evaluate(()=>window.executed),undefined);
    const cards=bodies.last().locator('.as-code-card');
    assert.equal(await cards.count(),blocks.length);
    for(const [index,[,label,body]] of blocks.entries()){
      const card=cards.nth(index);
      assert.equal(await card.locator('.as-code-bar>span').textContent(),label);
      assert.equal(await card.locator('pre').textContent(),body);
      assert.equal(await card.locator('pre *').count(),0);
      const button=card.getByRole('button',{name:'Copy '+label,exact:true});
      if(phone){
        const rect=await button.boundingBox();
        assert.ok(rect.width>=40&&rect.height>=40&&rect.x>=0&&rect.x+rect.width<=320);
        await button.tap();
      }else await button.click();
      assert.equal(await card.getByRole('status').textContent(),'Copied');
    }
    assert.deepEqual(await page.evaluate(()=>copied),blocks.map(row=>row[2]));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.ok(await cards.evaluateAll(list=>list.every(el=>el.scrollWidth<=el.clientWidth+1)));
    if(phone){
      await page.getByRole('article',{name:'Studio'}).getByRole('button',{name:'Copy message'}).tap();
      assert.equal(await page.evaluate(()=>copied.at(-1)),example);
    }
    // Embedded views may offer only the legacy copy command. Observe its
    // source selection in the isolated page. Never touch the OS clipboard.
    const before=await page.locator('textarea').count();
    await page.evaluate(()=>{
      Object.defineProperty(navigator,'clipboard',{value:undefined});
      document.execCommand=command=>{
        const field=document.activeElement;
        if(command!=='copy'||field.localName!=='textarea')return false;
        copied.push(field.value.slice(field.selectionStart,field.selectionEnd));
        return true;
      };
    });
    const fallback=cards.first().getByRole('button',{name:'Copy Markdown'});
    if(phone)await fallback.tap();else await fallback.click();
    assert.equal(await page.evaluate(()=>copied.at(-1)),blocks[0][2]);
    assert.equal(await page.locator('textarea').count(),before);
    await page.evaluate(()=>{document.execCommand=()=>false});
    const denied=cards.last().getByRole('button',{name:'Copy Code'});
    if(phone)await denied.tap();else await denied.click();
    assert.equal(await cards.last().getByRole('status').textContent(),'Select and copy');
    assert.equal(await page.evaluate(()=>getSelection().toString()),blocks.at(-1)[2]);
    assert.equal(await page.evaluate(()=>copied.at(-1)),blocks[0][2]);
    assert.deepEqual(errors,[]);
  }finally{await ctx.close()}
}

async function main(){
  const engine=process.env.STUDIO_WEBKIT==='1'?webkit:chromium;
  const browser=await engine.launch({headless:true,args:engine===chromium?
    ['--disable-gpu','--disable-background-networking','--disable-sync']:[]});
  try{
    await check(browser,false);
    await check(browser,true);
    console.log(engine.name()+' passed desktop and mobile Markdown rendering, copy and fallback tests.');
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
