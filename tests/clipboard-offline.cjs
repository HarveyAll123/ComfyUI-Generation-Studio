// Called from chat-render-offline.cjs. Use browser events with a private
// DataTransfer so the test never reads or overwrites the machine clipboard.
const assert=require('node:assert/strict');

module.exports=async function checkClipboard(page){
  const chat=page.locator('#assistantPanel');
  await chat.getByRole('button',{name:'New chat',exact:true}).click();
  const brief=chat.getByLabel('Creative brief');
  await brief.fill('Preserve this text.');
  await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=64;canvas.height=64;
    const png=Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0));
    window.pasteTest=(action='paste',newFiles)=>{
      if(newFiles){
        window.clip=new DataTransfer();
        for(const [name,type] of newFiles)
          clip.items.add(new File([png],name,{type}));
      }
      if(action!=='paste')window.clip=new DataTransfer();
      const e=new ClipboardEvent(action,{bubbles:true,cancelable:true,clipboardData:clip});
      document.activeElement.dispatchEvent(e);
      return e.defaultPrevented;
    };
  });
  const paste=async data=>assert(await page.evaluate(data=>pasteTest('paste',data),data));
  const copy=async(selector,action='copy')=>{
    await page.locator(selector).first().focus();
    assert(await page.evaluate(a=>pasteTest(a),action),selector+' '+action);
  };
  await paste([['frame.png','image/png'],['clip.webm','video/webm'],['rain.wav','audio/wav']]);
  assert.equal(await chat.locator('.as-upload').count(),3);
  assert.equal(await chat.locator('img.as-sample, video.as-sample').count(),0);
  assert.equal(await chat.locator('audio.as-sample[controls]').count(),1);
  assert.equal(await brief.inputValue(),'Preserve this text.');
  await copy('.as-upload:nth-child(2)','cut');
  assert.equal(await chat.locator('.as-upload').count(),2);
  assert(!await page.evaluate(()=>clip.getData('text/plain').includes('clip.webm')));
  await brief.focus();
  await paste();
  assert.equal(await chat.locator('.as-upload').count(),3);
  assert.match(await chat.locator('.as-upload').last().innerText(),/clip.webm/);
  await copy('.as-upload');
  await page.click('header [data-kind=image]');
  const prompt=page.locator('#prompt');
  await prompt.fill('Daylight.');
  await paste();
  await page.locator('#media .ref').first().waitFor();
  assert.equal(await prompt.inputValue(),'Daylight.');
  await copy('#media .ref','cut');
  assert.equal(await page.locator('#media .ref').count(),0);
  await page.click('header [data-kind=video]');
  await page.locator('#modes').getByRole('button',{name:'Frames'}).click();
  await paste();
  await page.locator('#media .frameRow .ref').waitFor();
  await paste();
  await page.locator('#media .frameRow .ref').nth(1).waitFor();
  await paste();
  assert.equal(await page.locator('#media .frameRow .ref').count(),2);
  await page.locator('#modes').getByRole('button',{name:'Omni'}).click();
  await paste();
  await page.locator('#media .ref').first().waitFor();
  await copy('#media .ref');
  await page.click('[data-space=assistant]');
  await paste();
  assert.equal(await chat.locator('.as-upload').count(),4);
  await brief.focus();
  assert.equal(await page.evaluate(()=>{
    window.clip=new DataTransfer();
    clip.setData('text/plain','keep this text');
    return pasteTest();
  }),false,'plain text must reach the native prompt editor');
};
