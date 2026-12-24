// This module also runs by itself on the isolated HTTPS companion.
// Desktop actions always go to loopback. Phone actions only see that device's queue.
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function element(tag,text,cls){
  const e=document.createElement(tag);
  if(text!==undefined)e.textContent=text;
  if(cls)e.className=cls;
  return e;
}
function button(text,fn,cls){
  const e=element('button',text,cls);
  e.type='button';
  e.onclick=fn;
  return e;
}
function choose(select,items,value){
  select.replaceChildren(...items.map(([key,label])=>new Option(label,key)));
  if(items.some(([k])=>String(k)===String(value)))select.value=value;
}
async function post(path,body,desktop=false){
  const headers={'Content-Type':'application/json'};
  if(desktop)headers['X-Studio-Remote']='1';
  const response=await fetch(path,{method:'POST',cache:'no-store',credentials:'same-origin',
    redirect:'error',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(14000)});
  if(!response.ok)throw Error(({
    400:'Check your model settings and reference count.',
    401:'Pair this device again.',
    403:'Check the pairing code and trusted address.',
    409:'The session changed. Refresh Studio and try again.',
    429:'No open pairing window or too many requests. Check Studio and try again.'
  })[response.status]||'Cannot reach the remote service. Check Studio and your connection.');
  const data=await response.json();
  if(data.error)throw Error(data.error);
  return data;
}

