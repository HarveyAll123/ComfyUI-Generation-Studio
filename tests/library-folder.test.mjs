import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.location=new URL('http://127.0.0.1:8188/?desktop=1');
globalThis.window={};
globalThis.document={querySelectorAll:()=>[]};
const {previousFolder}=await import('../local_generation_studio/web/library-folder.mjs');

test('Copy path follows the active output override before the Comfy data folder',()=>{
  assert.equal(previousFolder(['--base-directory','C:\\Default','--output-directory=D:\\My art\\']),
    'D:\\My art\\H3_Studio');
  assert.equal(previousFolder(['--output-directory','/tmp/output two/','--base-directory=/another']),
    '/tmp/output two/H3_Studio');
});
test('Copy path appends output only to a known absolute data folder',()=>{
  assert.equal(previousFolder(['--base-directory','C:\\My Data']),'C:\\My Data\\output\\H3_Studio');
  assert.equal(previousFolder(['--base-directory=/Users/studio/ComfyUI/']),'/Users/studio/ComfyUI/output/H3_Studio');
  for(const args of [null,[],['--output-directory'],['--output-directory=relative'],['--base-directory','file://test']]){
    assert.equal(previousFolder(args),'');
  }
});
