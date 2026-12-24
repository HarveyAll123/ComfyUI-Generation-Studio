// Real IndexedDB on an isolated, offline origin. No app, models or user files.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs/promises');
const origin='https://chat-storage.invalid/';
async function main(){
  const browser=await chromium.launch({headless:true,args:['--disable-gpu','--disable-background-networking','--mute-audio']});
  try{
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
    await ctx.route('**/*',route=>{
      const url=route.request().url();
      if(url===origin)return route.fulfill({body:'<!doctype html>',contentType:'text/html'});
      if(url===origin+'chat-storage.mjs')return route.fulfill({
        path:path.join(__dirname,'../local_generation_studio/web/chat-storage.mjs'),contentType:'text/javascript'
      });
      return route.abort();
    });
    const page=await ctx.newPage();
    await page.goto(origin);
    await page.evaluate(async()=>{
      const {saveFiles}=await import('/chat-storage.mjs');
      const file=new File(['fixture'],'same name.png',{type:'image/png',lastModified:123456789});
      await saveFiles('chat',[{id:'a',file},{id:'b',file}]);
      await saveFiles('chat2',[{id:'a',file}]);
      // Simulate a synchronous failure after an earlier put in the transaction.
      const original=IDBObjectStore.prototype.put;
      let count=0;
      IDBObjectStore.prototype.put=function(...args){
        if(++count===2)throw Error('Simulated clone failure');
        return original.apply(this,args);
      };
      try{
        await saveFiles('chat',[{id:'c',file},{id:'d',file}]);
        throw Error('Accepted incomplete write');
      }catch(error){
        if(error.message!=='Simulated clone failure')throw error;
      }finally{IDBObjectStore.prototype.put=original}
    });
    // A desktop picker returns a path-backed File. Move past the original
    // picker, remove just this temporary fixture and verify the saved copy.
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-chat-'));
    const source=path.join(dir,'fixture.png');
    await fs.writeFile(source,'temporary bytes',{flag:'wx'});
    try{
      await page.evaluate(()=>{
        const picker=document.createElement('input');
        picker.type='file';document.body.append(picker);
      });
      await page.locator('input[type=file]').setInputFiles(source);
      await page.evaluate(async()=>{
        const {saveFiles}=await import('/chat-storage.mjs');
        const file=document.querySelector('input').files[0];
        await saveFiles('picker',[{id:'copy',file}]);
      });
    }finally{
      await fs.unlink(source);
      await fs.rmdir(dir);
    }
    await page.reload();
    assert.deepEqual(await page.evaluate(async()=>{
      const {loadFiles}=await import('/chat-storage.mjs');
      const saved=(await loadFiles('picker',['copy'])).get('copy');
      return [saved.name,await saved.text()];
    }),['fixture.png','temporary bytes']);
    const result=await page.evaluate(async()=>{
      const {loadFiles,deleteFiles}=await import('/chat-storage.mjs');
      const ids=['a','b','c','d','missing','a'];
      const files=await loadFiles('chat',ids),file=files.get('a');
      const remaining=async thread=>[...(await loadFiles(thread,ids)).keys()];
      await deleteFiles('chat',[]);
      const noChange=await remaining('chat');
      await deleteFiles('chat',['a','missing']);
      const one=await remaining('chat');
      await deleteFiles('chat');
      return {saved:[...files.keys()],metadata:[file.name,file.type,file.lastModified,await file.text()],
        noChange,one,empty:await remaining('chat'),other:await remaining('chat2'),localStorage:localStorage.length};
    });
    assert.deepEqual(result,{saved:['a','b'],metadata:['same name.png','image/png',123456789,'fixture'],
      noChange:['a','b'],one:['b'],empty:[],other:['a'],localStorage:0});
    console.log('Offline Chat storage passed. Reload, metadata, scoped deletion and transaction rollback.');
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});