export function mountRemote(root,api){
  const client=crypto.randomUUID();
  const autoKey='studio.remote.connectOnOpen';
  let running=false,polling=false,revision=0,acks={},lastDevices='',lastCheck='',lastCode='',alert='',state,opening;
  const call=(op,data={})=>post('/api/generation-studio/remote',{op,client,...data},true);
  root.innerHTML='<div class="sr-shell"><div class="sr-line"><div><small class="sr-kicker">Generation Studio</small>'+
    '<h1>Phone remote</h1></div><strong class="sr-pill" data-sr="state">Off</strong></div>'+
    '<p>Use Studio Remote or a phone browser to create and download on Android and iPhone. Your computer runs the models.</p>'+
    '<p data-sr="warning" role="alert" hidden></p><div class="sr-grid"><div class="sr-card">'+
    '<h2>Connection</h2><div data-sr="setup"><label>Private network<select data-sr="host"></select></label>'+
    '<p>Use your home network or a trusted private VPN. Only choose an adapter you recognize. Keep ComfyUI on this computer.</p>'+
    '<div class="sr-line"><button data-sr="start" class="sr-main">Enable remote</button><button data-sr="reload">Rescan</button></div></div>'+
    '<div data-sr="active" hidden><strong data-sr="url"></strong><p>Enter this address in Studio Remote or bookmark it on your phone. Leave Studio open while connected.</p>'+
    '<details><summary>Verify certificate · SHA-256</summary><code data-sr="fingerprint"></code></details>'+
    '<label class="sr-tick"><input data-sr="auto" type="checkbox">Reconnect when Studio opens</label>'+
    '<div class="sr-line"><button data-sr="invite" class="sr-main">Pair a phone</button><button data-sr="stop">Turn off</button></div></div>'+
    '<details><summary>Connect away from home</summary><p>Install Tailscale on both devices and use the same private network. Choose its 100.x address here before pairing. Keep the VPN connected. Do not forward ports or make ComfyUI public.</p></details>'+
    '</div><div class="sr-card"><h2>Trusted devices</h2><div data-sr="devices"></div><p>Each phone can send image, video and audio jobs, cancel its own jobs and download its own results. Removing a phone ends access. Submitted jobs can finish.</p></div></div>'+
    '<div class="sr-card" data-sr="pair" hidden><div class="sr-line"><img data-sr="qr" hidden alt="Pairing QR code"><div class="sr-flex">'+
    '<h2>Scan with your phone</h2><p>Or open the address above and enter this code. Verify the certificate fingerprint before pairing. Stop if it differs.</p>'+
    '<b class="sr-number" data-sr="code"></b><p data-sr="seconds"></p></div></div></div>'+
    '<div class="sr-card" data-sr="pending" hidden><h2>Approve this phone?</h2><p data-sr="name"></p>'+
    '<p>Only approve if this number matches the one on your phone.</p><b class="sr-number" data-sr="check"></b>'+
    '<div class="sr-actions"><button class="sr-main" data-sr="approve">Approve</button><button data-sr="deny">Decline</button></div></div>'+
    '<p class="sr-note">Privacy is on by default on each phone. Phone previews never uncover your desktop. References and results stay in ComfyUI’s input and output folders.</p></div>';
  const get=k=>root.querySelector('[data-sr="'+k+'"]');
  function warning(value){
    get('warning').hidden=!value;
    get('warning').textContent=value||'';
  }
  function paint(data){
    state=data;
    running=data.enabled&&data.owner!==false;
    warning(data.warning||(!running&&data.enabled?'Another Studio window is hosting this remote. Use it to pair, or turn off the remote here first.':''));
    get('state').textContent=data.enabled?'On · '+data.devices.length+' trusted':'Off';
    try{
      if(data.auto)localStorage.setItem(autoKey,'1');
      else localStorage.removeItem(autoKey);
    }catch{/* Without browser storage, the Phone tab reconnects on demand. */}
    get('state').classList.toggle('sr-on',data.enabled);
    get('setup').hidden=data.enabled;
    get('active').hidden=!data.enabled;
    if(data.interfaces){
      const host=get('host');
      choose(host,[['','Select a private address'],...data.interfaces.map(a=>[a.ip,a.name+' · '+a.ip])],host.value||data.host);
      get('start').disabled=!host.value;
      if(!data.interfaces.length)warning('Connect to Wi-Fi or a private VPN, then rescan for private IPv4 addresses.');
    }
    get('auto').checked=data.auto;
    get('auto').disabled=!running;
    get('invite').disabled=!running||!!data.pending||data.devices.length>=8;
    get('url').textContent=data.url;
    get('fingerprint').textContent=data.fingerprint;
    const devices=JSON.stringify(data.devices);
    if(devices!==lastDevices){
      lastDevices=devices;
      get('devices').replaceChildren(...data.devices.map(({id,name})=>{
        const row=element('div',undefined,'sr-line sr-device');
        row.append(element('strong',name),button('Remove',()=>action('revoke',{id})));
        return row;
      }));
      if(!data.devices.length)get('devices').append(element('p','No trusted phones yet.'));
    }
    get('pending').hidden=!data.pending;
    if(data.pending&&lastCheck!==data.pending.id){
      const {name,ip,id,check}=data.pending;
      lastCheck=id;
      get('name').textContent=name+' · '+ip;
      get('check').textContent=check;
      get('approve').onclick=()=>action('decide',{id,allow:true});
      get('deny').onclick=()=>action('decide',{id,allow:false});
      if(root.hidden)api.toast('Check the pairing number in Phone remote.');
    }
    get('pair').hidden=!data.code;
    if(lastCode!==data.code){
      lastCode=data.code;
      get('qr').hidden=!data.qr;
      if(data.qr)get('qr').src=data.qr;
      else get('qr').removeAttribute('src');
      get('code').textContent=data.code;
    }
    get('seconds').textContent='One use · expires in '+data.seconds+' seconds';
  }
  async function action(op,data){
    ++revision;
    try{
      const result=await call(op,data);
      ++revision;
      paint(result);
      if(running)void poll();
      if(op==='invite')get('pair').scrollIntoView({block:'nearest'});
    }catch(e){warning(e.message)}
  }
  async function poll(){
    if(polling)return;
    polling=true;
    try{
      while(running){
        const stamp=revision;
        try{
          const models=api.models().filter(m=>['image','video','audio'].includes(m.kind));
          const jobs=api.jobs().filter(j=>j.sourceId?.startsWith('phone:')).slice(0,400)
            .map(({id,status,progress,file,sourceId})=>({id,status,progress,sourceId,
            file:file&&{filename:file.filename,subfolder:file.subfolder}}));
          const next=await call('sync',{models,jobs,acks,busy:api.busy()});
          acks={};
          if(stamp===revision)paint(next);
          if(!running)break;
          for(const command of next.commands){
            const {ticket,task,spec,jobId}=command;
            try{
              if(task==='cancel')acks[ticket]={canceled:await api.cancel(jobId)};
              else if(task==='submit'){
                const verify=()=>call('verify',{ticket,device:command.owner});
                acks[ticket]={id:await api.submit(spec,'phone:'+ticket,verify)};
              }
            }catch(e){
              acks[ticket]={failed:true};
              api.toast('Phone request failed. '+e.message);
            }
          }
          alert='';
        }catch(e){
          if(!running)break;
          if(alert!==e.message)warning(alert=e.message);
          await wait(3200);
          if(!running)break;
          const result=await call('status').catch(()=>null);
          if(result&&!result.owner)paint(result);
        }
      }
    }finally{polling=false}
  }
  get('host').onchange=()=>{get('start').disabled=!get('host').value};
  get('start').onclick=()=>action('start',{host:get('host').value});
  get('stop').onclick=()=>action('stop');
  get('reload').onclick=()=>action('status');
  get('auto').onchange=()=>action('auto',{value:get('auto').checked});
  get('invite').onclick=()=>action('invite');
  get('start').disabled=true;
  function refresh(){
    if(!running&&!opening)opening=action(state?'status':'hello').finally(()=>{opening=null});
    return opening;
  }
  let auto=false;
  try{auto=localStorage.getItem(autoKey)==='1'}catch{}
  window.addEventListener('pagehide',()=>{
    if(!running)return;
    running=false;
    void fetch('/api/generation-studio/remote',{method:'POST',keepalive:true,redirect:'error',
      headers:{'Content-Type':'application/json','X-Studio-Remote':'1'},
      body:JSON.stringify({op:'close',client})}).catch(()=>{});
  });
  window.addEventListener('pageshow',e=>{if(e.persisted){state=null;if(!root.hidden||auto)void refresh()}});
  if(auto||!root.hidden)void refresh();
  return {refresh};
}

