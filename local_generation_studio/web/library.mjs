import {scan,inspectFiles} from './catalog.mjs?v=a30b5e17d569';
import {el,btn,$,toast} from './ui.mjs?v=f87a5839c03a';

const desktop=new URLSearchParams(location.search).has('desktop');
const windows=desktop&&!!window.chrome?.webview;
const webkit=desktop&&!!window.webkit?.messageHandlers?.studio;
const linux=webkit&&new URLSearchParams(location.search).has('linux');
export function bridge(action){
  if(windows)window.chrome.webview.postMessage('studio:'+action);
  else if(webkit)window.webkit.messageHandlers.studio.postMessage('studio:'+action);
  else return false;
  return true;
}
const labels={text:'Text',edit:'Editing',frames:'Frames',omni:'Omni'};
const mb=x=>Math.round(x/1073741824)+' GB';
const missingInstructions='For missing nodes, update ComfyUI and its built-in dependencies. Save your work, restart ComfyUI, then scan again.';
export function library(onInventory,choose,autoSelect){
  const dialog=$('modelsDialog'),body=$('libContent'),status=$('scanState');
  let inventory=null,running=false,signature='',lastCheck=0,failed=false;
  function open(){if(!dialog.open)dialog.showModal()}
  $('library').onclick=()=>{open();if(!running)refresh(false)};
  $('closeLibrary').onclick=()=>dialog.close();
  $('scan').onclick=()=>refresh(true);
  $('repair').hidden=!(windows||linux);$('repair').onclick=()=>bridge('setup');
  $('folder').hidden=!(windows||webkit);$('folder').onclick=()=>bridge('models');
  $('help').onclick=()=>{if(!bridge('guide'))window.open('https://docs.comfy.org/installation/system_requirements','_blank','noopener')};
  function section(title){
    const x=el('section','librarySection');x.append(el('h3','',title));body.append(x);return x;
  }
  function fill(){
    body.replaceChildren();
    const {hw,ready,entries,unknown,invalid,packages}=inventory;
    const runtime=section('This computer');
    const device=hw.hardware===hw.label?hw.label:hw.hardware+' · '+hw.label;
    runtime.append(el('div','device',device+(hw.vram&&hw.device!=='cpu'?' · '+mb(hw.vram)+(hw.device==='mps'?' unified':' VRAM'):'')));
    runtime.append(el('p','sub','ComfyUI '+(hw.comfy||'available')+'   ·   PyTorch '+(hw.torch||'unknown')+(hw.ram?'   ·   '+mb(hw.ram)+' RAM':'')));
    if(hw.device==='cpu')runtime.append(el('p','warning',hw.snap?'ComfyUI is using the CPU. Studio does not use the Snapdragon NPU. Try a small image model first.':'ComfyUI is in CPU mode. Large models can run very slowly. Use Setup guide to configure a supported GPU.'));
    if(hw.device==='directml'||hw.device==='other')runtime.append(el('p','warning','ComfyUI selected '+hw.label+'. Check support for this device and the model format before rendering.'));
    const missing=packages.missing||[],old=packages.old||[];
    if(missing.length||old.length||!ready.length){
      const guide=section('Finish setup');
      if(missing.length||old.length){
        guide.append(el('p','warning','Check packages · '+[...missing,...old.map(o=>o.package+' (found '+o.installed+')')].join(', ')));
        guide.append(el('p','sub','1. Save your work and finish any jobs. In Comfy Desktop, open Builds and select your local build. Use its update or repair options. For portable or manual installations, follow Setup guide and update requirements in the Python environment running ComfyUI. Keep the PyTorch build for your device.'),
          el('p','sub','2. Restart the build. Choose Scan models to verify the packages again.'));
      }
      if(!ready.length)guide.append(el('p','sub','1. Install one complete local model using ComfyUI’s Templates or Models panel. Pick a family listed below.'+(hw.device==='cpu'?' For CPU use, try a small SD 1.x checkpoint with a built-in text encoder and VAE in models/checkpoints. Start at 512 px.':'')),
        el('p','sub','2. Put each weight in the indicated subfolder of models. Keep the original filenames. Choose FP16 or BF16 on devices without the matching quantized kernels.'),
        el('p','sub','3. Click Scan models. If the files still do not appear, confirm this is the right ComfyUI installation and check the startup log.'));
    }
    if(!packages.checked)runtime.append(el('p','sub','Using the running server’s package and node list. Restart ComfyUI after saving work to enable detailed local file checks.'));
    for(const kind of ['image','video']){
      const group=section(kind==='image'?'Image models':'Video models');
      for(const p of entries.filter(v=>v.kind===kind)){
        const ok=p.modes.length>0;
        const card=el('article','recipe'),head=el('div','row'),left=el('div');
        const flags=[...p.modes.map(m=>labels[m]),...(p.guides&&ok?['Guides']:[]),...(p.audio&&ok?['Audio']:[])];
        left.append(el('strong','',p.name),el('div','fine',ok?flags.join('  ·  '):'Setup needed'));
        const b=btn(ok?'Use':'Details',()=>{
          if(ok){dialog.close();choose(kind,p.modes[0],p.id)}
          else details.open=!details.open;
        },ok?'chooseModel':'moreModel');
        head.append(left,b);card.append(head);
        const details=el('details'),summary=el('summary','',p.missing.length?'Check '+p.missing.length+' missing item'+(p.missing.length>1?'s':''):'Selected files');
        details.append(summary);
        if(!ok&&!ready.length&&p.weights.length)details.open=true;
        for(const [mode,problems] of Object.entries(p.blocked)){
          if(mode==='frames'&&JSON.stringify(problems)===JSON.stringify(p.blocked.text))continue;
          details.append(el('div','fine',labels[mode]+' needs'));
          for(const problem of problems)details.append(el('div','filename missing',problem));
        }
        if(p.id==='hyperflow'&&p.missing.some(x=>x.includes('node HyperFlow'))){
          details.append(el('p','sub','HyperFlow needs Video Rebirth’s ComfyUI-HyperFlow-Flash custom nodes. If already installed, restart the ComfyUI build and scan again.'));
        }else if(p.missing.some(x=>x.includes('ComfyUI node')))details.append(el('p','sub',missingInstructions));
        for(const f of p.weights)details.append(el('div','filename',f));
        for(const warning of p.warnings)card.append(el('p','warning',warning));
        card.append(details);group.append(card);
      }
    }
    if(invalid.length||unknown.length){
      const other=section('Other files');
      for(const f of invalid)other.append(el('div','filename missing',f+' · Incomplete or invalid file. Finish downloading and rescan.'));
      for(const f of unknown)other.append(el('div','filename',f+' · No matching Studio workflow'));
      other.append(el('p','sub','New architectures need a compatible workflow. You can use them directly in ComfyUI while they are unsupported here.'));
    }
    const more=section('Automatic discovery');
    more.append(el('p','sub','Studio checks ComfyUI model folders on launch, when you return, and while this window is active. It recognizes FastMetal and H3 Image on Apple silicon, MiniMax H3, LTX-2.5, HyperFlow H3 Flash, Pika H3 Flex, Ming Image 0.2 Design, Qwen Image 2.1, Z-Image, FLUX.1, FLUX.2 Klein and Wan 2.2 profiles. Header checks also recognize compatible single-file SD 1.x and SDXL checkpoints. File detection does not test generation or available memory.'));
    $('attention').hidden=!!ready.length&&!missing.length&&!old.length&&!invalid.length;
  }
  async function refresh(manual,files){
    if(running)return;
    running=true;lastCheck=Date.now();$('scan').disabled=true;status.textContent='Scanning ComfyUI…';
    try{
      const data=await scan(files);
      const features=items=>JSON.stringify(items.map(p=>[p.kind,p.id,p.modes,p.audio,p.canSetCanvas,p.canSetResolution,p.canScale]));
      const changed=signature!==JSON.stringify(data.files)||failed||manual||!inventory||features(data.ready)!==features(inventory.ready);
      const first=!inventory;
      signature=JSON.stringify(data.files);inventory=data;failed=false;
      status.textContent=data.ready.length+' ready · '+data.unknown.length+' unrecognized · '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
      fill();
      if(changed)onInventory(data,first);
      if(!data.ready.length||first&&(data.packages.missing?.length||data.packages.old?.length))open();
      if(!first&&changed&&!dialog.open)toast('Models updated · '+data.ready.length+' ready');
    }catch(e){
      failed=true;$('attention').hidden=false;status.textContent='Waiting for ComfyUI';
      body.replaceChildren(el('p','warning','Studio could not complete the scan. '+e.message),el('p','sub','Open ComfyUI and let it finish starting. If this is your first time, use Setup guide to select the right installation for your hardware. Then click Scan models.'));
      if(!inventory){onInventory({entries:[],ready:[],hw:{}},true);open()}
    }finally{running=false;$('scan').disabled=false;document.documentElement.dataset.studioReady='true'}
  }
  async function changed(){
    if(running||document.hidden||Date.now()-lastCheck<3500)return;
    if(!inventory||failed)return refresh(false);
    if(dialog.open)return;
    try{
      const files=await inspectFiles();
      if(JSON.stringify(files)!==signature||Date.now()-lastCheck>180000)await refresh(false,files);
    }catch{if(Date.now()-lastCheck>30000)refresh(false)}
  }
  window.addEventListener('focus',changed);
  document.addEventListener('visibilitychange',changed);
  setInterval(changed,25000);
  refresh(false);
  return {open,refresh};
}
