// Offline Chromium integration of the actual companion script and mobile UI.
// This exercises the JavaScript side. It does not start Studio or a mobile OS.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const dir=path.resolve(__dirname,'../../../local_generation_studio');
const html=fs.readFileSync(path.join(dir,'remote.py'),'utf8').split('PAGE = """')[1].split('"""')[0]
  .replace('<head>','<head><script src="/android-bridge.js"></script>');
const policy=fs.readFileSync(path.join(__dirname,'../src/MainActivity.java'),'utf8')
  .split('headers.put("Content-Security-Policy","')[1].split('"')[0];
async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--disable-sync','--no-first-run']});
  try{
    const context=await browser.newContext({offline:true,serviceWorkers:'block',viewport:{width:360,height:740},hasTouch:true,isMobile:true});
    const errors=[],unexpected=[];
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.host!=='offline.invalid'){unexpected.push(url.host);return route.abort()}
      if(url.pathname==='/')return route.fulfill({body:html,contentType:'text/html',headers:{'Content-Security-Policy':policy}});
      if(url.pathname==='/android-bridge.js')return route.fulfill({path:path.join(__dirname,'../assets/bridge.js'),contentType:'application/javascript'});
      if(['/remote.mjs','/remote.css'].includes(url.pathname))return route.fulfill({
        path:path.join(dir,'web',url.pathname),contentType:url.pathname.endsWith('mjs')?'text/javascript':'text/css'});
      if(!['/manifest.webmanifest','/favicon.ico'].includes(url.pathname))unexpected.push(url.pathname);
      return route.abort();
    });
    const page=await context.newPage();
    await page.addInitScript(()=>{
      const models=[{kind:'image',id:'test',name:'Photo',modes:['text','edit'],maxRefs:4}];
      let paired=false;
      const jobs=[];
      window.saved=[];
      window.StudioAndroid={
        submit(id,path,mime,payload){
          const body=JSON.parse(payload);
          if(path!=='/phone'||mime!=='application/json')throw Error('Unexpected request');
          if(body.op==='pair')paired=body.code==='12345678';
          if(body.op==='submit')jobs.push({kind:'image',model:'Photo',id:'abcdef1234567890abcdef12',status:'completed',ready:true,canCopy:true,time:Date.now()});
          setTimeout(()=>window.__studioReply(id,200,JSON.stringify(body.op==='pair'?{check:'654321'}:{paired,jobs,models})),0);
        },
        save(url){window.saved.push(new URL(url).search)}
      };
    });
    page.setDefaultTimeout(4800);
    page.on('pageerror',e=>errors.push(e.message));
    const field=k=>page.locator('[data-sr="'+k+'"]');
    await page.goto('https://offline.invalid/#12345678');
    await field('request').click();
    await field('studio').waitFor();
    await field('prompt').fill('Offline UI check');
    await field('send').click();
    await page.getByText('Download',{exact:true}).click();
    await page.getByText('Phone copy',{exact:true}).click();
    await page.evaluate(()=>window.studioCover());
    assert.deepEqual(await page.evaluate(()=>window.saved),['?download=1','?small=1']);
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    console.log('Android bridge integration passed with pinned-client CSP and offline pairing, hidden results, original and compact download links.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
