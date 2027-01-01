// ComfyUI and llama.cpp are separate processes. Free only idle ComfyUI
// weights, and only if the language model could use the recovered memory.
// Never poke another application, change a precision setting or clear a job.
const GiB=2**30;
async function request(path,body,assistant=false){
  const response=await fetch('/api/'+path,{
    cache:'no-store',signal:AbortSignal.timeout(7000),
    ...(body&&{method:'POST',headers:{'Content-Type':'application/json',
      ...(assistant&&{'X-Studio-Assistant':'1'})},body:JSON.stringify(body)})
  });
  if(!response.ok)throw Error('Could not check available memory. Reconnect ComfyUI first.');
  return path==='free'?null:response.json();
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function prepareAssistantMemory(bytes,device,context,check=()=>{},onRelease=()=>{},managed=false){
  const needed=bytes+(2+Math.max(1,Number(context||4096)/4096))*GiB;
  async function counters(){
    const {system,devices}=await request('system_stats');
    const ram=system?.ram_free,gpu=devices?.[0];
    if(!Number.isFinite(ram)||!Number.isFinite(needed))
      throw Error('Memory counters unavailable. Rescan the selected model.');
    const accelerated=device==='auto'&&['cuda','hip','xpu'].includes(gpu?.type)&&gpu.vram_total;
    // torch's unused allocator blocks still count as used for llama.cpp.
    const vram=accelerated&&Number.isFinite(gpu.vram_free)?
      Math.max(0,gpu.vram_free-(gpu.torch_vram_free||0)):Infinity;
    // Auto uses llama.cpp fitting. Count free accelerator memory only after
    // reserving its 2 GiB target. Keep at least half of the estimate in RAM.
    const offload=accelerated&&Number.isFinite(vram)?Math.min(needed/2,Math.max(0,vram-2*GiB)):0;
    return {ram,vram,fits:ram+offload>=needed};
  }
  let free=await counters();
  if(free.ram<needed||free.vram<needed){
    check();
    // Old servers don't expose capacity. Leave their caches intact.
    const probe=await request('generation-studio/assistant/capacity',{},true).catch(()=>null);
    if(probe?.loaded===true){
      const q=await request('queue');
      if(q.queue_running?.length!==0||q.queue_pending?.length!==0)
        throw Error('Wait for the ComfyUI queue to finish before starting Chat.');
      if(check.authorize)await check.authorize();
      check();onRelease();
      // Keep the graph cache when only GPU space is needed. A full reset
      // would force every node to run again after the handoff.
      await request('free',{unload_models:true,free_memory:free.ram<needed});
      const before=free;
      for(const ms of [100,200,350,600,900,1200]){
        await delay(ms);check();
        free=await counters();
        if(free.fits&&(free.vram>=needed||free.vram>before.vram+GiB&&free.vram>=2*GiB))break;
      }
    }
  }
  // Splash streams large GGUF models, and MLX can use reclaimable unified
  // memory. LM Studio enforces its own load guardrails after this handoff.
  if(managed)return;
  if(!free.fits)throw Error('Low RAM for this model and context. Choose a smaller local model or free memory.');
  if(free.vram<2*GiB)throw Error('Low VRAM. Choose CPU in Language models or wait for free memory.');
}
