// Scheduling thresholds are conservative estimates, not memory reservations.
const GiB=1024**3;
const size=bytes=>(bytes/GiB).toFixed(1)+' GB';
export function memory(stats){
  if(!stats)return 'Checking free memory…';
  const s=stats.system||{},d=stats.devices?.[0];
  const parts=[];
  if(Number.isFinite(s.ram_free))parts.push(size(s.ram_free)+' RAM free');
  if(d&&!['cpu','mps'].includes(d.type)&&Number.isFinite(d.vram_free))parts.push(size(d.vram_free)+' VRAM free');
  return parts.join('  ·  ')||'No memory counters available';
}
export function pressure(stats,job){
  if(!stats?.system||!stats?.devices?.length)return 'Waiting for device information';
  const {system:s,devices:[d]}=stats;
  if(!Number.isFinite(s.ram_free)||!s.ram_total)return 'Waiting for memory information';
  const video=job.kind==='video';
  const ram=Math.max(0.8,Math.min(video?6:3,s.ram_total/GiB*.08));
  if(s.ram_free<ram*GiB)return 'Low RAM · waiting for '+ram.toFixed(1)+' GB free';
  if(['cuda','xpu','hip'].includes(d.type)&&d.vram_total&&Number.isFinite(d.vram_free)){
    const free=Math.min(video?1.5:0.8,d.vram_total/GiB*.06);
    if(d.vram_free<free*GiB)return 'Low VRAM · waiting for '+free.toFixed(1)+' GB free';
  }
  return '';
}
export function parallel(a,b,primary,worker){
  if(!primary||!worker||primary.solo||worker.solo||pressure(a,primary)||pressure(b,worker))return false;
  const x=a.devices[0],y=b.devices[0];
  if(x.type!=='cuda'||y.type!=='cuda'||!x.name||x.name!==y.name)return false;
  const videos=Number(primary.kind==='video')+Number(worker.kind==='video');
  const high=videos>0||primary.large||worker.large;
  const [ram,free,gpu]=videos===2?[192,112,48]:high?[128,72,32]:[64,32,24];
  // Allow for the OS reserving a small amount of installed memory.
  const room=(st,d)=>st.system.ram_total>=ram*.96*GiB&&st.system.ram_free>=free*GiB&&d.vram_total>=gpu*.97*GiB;
  return room(a,x)&&room(b,y)&&x.vram_free>=4*GiB&&y.vram_free>=gpu*.75*GiB;
}