function mountPhone(root){
  const ask=(op,data={})=>post('/phone',{op,...data});
  root.innerHTML=`
    <main class="sr-shell">
      <header class="sr-line"><div class="sr-brand"><svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true">
        <rect width="36" height="36" rx="10" fill="#d0fa65"/><path fill="#202318" d="M7 21 15 9h5l-8 12zm5 6L24 9h5L17 27zm9 0 8-12v8l-3 4z"/></svg>
        <div>Studio<small data-sr="status">Connecting…</small></div></div>
        <button data-sr="privacy" aria-pressed="true" hidden><svg viewBox="0 0 24 24"><path d="M12 2 4 5v6q0 6 8 11 8-5 8-11V5Z M8 11l3 3 5-5"/></svg><span>Privacy on</span></button>
      </header>
      <div class="sr-note" data-sr="notice" role="status"></div>
      <section data-sr="pair" hidden>
        <div class="sr-orbit"><svg viewBox="0 0 120 72" aria-hidden="true"><rect x="9" y="12" width="74" height="46" rx="6"/>
          <path d="M0 64h81M38 35l7 6 12-14"/><rect x="78" y="18" width="32" height="50" rx="6" fill="#1c211c"/><path d="M91 61h6"/></svg></div>
        <h1>Pair your phone</h1>
        <p>On your computer, open <b>Phone</b> in Generation Studio and select <b>Pair a phone</b>.</p>
        <label>Phone name<input data-sr="name" maxlength="40" autocomplete="off"></label>
        <label>8-digit pairing code<input data-sr="code" inputmode="numeric" placeholder="00000000" maxlength="8" autocomplete="off"></label>
        <button data-sr="request" class="sr-main">Request access →</button>
        <p class="sr-fine">Your computer runs each job. Previews start hidden.</p>
      </section>
      <section class="sr-card" data-sr="waiting" hidden><h2>Check your computer</h2>
        <p>Approve only if both numbers match.</p><b class="sr-number" data-sr="check"></b></section>
      <div data-sr="studio" hidden>
        <section data-page="create">
          <h1>Create</h1><div class="sr-kinds" data-sr="kinds"></div>
          <fieldset data-sr="fields"><label>Model<select data-sr="models"></select></label>
          <div class="sr-grid"><label data-sr="input">Input<select data-sr="mode"></select></label>
          <label data-sr="shape">Aspect ratio<select data-sr="ratio"></select></label>
          <label data-sr="duration">Duration<select data-sr="seconds"></select></label>
          <label data-sr="sound" class="sr-tick"><input data-sr="audio" type="checkbox">With sound</label></div>
          <div data-sr="references">
            <div class="sr-line"><strong>References</strong><button data-sr="peek" hidden>Show previews</button></div>
            <div data-sr="tags"></div>
            <label class="sr-picker">＋ Add references<input type="file" data-sr="files" multiple></label>
            <p data-sr="hint" class="sr-fine"></p></div>
          <label>Prompt<textarea data-sr="prompt" rows="5" maxlength="4000" placeholder="Describe what you want to create…" autocomplete="off"></textarea></label>
          <button data-sr="send" class="sr-main">Generate</button></fieldset>
          <p data-sr="empty" hidden>Open Models on the computer and finish setup for a local model.</p>
        </section>
        <section data-page="jobs" hidden><div class="sr-line"><h1>My jobs</h1><button data-sr="hide">Hide all</button></div>
          <p class="sr-fine">Only jobs sent from this phone appear here.</p><div data-sr="jobs"></div>
          <p class="sr-fine">Download saves the original with any embedded metadata. Phone copy saves a smaller JPEG or MP4 while Studio is idle.</p>
        </section>
        <section data-page="device" hidden><h1>Device</h1><div class="sr-card">
          <h2 data-sr="nickname"></h2><p data-sr="host"></p>
          <p>Keep Studio open on your computer. Use the same private network or your private VPN when away.</p>
          <label data-sr="alerts" class="sr-tick" hidden><input type="checkbox" data-sr="notify">Job alerts while connected</label></div>
          <div class="sr-card"><h2>Privacy</h2><p>When Privacy is on, tap Show for each result or reference preview. Switching apps covers them again. Downloads stay on this phone.</p></div>
        </section>
        <nav aria-label="Studio remote">
          <button data-tab="create"><svg viewBox="0 0 24 24"><path d="M10 3l2.5 6.5L19 12l-6.5 2.5L10 21l-2.5-6.5L1 12l6.5-2.5ZM20 2v6m-3-3h6"/></svg>Create</button>
          <button data-tab="jobs"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 9h10M7 14h6"/></svg>My jobs</button>
          <button data-tab="device"><svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/></svg>Device</button>
        </nav>
      </div><button data-sr="forget" hidden>Forget this computer</button>
    </main>`;
  const get=k=>root.querySelector('[data-sr="'+k+'"]');
  let noticeTimer;
  const notify=msg=>{
    clearTimeout(noticeTimer);get('notice').textContent=msg;
    if(msg)noticeTimer=setTimeout(()=>get('notice').textContent='',8500);
  };
  const code=location.hash.slice(1);
  if(/^\d{8}$/.test(code))get('code').value=code;
  if(location.hash)history.replaceState(null,'','/');
  get('name').value=/Android/i.test(navigator.userAgent)?'Android phone':/iPhone/i.test(navigator.userAgent)?'iPhone':'My phone';
  let models=[],known='',sending=false,version=0,paired=false,online=false;
  const model=()=>models.find(m=>m.kind+':'+m.id===get('models').value);
  const rows=new Map();
  const alerts=get('notify');
  if(window.isSecureContext&&'Notification' in window&&'serviceWorker' in navigator){
    get('alerts').hidden=false;
    try{alerts.checked=Notification.permission==='granted'&&localStorage.getItem('studio.checkmarks')==='1'}catch{}
    alerts.onchange=async()=>{
      try{
        if(alerts.checked){
          if(await Notification.requestPermission()!=='granted')throw Error();
          await navigator.serviceWorker.register('/notify.js');
        }
        localStorage.setItem('studio.checkmarks',alerts.checked?'1':'0');
      }catch{
        alerts.checked=false;
        notify('This browser blocks alerts. Check progress in My jobs while connected.');
      }
    };
  }
  async function finished(id,failed=false){
    const title=failed?'✕ Generation failed':'✓ Generation complete';
    if(!alerts.checked||!paired||Notification.permission!=='granted')return;
    try{
      const reg=await navigator.serviceWorker.getRegistration('/');
      if(!paired||!alerts.checked)return;
      if(!reg?.active)throw Error();
      await reg.showNotification(title,{tag:'ready-'+id,body:'Open Studio Remote to view.'});
    }catch{notify(title+'. Check My jobs.')}
  }
  const limits=()=>get('mode').value==='frames'?(model()?.last===false?1:2):
    get('mode').value==='omni'?Math.min(12,model()?.maxRefs||12):Math.min(16,model()?.maxRefs||1);
  function setMode(){
    const mode=get('mode').value,omni=mode==='omni',first=mode==='frames';
    const fixed=mode==='edit'&&model()?.editRatio===false;
    get('ratio').disabled=fixed;
    if(fixed)get('ratio').value='auto';
    get('references').hidden=!mode||mode==='text';
    files=[];preview=false;paintFiles();
    const picker=get('files');
    picker.value='';
    const clips=omni&&model()?.videoRefs!==false,wav=model()?.audioRefs!==false;
    picker.accept='image/png,image/jpeg,image/webp'+(clips?',video/mp4'+(wav?',audio/wav,.wav':''):'');
    picker.multiple=limits()>1;
    get('hint').textContent=(first?'First frame'+(limits()>1?' then optional last frame.':'.'):
      'Up to '+limits()+' files.')+' JPG, PNG or WebP up to 16 MP.'+
      (clips?' Also H.264 MP4 up to 1080p'+(wav?' and PCM WAV':'')+', 2–15 s.':'')+' 24 MB each. Files are saved on your computer when you tap Generate.';
    get('tags').replaceChildren();
  }
  function setModel(){
    const m=model();
    get('empty').hidden=!!m;
    get('fields').hidden=!m;
    if(!m){files=[];hideAll();return}
    const names={text:'Text',edit:'Edit image',omni:'Omni',frames:'Frames'};
    choose(get('mode'),m.modes.map(k=>[k,names[k]||k]),get('mode').value);
    choose(get('ratio'),[['auto','Auto'],...(m.ratios||['1:1','16:9','9:16','4:3','3:4','3:2','2:3','21:9']).map(r=>[r,r])],
      'auto');
    get('duration').hidden=m.kind==='image';
    get('shape').hidden=get('input').hidden=m.kind==='audio';
    get('sound').hidden=!m.audio||m.kind!=='video';
    choose(get('seconds'),(m.seconds||[]).map(n=>[n,n+' s']),5);
    setMode();
  }
  get('models').onchange=setModel;
  get('mode').onchange=setMode;
  let files=[],urls=[],preview=false,privacy=true,page='create',kind='image';
  try{privacy=localStorage.getItem('studio.phone.privacy')!=='off'}catch{}
  function clearPreviews(){
    for(const e of get('tags').querySelectorAll('video,audio')){e.pause();e.removeAttribute('src');e.load()}
    get('tags').replaceChildren();
    for(const url of urls)URL.revokeObjectURL(url);
    urls=[];
  }
  function paintFiles(){
    clearPreviews();
    const count={Image:0,Audio:0,Video:0};
    get('peek').hidden=!files.length;
    get('peek').textContent=preview?'Hide previews':'Show previews';
    files.forEach((file,i)=>{
      const type=/\.wav$/i.test(file.name)?'Audio':/\.mp4$/i.test(file.name)?'Video':'Image';
      const tag='@'+type+'-'+(++count[type]),row=element('div',undefined,'sr-ref');
      const chip=get('mode').value==='frames'?element('b',i?'Last':'First'):button(tag,()=>{
        const p=get('prompt');
        p.setRangeText(tag+' ',p.selectionStart,p.selectionEnd,'end');p.focus();
      });
      const remove=button('×',()=>{files.splice(i,1);paintFiles()});
      remove.setAttribute('aria-label','Remove '+file.name);
      row.append(chip,element('span',file.name),remove);
      if(preview){
        const media=element(type==='Image'?'img':type.toLowerCase());
        if(type!=='Image'){media.controls=true;media.playsInline=true;media.preload='metadata'}
        const url=URL.createObjectURL(file);urls.push(url);media.src=url;row.append(media);
      }
      get('tags').append(row);
    });
  }
  get('peek').onclick=()=>{preview=!preview;paintFiles()};
  get('files').onchange=()=>{
    const added=Array.from(get('files').files);get('files').value='';
    if(!added.length)return;
    if(get('mode').value==='omni'&&model()?.videoRefs===false&&added.some(f=>!/\.(png|jpg|jpeg|webp)$/i.test(f.name)))
      return notify('Choose image references for this model.');
    if(added.length+files.length>limits())return notify('Choose up to '+limits()+' files.');
    if(added.some(f=>!f.size||f.size>24*1024*1024))return notify('Each file must be under 24 MB.');
    files.push(...added);preview=!privacy;paintFiles();notify('');
  };
  function hideAll(){
    preview=false;paintFiles();
    for(const row of rows.values())row.cover();
  }
  window.studioCover=hideAll;
  function privacyLabel(){
    get('privacy').setAttribute('aria-pressed',String(privacy));
    get('privacy').querySelector('span').textContent=privacy?'Privacy on':'Privacy off';
  }
  get('privacy').onclick=()=>{
    privacy=!privacy;
    try{localStorage.setItem('studio.phone.privacy',privacy?'on':'off')}catch{}
    privacyLabel();hideAll();notify(privacy?'Previews covered.':'New attachments and finished jobs can show previews.');
  };
  privacyLabel();
  function navigate(name){
    if(name!==page){hideAll();notify('');window.scrollTo(0,0)}
    page=name;
    for(const el of root.querySelectorAll('[data-page]'))el.hidden=el.dataset.page!==name;
    for(const el of root.querySelectorAll('[data-tab]'))el.setAttribute('aria-pressed',String(el.dataset.tab===name));
    get('forget').hidden=page!=='device';
  }
  for(const el of root.querySelectorAll('[data-tab]'))el.onclick=()=>navigate(el.dataset.tab);
  navigate('create');
  get('hide').onclick=hideAll;
  window.addEventListener('pagehide',hideAll);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)hideAll();else void refresh()});
  function selectKind(next){
    kind=next;
    const select=get('models');
    choose(select,models.filter(m=>m.kind===kind).map(m=>[m.kind+':'+m.id,m.name]),select.value);
    get('kinds').replaceChildren(...[...new Set(models.map(m=>m.kind))].map(k=>{
      const b=button(k[0].toUpperCase()+k.slice(1),()=>{if(!sending&&k!==kind)selectKind(k)});
      b.setAttribute('aria-pressed',String(k===kind));return b;
    }));
    get('send').textContent='Generate '+(kind||'');
    setModel();
  }
  function rowFor(job){
    const box=element('article',undefined,'sr-card');
    const title=element('strong',job.model);
    const progress=element('progress');
    progress.max=100;
    const state=element('p');
    const controls=element('div',undefined,'sr-actions');
    const media=element('div');
    const url='/result/'+encodeURIComponent(job.id);
    const download=element('a','Download','sr-main');
    download.download='';
    download.href=url+'?download=1';
    const small=button('Phone copy',async()=>{
      small.disabled=true;
      small.textContent='Exporting…';
      try{
        const response=await fetch(url+'?small=1',{redirect:'error',signal:AbortSignal.timeout(90000)});
        if(!response.ok)throw Error();
        const blob=await response.blob();
        if(!paired||!rows.has(job.id))return;
        const save=element('a');
        save.href=URL.createObjectURL(blob);
        save.download=job.kind==='image'?'Studio-mobile.jpg':'Studio-mobile.mp4';
        document.body.append(save);
        save.click();
        save.remove();
        setTimeout(()=>URL.revokeObjectURL(save.href),60000);
      }catch{state.textContent='Phone copy unavailable. Try again after Studio is idle, or download the original.'}
      finally{small.disabled=false;small.textContent='Phone copy'}
    });
    const cover=()=>{
      for(const player of media.querySelectorAll('video,audio')){
        player.pause();
        player.removeAttribute('src');
        player.load();
      }
      media.replaceChildren();
      show.textContent='Show';
    };
    const show=button('Show',()=>{
      if(media.firstChild)return cover();
      if(!paired||!online||document.hidden)return;
      const item=element(job.kind==='image'?'img':job.kind);
      if(job.kind!=='image'){item.controls=true;item.playsInline=true}
      item.src=url;
      item.onerror=()=>{
        if(!item.isConnected)return;
        cover();notify('The original may be unavailable or unsupported in this browser.');
      };
      media.append(item);
      show.textContent='Hide';
    });
    const cancel=button('Cancel',async()=>{
      if(!confirm('Cancel this job on the computer?'))return;
      cancel.disabled=true;
      try{await ask('cancel',{id:job.id});notify('Cancellation requested. Check the job status.')}
      catch(e){notify(e.message)}
      finally{cancel.disabled=false}
    });
    const compact=element('a','Phone copy');
    compact.download='';compact.href=url+'?small=1';
    const native=window.StudioAndroid||/GenerationStudioIOS/.test(navigator.userAgent);
    const copy=native?compact:small;
    controls.append(show,download,copy,cancel);
    box.append(title,element('p',new Date(job.time).toLocaleString()),state,progress,controls,media);
    let prev=job.status;
    return {box,cover,update(j){
      const live=['running','queued'].includes(j.status);
      if(prev!=='completed'&&j.status==='completed')void finished(j.id);
      if(prev!=='failed'&&j.status==='failed')void finished(j.id,true);
      if(prev!=='completed'&&j.status==='completed'&&!privacy&&page==='jobs'&&!document.hidden&&j.ready&&!media.firstChild)show.onclick();
      prev=j.status;
      progress.hidden=!live;
      progress.value=Number.isFinite(j.progress)?j.progress:0;
      state.textContent=(j.status==='completed'?'✓ Finished':j.status==='failed'?'✕ Failed':j.status)+(live?' · '+progress.value+'%':'');
      cancel.hidden=!live;
      show.hidden=download.hidden=!j.ready;
      copy.hidden=!j.ready||!j.canCopy;
    }};
  }
  function render(data){
    online=true;
    paired=!!data.paired;
    get('status').textContent=paired?'Connected':'Pairing';
    get('status').classList.toggle('sr-on',paired);
    get('pair').hidden=paired||!!data.check;
    get('waiting').hidden=!data.check;
    get('forget').hidden=paired?page!=='device':!data.check;
    get('privacy').hidden=!paired;
    get('nickname').textContent=data.name||'My phone';
    get('host').textContent=location.host;
    get('check').textContent=data.check||'';
    get('studio').hidden=!paired;
    if(!paired){
      files=[];known='';hideAll();
      if(page!=='create')navigate('create');
      rows.clear();
      get('jobs').replaceChildren();
      get('prompt').value=get('files').value='';
      return;
    }
    const key=JSON.stringify(data.models);
    if(key!==known&&!sending){
      models=data.models;
      known=key;
      selectKind(models.some(m=>m.kind===kind)?kind:models[0]?.kind);
    }
    for(const [id,row] of rows)if(!data.jobs.some(j=>j.id===id)){
      row.cover();row.box.remove();
      rows.delete(id);
    }
    for(const job of [...data.jobs].reverse()){
      if(!rows.has(job.id)){
        const row=rowFor(job);
        rows.set(job.id,row);
        get('jobs').prepend(row.box);
      }
      rows.get(job.id).update(job);
    }
  }
  async function refresh(){
    const stamp=++version;
    try{
      const data=await ask('state');
      if(stamp===version)render(data);
    }catch{
      if(stamp!==version)return;
      online=false;
      hideAll();
      get('status').textContent='Reconnecting…';
      get('status').classList.remove('sr-on');
    }
  }
  get('request').onclick=async()=>{
    const request=get('request');
    request.disabled=true;
    try{
      ++version;
      const data=await ask('pair',{name:get('name').value,code:get('code').value.trim()});
      get('code').value='';
      notify('');
      render(data);
    }catch(e){notify(e.message)}
    finally{request.disabled=false}
  };
  get('forget').onclick=async()=>{
    if(!confirm('Forget this computer and remove access to these jobs?'))return;
    try{
      ++version;
      hideAll();await ask('forget');
      window.StudioAndroid?.forget?.();
      window.webkit?.messageHandlers?.studioForget?.postMessage('forget');
      render({});
      notify('Computer forgotten.');
      alerts.checked=false;
      try{localStorage.removeItem('studio.checkmarks')}catch{}
    }
    catch{notify('Reconnect first, or remove this phone from Studio on your computer.')}
  };
  get('send').onclick=async()=>{
    const m=model();
    if(!m||!paired||sending||!online)return notify('Check the connection and model first.');
    const mode=get('mode').value,prompt=get('prompt').value.trim();
    if(!prompt)return notify('Enter a prompt.');
    if(mode!=='text'&&(!files.length||files.length>limits()))return notify('Select 1 to '+limits()+' references.');
    if(files.some(f=>!f.size||f.size>24*1024*1024))return notify('Check each file is under 24 MB.');
    sending=true;
    get('fields').disabled=true;
    try{
      const refs=[];
      for(const file of files){
        notify('Uploading reference '+(refs.length+1)+' of '+files.length+'…');
        const response=await fetch('/upload',{method:'POST',body:file,headers:{'Content-Type':
          /\.wav$/i.test(file.name)?'audio/wav':file.type},redirect:'error',signal:AbortSignal.timeout(90000)});
        if(!response.ok)throw Error(response.status===429?'Upload busy or full. Try later, or restart the remote.':
          'Check the reference format, size and duration.');
        refs.push((await response.json()).id);
      }
      notify('Sending…');
      await ask('submit',{model:m.id,kind:m.kind,mode,refs,prompt,ratio:get('ratio').value,
        seconds:Number(get('seconds').value),audio:!!m.audio&&get('audio').checked});
      navigate('jobs');notify('Sent to Studio.');
      await refresh();
    }catch(e){notify(e.message+' Check My jobs before retrying.')}
    finally{sending=false;get('fields').disabled=false}
  };
  void (async()=>{while(root.isConnected){await refresh();await wait(document.hidden?12000:paired?2500:1600)}})();
}
if(typeof document!=='undefined'&&document.getElementById('studioPhone'))mountPhone(document.getElementById('studioPhone'));

