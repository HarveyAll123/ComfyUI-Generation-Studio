// This module also runs by itself on the isolated HTTPS companion.
// Desktop actions always go to loopback. Additional workspaces require a per-phone grant.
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
    403:'Check the pairing code or ask the computer owner to enable workspace access.',
    415:'Choose a compatible reference up to 24 MB. Videos and audio must be 2–15 seconds.',
    404:body.op==='attachSaved'?'Chat attachment unavailable. Reopen this draft in Chat or reattach the file.':
      'File unavailable. Refresh the Library and try again.',
    504:'Studio did not answer in time. Refresh before retrying an action.',
    409:'The session changed. Refresh Studio and try again.',
    429:'No open pairing window or too many requests. Check Studio and try again.'
  })[response.status]||'Cannot reach the remote service. Check Studio and your connection.');
  const data=await response.json();
  if(data.error&&!Array.isArray(data.threads))throw Error(data.error);
  return data;
}

// One guide for desktop, the unpaired phone and the connected Device page.
// The tabs only change instructions. Network and pairing actions stay explicit.
function connectionGuide(bridge){
  const guide=element('details',undefined,'sr-guide');
  const summary=element('summary','How to connect');
  const modes=element('div',undefined,'sr-guide-modes');
  modes.setAttribute('role','group');modes.setAttribute('aria-label','Choose a network guide');
  const local=button('Same Wi-Fi / router',()=>select(false));
  local.replaceChildren(element('span','Same Wi-Fi'),document.createTextNode(' / router'));
  const away=button('Different networks',()=>select(true));
  modes.append(local,away);
  const intro=element('p'),steps=element('ol'),tip=element('p',undefined,'sr-guide-tip');
  const stores=element('div',undefined,'sr-guide-stores');
  const android=window.StudioAndroid,ios=window.webkit?.messageHandlers?.studioTailscale;
  const targets=[
    ['download','Computer','https://tailscale.com/download'],
    ['android','Google Play','https://play.google.com/store/apps/details?id=com.tailscale.ipn'],
    ['ios','App Store','https://apps.apple.com/app/tailscale/id1470499037']
  ];
  const links=element('div');
  for(const [id,name,url] of targets){
    if(android&&id!=='android'||ios&&id!=='ios')continue;
    const link=element('a',name);
    link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';
    link.onclick=e=>{
      if(android?.openTailscaleStore){e.preventDefault();android.openTailscaleStore()}
      else if(ios){e.preventDefault();ios.postMessage('open')}
      else if(bridge?.('tailscale-'+id))e.preventDefault();
    };
    links.append(link);
  }
  stores.append(element('strong','Get Tailscale'),links,element('span','Computer · tailscale.com/download'));
  guide.append(summary,modes,intro,stores,steps,tip);
  function select(vpn){
    local.setAttribute('aria-pressed',String(!vpn));away.setAttribute('aria-pressed',String(vpn));
    stores.hidden=!vpn;
    intro.textContent=vpn?'Use mobile data or another Wi-Fi network. Both devices need internet and a private connection through Tailscale.':
      'Use your home router. Your computer can use Wi-Fi or Ethernet. Connect your phone to the same network and avoid guest Wi-Fi. No VPN is needed.';
    const list=[
      ...(vpn?[
        ['Both devices','Install Tailscale and sign in with the same account on both devices. Allow the VPN connection on your phone. Check that the computer appears online in Tailscale on your phone.'],
        ['Computer','Find the computer’s 100.x address in Tailscale. Use the computer’s address, even when setting up the phone.'],
      ]:[]),
      ['Computer',vpn?'Open Phone in Studio. Under Private network, select the computer’s Tailscale address, then Enable remote.':
        'Open Phone in Studio. Under Private network, choose the computer’s Wi-Fi or Ethernet address, then Enable remote.'],
      ['Phone','Open Studio Remote. Enter the full HTTPS address shown on the computer and tap Connect. Compare the entire fingerprint with Verify certificate on the computer. Stop if they differ.'],
      ['Computer','Choose Pair a phone. The eight-digit code works once and expires in two minutes.'],
      ['Phone','Enter the code and your phone name. Tap Request access. Keep the six-digit number on screen.'],
      ['Computer','Approve only if the six digits match. For Chat, Director and Library, choose Trusted devices → Enable workspace for your own phone.'],
      ['Next time','Keep Studio running. Tap your saved computer in Studio Remote. Reconnect when Studio opens can start the remote automatically.']
    ];
    steps.replaceChildren(...list.map(([where,what])=>{
      const step=element('li');step.append(element('strong',where),element('span',what));return step;
    }));
    tip.textContent=vpn?'Keep Tailscale connected on both devices, even at home. Use the same saved 100.x address. Never forward ports to the internet.':
      'No connection? Check both devices are on the same router, choose Rescan on the computer and check the address. Use Different networks when away.';
  }
  select(false);
  return guide;
}

export function mountRemote(root,api){
  const client=crypto.randomUUID();
  const pendingEvents=[];
  function outcome(kind,status,sourceId=''){
    if(!running||!state?.devices?.some(d=>d.workspace))return;
    // The service already sees phone job transitions. Do not replay them or the
    // intermediate clips of a multi-part Chat render as separate alerts.
    if(sourceId?.startsWith('phone:'))return;
    const part=/^chat:[^:]+:(\d+):(\d+)$/.exec(sourceId);
    if(status==='completed'&&part&&Number(part[1])+1<Number(part[2]))return;
    pendingEvents.push({id:crypto.randomUUID(),kind,status});
    if(pendingEvents.length>64)pendingEvents.shift();
  }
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
    '</div><div class="sr-card"><h2>Trusted devices</h2><div data-sr="devices"></div><p>Basic access includes Create and the phone’s own jobs. Workspace access lets the phone manage all chats, including hidden chats, edit projects, follow the queue and download originals and saved prompts from the Studio Library. Only enable it on your own devices.</p></div></div>'+
    '<div class="sr-card" data-sr="pair" hidden><div class="sr-line"><img data-sr="qr" hidden alt="Pairing QR code"><div class="sr-flex">'+
    '<h2>Scan with your phone</h2><p>Or open the address above and enter this code. Verify the certificate fingerprint before pairing. Stop if it differs.</p>'+
    '<b class="sr-number" data-sr="code"></b><p data-sr="seconds"></p></div></div></div>'+
    '<div class="sr-card" data-sr="pending" hidden><h2>Approve this phone?</h2><p data-sr="name"></p>'+
    '<p>Only approve if this number matches the one on your phone.</p><b class="sr-number" data-sr="check"></b>'+
    '<div class="sr-actions"><button class="sr-main" data-sr="approve">Approve</button><button data-sr="deny">Decline</button></div></div>'+
    '<p class="sr-note">Privacy is on by default on each phone. Phone previews never uncover your desktop. References and results stay in ComfyUI’s input and output folders.</p></div>';
  const get=k=>root.querySelector('[data-sr="'+k+'"]');
  get('warning').before(connectionGuide(api.bridge));
  function warning(value){
    get('warning').hidden=!value;
    get('warning').textContent=value||'';
  }
  function paint(data){
    state=data;
    running=data.enabled&&data.owner!==false;
    if(!running)pendingEvents.length=0;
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
    const devices=JSON.stringify([running,data.devices]);
    if(devices!==lastDevices){
      lastDevices=devices;
      get('devices').replaceChildren(...data.devices.map(({id,name,workspace})=>{
        const row=element('div',undefined,'sr-line sr-device');
        row.append(element('strong',name),button('Remove',()=>action('revoke',{id})));
        const toggle=button(workspace?'Disable workspace':'Enable workspace',()=>{
          if(!workspace&&!confirm('Allow '+name+' to read and delete chats, including hidden chats, download Library originals, edit projects and start jobs?'))return;
          action('access',{device:id,allow:!workspace});
        });
        toggle.disabled=!running;
        row.append(element('span',workspace?'Workspace access':'Basic access',workspace?'sr-on':''),toggle);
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
      // An automatic reconnect can happen before the user ever opens the Phone tab.
      // Discover audio once per connection, without loading the desktop library.
      try{await api.loadAudioModels?.()}catch(e){warning(e.message)}
      while(running){
        const stamp=revision;
        try{
          const models=api.models().filter(m=>['image','video','audio'].includes(m.kind));
          const jobs=api.jobs().filter(j=>j.sourceId?.startsWith('phone:')).slice(0,400)
            .map(({id,status,progress,file,sourceId})=>({id,status,progress,sourceId,
            file:file&&{filename:file.filename,subfolder:file.subfolder}}));
          const events=pendingEvents.slice();
          const next=await call('sync',{models,jobs,acks,busy:api.busy(),events});
          const sent=pendingEvents.indexOf(events.at(-1));
          if(sent>=0)pendingEvents.splice(0,sent+1);
          acks={};
          if(stamp===revision)paint(next);
          if(!running)break;
          for(const command of next.commands){
            const {ticket,task,spec,jobId}=command;
            if(['chat','director','recipe','queue','attachSaved'].includes(task)){
              // Keep normal queue sync and revocations moving during slow desktop work.
              const identity={device:command.owner,revision:command.revision};
              const check=()=>call('workspace-check',identity);
              void (async()=>{
                let reply;
                try{
                  reply=await api.phoneCommand(task,spec,check,command.owner);
                  if(!reply||new TextEncoder().encode(JSON.stringify(reply)).length>235000)
                    throw Error('Response too large. Try a shorter conversation or project.');
                }catch(e){
                  const message=String(e.message||'Request failed.');
                  reply={error:/[\\\/]|https?:|file:/i.test(message)?'Studio could not complete the request. Check the computer.':message.slice(0,240)};
                }
                await call('reply',{...identity,ticket,reply});
              })().catch(()=>{ /* The caller may have disconnected or lost access. */ });
              continue;
            }
            try{
              if(task==='cancel')acks[ticket]={canceled:await api.cancel(jobId)};
              else if(task==='submit'){
                const verify=()=>call('verify',{ticket,device:command.owner});
                acks[ticket]={id:await api.submit(spec,'phone:'+ticket,verify,command.owner)};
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
  return {refresh,outcome};
}

function mountPhone(root){
  const ask=(op,data={})=>post('/phone',{op,...data});
  // One in-memory snapshot per active workspace. Each poll still requires
  // a fresh authorization and desktop lookup before restoring unchanged fields.
  const snapshots=new Map();
  let previews=false,accessEpoch=0;
  const thumbnail=id=>previews?'/result/'+encodeURIComponent(id)+'?preview=1':'';
  async function snapshot(op,body={},current=()=>true){
    const old=snapshots.get(op),epoch=accessEpoch;
    const reply=await ask(op,{...body,known:old?.versions||{}});
    if(reply.versions){
      const fields={};
      for(const [key,signature] of Object.entries(reply.versions)){
        if(key==='access')continue;
        if(!Object.hasOwn(reply,key)){
          if(old?.versions[key]!==signature)throw Error('Refresh to get the latest changes.');
          reply[key]=old.fields[key];
        }
        fields[key]=reply[key];
      }
      if(current()&&epoch===accessEpoch)
        snapshots.set(op,{fields,versions:reply.versions});
    }
    return reply;
  }
  root.innerHTML=`
    <main class="sr-shell">
      <header class="sr-line"><div class="sr-brand"><svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true">
        <rect width="36" height="36" rx="10" fill="#d0fa65"/><path fill="#202318" d="M7 21 15 9h5l-8 12zm5 6L24 9h5L17 27zm9 0 8-12v8l-3 4z"/></svg>
        <div>Studio<small data-sr="status">Connecting…</small></div></div>
        <div class="sr-line"><button data-sr="privacy" aria-pressed="true" hidden><svg viewBox="0 0 24 24"><path d="M12 2 4 5v6q0 6 8 11 8-5 8-11V5Z"/><path d="M8 11l3 3 5-5"/></svg><span>Privacy on</span></button>
        <button data-sr="device" aria-label="Device settings" hidden><svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/></svg></button></div>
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
          <h1>Create</h1><div class="sr-kinds" aria-label="Media type" data-sr="kinds"></div>
          <fieldset data-sr="fields"><label>Model<select data-sr="models"></select></label>
          <div class="sr-grid"><label data-sr="input">Input<select data-sr="mode"></select></label>
          <label data-sr="shape">Aspect ratio<select data-sr="ratio"></select></label>
          <label data-sr="duration">Duration<select data-sr="seconds"></select></label>
          <label data-sr="sound" class="sr-tick"><input data-sr="audio" type="checkbox">With sound</label></div>
          <details class="sr-advanced"><summary>Generation settings</summary><div class="sr-grid">
            <label data-sr="sizeLabel">Resolution<select data-sr="pixels"></select></label>
            <label data-sr="qualityLabel">Quality<select data-sr="steps"></select></label>
            <label data-sr="formatLabel">Audio format<select data-sr="format"></select></label>
            <label>Seed<input type="text" inputmode="numeric" data-sr="seed" maxlength="15" placeholder="Random each time"></label>
          </div></details>
          <div data-sr="references">
            <div class="sr-line"><strong>References</strong><button data-sr="peek" hidden>Show previews</button></div>
            <div data-sr="tags"></div>
            <label class="sr-picker">＋ Add references<input type="file" data-sr="files" multiple></label>
            <p data-sr="hint" class="sr-fine"></p></div>
          <label class="sr-prompt-field">Prompt<textarea data-sr="prompt" rows="4" maxlength="4000" placeholder="Describe what you want to create…" autocomplete="off"></textarea></label>
          <button data-sr="send" class="sr-main">Generate</button></fieldset>
          <p data-sr="empty" hidden>Open Models on the computer and finish setup for a local model.</p>
        </section>
        <section data-page="chat" data-sr="chat" hidden></section>
        <section data-page="director" data-sr="director" hidden></section>
        <section data-page="library" hidden>
          <div class="sr-line"><h1>Library</h1><button data-sr="refreshLibrary">Refresh</button></div>
          <label class="sr-talk-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input data-sr="find" type="search" maxlength="128" placeholder="Search your library" aria-label="Search filenames"></label>
          <div class="sr-library-order"><p role="status" class="sr-fine" data-sr="libraryCount">From this computer</p>
          <label>Sort by<select data-sr="sort"><option value="new">Newest</option><option value="old">Oldest</option><option value="az">A to Z</option><option value="za">Z to A</option></select></label></div>
          <div data-sr="results"></div><div class="sr-line" data-sr="pages" hidden><button data-sr="prev">Previous</button><button data-sr="next">Next</button></div>
        </section>
        <section data-page="jobs" hidden><div class="sr-line"><h1>Jobs</h1><button data-sr="hide">Hide all</button></div>
          <div data-sr="queue" hidden></div><h2>From this phone</h2>
          <div data-sr="jobs"></div>
          <p class="sr-fine">Download saves the original with any embedded metadata. Phone copy saves a smaller JPEG or MP4 while Studio is idle.</p>
        </section>
        <section data-page="device" hidden><h1>Device</h1><div class="sr-card">
          <h2 data-sr="nickname"></h2><p data-sr="host"></p><p class="sr-on" data-sr="access"></p>
          <p>Keep Studio open on your computer. Use the same private network or your private VPN when away.</p>
          </div><div class="sr-card" data-sr="alerts" hidden>
          <label class="sr-tick"><input type="checkbox" data-sr="notify">Notifications</label>
          <p data-sr="alertHint">Receive updates while connected. Prompts and previews stay private.</p>
          <div class="sr-tone"><span>✓</span>Generation complete</div>
          <div class="sr-tone"><span>✕</span>Request failed</div>
          <div class="sr-tone"><span>↩</span>Chat reply</div></div>
          <div class="sr-card"><h2>Privacy</h2><p>When Privacy is on, tap Show for each result or reference preview. Switching apps covers them again. Downloads stay on this phone.</p><p data-sr="captureNote"></p></div>
        </section>
        <nav aria-label="Studio remote">
          <button data-tab="create"><svg viewBox="0 0 24 24"><path d="M10 3l2.5 6.5L19 12l-6.5 2.5L10 21l-2.5-6.5L1 12l6.5-2.5ZM20 2v6m-3-3h6"/></svg>Create</button>
          <button data-tab="chat" data-full hidden><svg viewBox="0 0 24 24"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2ZM8 9h8m-8 4h5"/></svg>Chat</button>
          <button data-tab="director" data-full hidden><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 4l4 5m2-5 4 5m-7 3 4 2-4 2Z"/></svg>Director</button>
          <button data-tab="library" data-full hidden><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>Library</button>
          <button data-tab="jobs"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 9h10M7 14h6"/></svg>Jobs</button>
          <button data-tab="device" data-basic><svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/></svg>Device</button>
        </nav>
      </div><button data-sr="forget" hidden>Forget this computer</button>
    </main>`;
  const get=k=>root.querySelector('[data-sr="'+k+'"]');
  const shell=root.querySelector('.sr-shell');
  get('pair').querySelector('h1').after(connectionGuide());
  get('access').closest('.sr-card').after(connectionGuide());
  get('captureNote').textContent=window.StudioAndroid?.screenshotPrivacy?
    'Privacy on blocks screenshots in this app. Turn it off to take a screenshot while connected.':
    window.webkit?.messageHandlers?.studioPrivacy?
      'Privacy on covers Studio during screen sharing or recording. iOS can still capture a screenshot of whatever is visible.':
      'Screenshots may include anything visible on this screen.';
  const privacyHome=get('privacy').parentElement;
  // Android uses adjustResize. Safari can shrink just its visual viewport.
  function sizeChat(){
    if(!shell.classList.contains('sr-chat-mode'))return;
    const viewport=window.visualViewport;
    const zoomed=viewport&&Math.abs(viewport.scale-1)>.01;
    const height=viewport&&!zoomed?viewport.height:innerHeight;
    shell.classList.toggle('sr-short',height<=540);
    shell.classList.toggle('sr-tiny',height<270&&get('chat').contains(document.activeElement));
    shell.style.setProperty('--visible-height',height+'px');
    shell.style.setProperty('--visible-top',(viewport&&!zoomed?viewport.offsetTop:0)+'px');
  }
  window.visualViewport?.addEventListener('resize',sizeChat);
  window.visualViewport?.addEventListener('scroll',sizeChat);
  window.addEventListener('resize',sizeChat);
  get('chat').addEventListener('focusout',()=>requestAnimationFrame(sizeChat));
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
  let workspace=false,phoneChat,phoneDirector,libraryEpoch=0,offset=0,findTimer,queueTimer,queueEpoch=0;
  const libraryRows=[];
  const ui=mountPhoneControls(root,{
    notify,models:()=>models,workspace:()=>workspace&&online,privacy:()=>privacy,
    library:data=>ask('library',data),thumbnail
  });
  const decorate=(target,key)=>target.prepend(ui.icon(key));
  for(const [name,key] of [['refreshLibrary','refresh'],['hide','shield']])decorate(get(name),key);
  for(const [i,key] of ['pc','bell','shield'].entries())
    decorate(get('studio').querySelectorAll('[data-page=device] .sr-card')[i],key);
  function previewUrl(file,urls){
    if(file.libraryId){
      if(previews&&/\.(png|webp|jpe?g)$/i.test(file.name))return thumbnail(file.libraryId);
      return '/result/'+encodeURIComponent(file.libraryId);
    }
    const url=URL.createObjectURL(file);urls.push(url);return url;
  }
  async function uploadFile(file){
    if(!paired||!online)throw Error('Reconnect to Studio before uploading.');
    if(file.savedId||file.inputId){
      if(!workspace)throw Error('Reconnect to Chat before using its attachments.');
      if(file.inputId)return file.inputId;
      // A previous session's Chat file must be resolved by the PC anew
      // for every generation. Never send its saved handle as an upload ID.
      const {id}=await ask('attachSaved',{id:file.savedId});
      if(!id)throw Error('Reopen this draft in Chat or reattach the missing file.');
      return id;
    }
    if(file.libraryId){
      if(!workspace)throw Error('Reconnect to your PC Library.');
      return (await ask('attach',{id:file.libraryId})).id;
    }
    const response=await fetch('/upload',{method:'POST',body:file,headers:{'Content-Type':
      /\.wav$/i.test(file.name)?'audio/wav':file.type},redirect:'error',signal:AbortSignal.timeout(90000)});
    if(!response.ok)throw Error(response.status===429?'Upload busy or full. Try later, or restart the remote.':
      'Check the reference format, size and duration.');
    return (await response.json()).id;
  }
  const workspaceApi=op=>({
    attach:ui.attach,confirm:ui.confirm,icon:ui.icon,previewUrl,thumbnail,mentions:ui.mentions,referenceField:ui.referenceField,
    jobs:()=>navigate('jobs'),director:review=>navigate('director',review),
    sync:ui.sync,openDraft:reuseDraft,
    videoDescription:typeof phoneDraftPlan==='function'?phoneDraftPlan.videoDescription:undefined,
    draftPlan:(text,refs,manual)=>typeof phoneDraftPlan==='function'?phoneDraftPlan(text,refs,models,manual):undefined,
    call(request){
      if(!paired||!online||!workspace)throw Error('Reconnect to Studio and check workspace access.');
      if(['preview','previewTag'].includes(request.action))return ask(op,{request});
      return snapshot(op,{request});
    },
    notify,models:()=>models,privacy:()=>privacy,upload:uploadFile,library:()=>navigate('library'),device:()=>navigate('device'),
    result(item){
      const row=rowFor({...item,model:item.kind});
      row.update({...item,ready:true});
      return row;
    }
  });
  function setAccess(allowed){
    if(allowed===workspace)return;
    workspace=allowed;
    for(const el of root.querySelectorAll('[data-full]'))el.hidden=!workspace;
    root.querySelector('[data-basic]').hidden=workspace;
    get('device').hidden=!workspace;
    if(!allowed){
      files=files.filter(file=>!file.libraryId&&!file.posterRequest);
      hideAll();phoneChat?.reset();phoneDirector?.reset();
      get('results').replaceChildren();get('queue').replaceChildren();get('queue').hidden=true;
      get('find').value='';offset=0;clearTimeout(findTimer);
      libraryRows.length=0;
      if(['chat','director','library'].includes(page))navigate('create');
    }
  }
  function openWorkspace(onChat){
    if(!paired||!online||document.hidden||suspended)return;
    if(!privacy&&page==='create'&&files.length){preview=true;paintFiles()}
    if(!privacy&&page==='jobs')for(const row of rows.values())row.reveal();
    if(!workspace)return;
    if(page==='chat'){
      phoneChat??=mountPhoneChat(get('chat'),workspaceApi('chat'));
      const head=get('chat').querySelector('.sr-talk-head');
      if(head&&get('privacy').parentElement!==head)head.insertBefore(get('privacy'),head.querySelector('[data-chat=new]'));
      if(typeof onChat==='function')onChat();
      else void phoneChat.refresh();
    }
    if(page==='director'){
      phoneDirector??=mountPhoneDirector(get('director'),workspaceApi('director'));
      void phoneDirector.refresh(onChat);
    }
    if(page==='library')void showLibrary(offset);
    if(page==='jobs')void queueStatus();
  }
  async function queueStatus(){
    if(!workspace||page!=='jobs'||!online||document.hidden)return;
    clearTimeout(queueTimer);
    const epoch=++queueEpoch,box=get('queue');
    box.hidden=false;box.classList.add('sr-card');
    try{
      const state=await ask('queue');
      if(epoch!==queueEpoch)return;
      const header=element('div',undefined,'sr-queue-heading');
      const count=element('span',state.jobs.length+' active');
      const open=button('Open Library',()=>navigate('library'));
      decorate(open,'grid');
      header.append(element('strong','PC queue'),count,open);
      box.replaceChildren(header);
      for(const job of state.jobs){
        const item=element('div',undefined,'sr-queue-item');
        item.append(element('p',job.source+' · '+job.kind+' · '+job.status+
          (job.status==='running'?' '+Math.round(job.progress)+'%':''),'sr-fine'));
        if(job.status==='running'){
          const progress=element('progress');progress.max=100;progress.value=job.progress||0;
          progress.setAttribute('aria-label',job.kind+' progress');item.append(progress);
        }
        box.append(item);
      }
    }catch(e){if(epoch===queueEpoch)box.textContent=e.message}
    if(epoch===queueEpoch)queueTimer=setTimeout(queueStatus,5000);
  }
  async function reuseDraft(recipe,active=()=>true){
    const target=models.find(m=>m.id===recipe.model&&m.kind===recipe.kind&&m.modes.includes(recipe.mode));
    if(!target)return notify('The original model or mode is unavailable. You can still copy the prompt.');
    if(sending)return notify('Wait for the current submission to finish.');
    if((files.length||get('prompt').value)&&!await ui.confirm('Replace your current Create draft?','Replace'))return;
    if(!active()||!paired||!workspace||!online||suspended||document.hidden||sending)return;
    if(!models.includes(target))return notify('Models changed. Open the draft again.');
    selectKind(target.kind);get('models').value=target.kind+':'+target.id;setModel();
    get('mode').value=recipe.mode;setMode();
    const s=recipe.settings||{};
    function set(key,value){
      const control=get(key);
      if([...control.options].some(o=>o.value===String(value)))control.value=value;
    }
    if(!s.autoRatio)set('ratio',s.ratio);
    if(!s.autoDuration)set('seconds',s.seconds);
    if(recipe.mode==='edit')set('pixels',s.editResolution);
    else if(!s.autoResolution){
      if(target.kind==='image')set('pixels',s.pixels);
      if(target.kind==='video'&&s.draft!=null)set('pixels',s.draft?'draft':'native');
    }
    set('steps',s.flashSteps||s.steps);set('format',s.format);
    get('seed').value=/^\d{1,15}$/.test(String(s.seed))?s.seed:'';
    get('audio').checked=!!(target.audio&&s.audio);
    get('prompt').value=recipe.prompt;
    if(recipe.files?.length){
      addReferences(recipe.files);
      if(files.length!==recipe.files.length)return;
    }else createField.update(files);
    ui.sync();
    navigate('create');
    notify(recipe.references?'Draft restored. Reattach any missing references before generating.':'Draft restored. Review it before generating.');
  }
  function sendToChat(item){
    const chat=workspaceApi('chat');
    ui.sendToChat(item,async(thread,hidden)=>{
      const next=await chat.call({action:'state',thread,hidden});
      if(!Array.isArray(next?.threads)||next.thread!==thread||!!next.hidden!==hidden)
        throw Error('Chat changed. Reopen the conversation list.');
      return next;
    },(next,file)=>{
      if(!workspace||!online||!paired||page!=='library'||document.hidden||suspended)return;
      phoneChat??=mountPhoneChat(get('chat'),chat);
      const activate=phoneChat.prepareTransfer(next,file);
      navigate('chat',activate);
    });
  }
  function libraryCard(item,epoch){
    const row=rowFor({...item,model:item.name,status:'completed',ready:true});
    libraryRows.push(row);
    row.update({status:'completed',ready:true});
    if(!privacy)row.reveal();
    const actions=row.box.querySelector('.sr-actions');
    const detail=element('div');
    const load=button('Prompt',async()=>{
      if(detail.childElementCount){detail.hidden=!detail.hidden;return}
      load.disabled=true;
      try{
        const recipe=await ask('recipe',{id:item.id});
        if(epoch!==libraryEpoch)return;
        const prompt=element('p',recipe.prompt,'sr-prompt');
        const copy=button('Copy prompt',async()=>{
          try{await navigator.clipboard.writeText(recipe.prompt);notify('Prompt copied.')}
          catch{notify('Touch and hold the prompt to copy it.')}
        });
        const use=button('Use as draft',()=>reuseDraft(recipe));
        const bar=element('div',undefined,'sr-actions');bar.append(copy,use);
        detail.append(prompt,bar);
      }catch(e){if(epoch===libraryEpoch)notify(e.message)}
      finally{load.disabled=false}
    });
    const send=button('Send to Chat',()=>sendToChat(item),'sr-chat-transfer');
    decorate(send,'chat');send.setAttribute('aria-haspopup','dialog');
    actions.classList.add('sr-library-actions');
    actions.append(load,send);
    if(!ui.chatReference(item)){
      send.disabled=true;
      row.box.append(element('small','Chat supports media up to 96 MB.','sr-fine'));
    }
    row.box.append(detail);
    row.box.querySelector('strong').before(element('small',item.kind+' · '+
      (item.size/1048576).toFixed(2)+' MB','sr-kicker'));
    return row.box;
  }
  async function showLibrary(start=0){
    if(page!=='library'||!workspace||!paired||!online||document.hidden)return;
    const epoch=++libraryEpoch;
    clearTimeout(findTimer);
    for(const row of libraryRows)row.cover();
    libraryRows.length=0;
    get('results').replaceChildren();get('libraryCount').textContent='Checking the PC Library…';
    get('pages').hidden=true;
    get('prev').disabled=get('next').disabled=true;
    try{
      const result=await ask('library',{offset:start,sort:get('sort').value,kind:libraryKind,search:get('find').value.trim()});
      if(epoch!==libraryEpoch)return;
      if(!result.items.length&&start>0)return showLibrary(0);
      offset=start;
      get('libraryCount').textContent=result.total?(result.total>20?(offset+1)+'–'+(offset+result.items.length)+' of ':'')+
        result.total+(result.total===1?' file':' files')+' on your PC':'No matching Studio files.';
      get('pages').hidden=result.total<=20;
      get('results').replaceChildren(...result.items.map(item=>libraryCard(item,epoch)));
      get('prev').disabled=offset===0;get('next').disabled=offset+result.items.length>=result.total;
    }catch(e){if(epoch===libraryEpoch)get('libraryCount').textContent=e.message}
  }
  let libraryKind='all';
  get('libraryCount').parentElement.before(ui.mediaFilter(kind=>{libraryKind=kind;void showLibrary(0)}));
  get('sort').onchange=()=>showLibrary(0);
  get('find').oninput=()=>{clearTimeout(findTimer);findTimer=setTimeout(()=>showLibrary(),280)};
  get('refreshLibrary').onclick=()=>showLibrary(0);
  for(const [name,step] of [['prev',-20],['next',20]])get(name).onclick=()=>{
    window.scrollTo(0,0);void showLibrary(Math.max(0,offset+step));
  };
  get('device').onclick=()=>navigate(page==='device'?'create':'device');
  const alerts=get('notify'),android=window.StudioAndroid,ios=window.webkit?.messageHandlers?.studioNotifications;
  const nativeAlerts=android?.notifications?action=>android.notifications(action):ios?action=>ios.postMessage(action):null;
  let cursor,eventPending=false,lastCheck=0,alertRevision=0;
  function updateAlerts(enabled){
    if(enabled!==alerts.checked||!enabled){cursor=undefined;alertRevision++;lastCheck=0}
    alerts.checked=enabled;
    if(enabled&&paired)void checkEvents();
  }
  if(nativeAlerts){
    get('alerts').hidden=false;
    get('alertHint').textContent='Three different sounds for updates while connected. No prompts or previews.'+
      (ios?' iOS may pause delivery while the app is in the background.':'');
    window.studioNotificationStatus=enabled=>updateAlerts(enabled===true);
    alerts.onchange=()=>nativeAlerts(alerts.checked?'enable':'disable');
    nativeAlerts('status');
  }else if(window.isSecureContext&&'Notification' in window&&'serviceWorker' in navigator){
    get('alerts').hidden=false;
    try{alerts.checked=Notification.permission==='granted'&&localStorage.getItem('studio.checkmarks')==='1'}catch{}
    alerts.onchange=async()=>{
      try{
        if(alerts.checked){
          if(await Notification.requestPermission()!=='granted')throw Error();
          await navigator.serviceWorker.register('/notify.js');
        }
        localStorage.setItem('studio.checkmarks',alerts.checked?'1':'0');
        updateAlerts(alerts.checked);
      }catch{
        updateAlerts(false);
        notify('This browser blocks alerts. Check progress in Jobs.');
      }
    };
  }
  async function checkEvents(included){
    // Android polls the same feed natively, even when WebView timers pause.
    if(android?.notifications||!alerts.checked||!paired||!online||eventPending||!included&&Date.now()-lastCheck<3500)return;
    const revision=alertRevision;
    eventPending=true;lastCheck=Date.now();
    try{
      const page=included||await ask('events',{since:cursor});
      if(!paired||!alerts.checked||revision!==alertRevision||!Number.isSafeInteger(page.cursor))return;
      const since=cursor;
      if(since!==undefined&&page.cursor<=since)return;
      cursor=page.cursor;
      if(since===undefined)return;
      const kinds=new Set();
      for(const e of page.events||[]){
        if(e.id<=since||e.id>cursor)continue;
        if(e.status==='failed')kinds.add('failure');
        if(e.status==='completed')kinds.add(e.kind==='chat'?'chat':'success');
      }
      for(const k of kinds){
        if(ios){ios.postMessage(k);continue}
        const title={failure:'✕ Request failed',chat:'New Chat reply',success:'✓ Generation complete'}[k];
        const reg=await navigator.serviceWorker.getRegistration('/');
        if(reg?.active&&paired&&alerts.checked&&revision===alertRevision)
          await reg.showNotification(title,{tag:k+'-'+cursor,body:'Open Studio Remote for details.'});
      }
    }catch{/* Background alerts never block the generation queue. */}
    finally{eventPending=false}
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
    const m=model(),video=m.kind==='video',h3=video&&['hyperflow','h3'].includes(m.id);
    const sizes=mode==='edit'?m.editSizes:m.sizes;
    get('sizeLabel').hidden=video?!(h3||m.id==='pika'||m.id==='ltx-2.5'):!sizes?.length;
    choose(get('pixels'),video?[['','Auto'],['native','Native'],['draft','Draft']]:
      [['','Auto'],...(sizes||[]).map(v=>[v,v+' px'])],'');
    get('qualityLabel').hidden=!h3;
    choose(get('steps'),[['','Model default'],...(m.id==='hyperflow'?[4,6,8]:[16,20,25,50]).map(v=>[v,v+' steps'])],'');
    get('formatLabel').hidden=m.kind!=='audio'||!m.formats?.length;
    choose(get('format'),(m.formats||[]).map(f=>[f,f.toUpperCase()]),m.formats?.[0]);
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
    choose(get('seconds'),[...(m.kind!=='image'?[['auto','Auto']]:[]),...(m.seconds||[]).map(n=>[n,n+' s'])],'auto');
    setMode();
  }
  get('models').onchange=setModel;
  get('mode').onchange=setMode;
  let files=[],urls=[],preview=false,privacy=true,page='create',kind='image',suspended=false;
  const createField=ui.referenceField(root.querySelector('[data-page=create]'),get('prompt'),{
    async poster(tag,el,file){
      if(!file?.posterRequest||!workspace||privacy)return;
      const result=await ask('chat',{request:file.posterRequest});
      if(result.tag===file.posterRequest.tag)return {...result,tag};
    }
  });
  try{privacy=localStorage.getItem('studio.phone.privacy')!=='off'}catch{}
  function clearPreviews(){
    for(const e of get('tags').querySelectorAll('video,audio')){e.pause();e.removeAttribute('src');e.load()}
    get('tags').replaceChildren();
    for(const url of urls)URL.revokeObjectURL(url);
    urls=[];
  }
  // A transferred upload may outlive the local gallery File. Preview only
  // the same bounded poster that Chat is allowed to show for this reference.
  async function savedPreview(row,file){
    try{
      const result=await ask('chat',{request:file.posterRequest});
      if(!row.isConnected||!workspace||!preview||page!=='create'||suspended||document.hidden||
         result.tag!==file.posterRequest.tag||!result.poster||result.poster.length>=160000)return;
      const image=element('img');image.alt=file.name;
      const bytes=Uint8Array.from(atob(result.poster),ch=>ch.charCodeAt(0));
      image.src=previewUrl(new Blob([bytes],{type:'image/jpeg'}),urls);
      row.append(image);
    }catch{/* The name stays visible if a saved preview is unavailable. */}
  }
  function paintFiles(){
    clearPreviews();
    get('peek').hidden=!files.length;
    get('peek').textContent=preview?'Hide previews':'Show previews';
    createField.update(files).forEach(({file,type,tag},i)=>{
      const row=element('div',undefined,'sr-ref'),chip=createField.tagButton(tag);
      const role=get('mode').value==='frames'?(i?'Last · ':'First · '):'';
      const remove=button('×',()=>{createField.remove(files,i);paintFiles()});
      remove.setAttribute('aria-label','Remove '+file.name);
      row.append(chip,element('span',role+file.name),remove);
      if(preview&&page==='create'&&!suspended&&!document.hidden){
        if(file.posterRequest&&!file.local){
          if(type!=='Audio'&&workspace)void savedPreview(row,file);
          get('tags').append(row);
          return;
        }
        const media=element(type==='Image'?'img':type.toLowerCase());
        if(type!=='Image'){media.controls=true;media.playsInline=true;media.preload='metadata'}
        if(file.libraryId&&previews&&type!=='Image'){
          media.preload='none';
          if(type==='Video')media.poster=thumbnail(file.libraryId);
        }
        media.src=previewUrl(file.local||file,urls);row.append(media);
      }
      get('tags').append(row);
    });
  }
  get('peek').onclick=()=>{preview=!preview;paintFiles()};
  function addReferences(added){
    if(!added.length)return;
    const omni=get('mode').value==='omni',clips=omni&&model()?.videoRefs!==false;
    const sound=clips&&model()?.audioRefs!==false;
    if(added.some(f=>!/\.(png|jpg|jpeg|webp)$/i.test(f.name)&&
        !(clips&&/\.mp4$/i.test(f.name))&&!(sound&&/\.wav$/i.test(f.name))))
      return notify('Choose JPG, PNG or WebP'+(clips?', H.264 MP4':'')+(sound?' or PCM WAV':'')+' for this mode.');
    if(added.length+files.length>limits())return notify('Choose up to '+limits()+' files.');
    if(added.some(f=>!f.size||f.size>24*1024*1024))return notify('Each file must be under 24 MB.');
    const all=[...files,...added];
    if(omni&&(all.filter(f=>/\.mp4$/i.test(f.name)).length>3||all.filter(f=>/\.wav$/i.test(f.name)).length>3||
        all.filter(f=>/\.(png|jpg|jpeg|webp)$/i.test(f.name)).length>9))
      return notify('Omni allows up to 9 images, 3 videos and 3 audio clips within the total limit.');
    files.push(...added);preview=!privacy;paintFiles();notify('');
  }
  get('files').onchange=()=>{
    const added=Array.from(get('files').files);get('files').value='';addReferences(added);
  };
  ui.attach(get('files'),addReferences,()=>Math.max(0,limits()-files.length),()=>get('models').value+' '+get('mode').value);
  function hideAll(){
    ++accessEpoch;snapshots.delete('chat');snapshots.delete('director');
    ui.close();
    preview=false;paintFiles();
    phoneChat?.cover();phoneDirector?.cover();
    ++libraryEpoch;++queueEpoch;clearTimeout(queueTimer);clearTimeout(findTimer);
    for(const row of libraryRows)row.cover();
    for(const row of rows.values())row.cover();
  }
  // The native activity may pause for the system picker without a visibility event.
  window.studioCover=()=>{suspended=true;hideAll()};
  async function resumeWorkspace(){
    const connected=online;
    await refresh();
    // render already opens the active workspace on a fresh connection.
    if(connected)openWorkspace();
  }
  window.studioResume=()=>{
    if(document.hidden||!suspended)return;
    suspended=false;
    void resumeWorkspace();
  };
  let lastCapture;
  function syncCapture(){
    const blocked=privacy||!paired||!online;
    if(lastCapture===blocked)return;
    window.StudioAndroid?.screenshotPrivacy?.(blocked);
    window.webkit?.messageHandlers?.studioPrivacy?.postMessage(blocked?'on':'off');
    lastCapture=blocked;
  }
  function privacyLabel(){
    syncCapture();
    get('privacy').setAttribute('aria-pressed',String(privacy));
    get('privacy').querySelector('span').textContent=privacy?'Privacy on':'Privacy off';
  }
  get('privacy').onclick=()=>{
    privacy=!privacy;
    try{localStorage.setItem('studio.phone.privacy',privacy?'on':'off')}catch{}
    privacyLabel();hideAll();openWorkspace();notify(privacy?'Previews covered.':'Previews are visible.');
  };
  privacyLabel();
  function navigate(name,onChat){
    if(name==='chat'&&!online)return notify('Reconnecting to Studio. Try again in a moment.');
    if(name!==page){hideAll();notify('');window.scrollTo(0,0)}
    page=name;
    shell.classList.toggle('sr-chat-mode',page==='chat');
    if(page!=='chat')shell.classList.remove('sr-short','sr-tiny');
    if(page!=='chat'&&get('privacy').parentElement!==privacyHome)privacyHome.prepend(get('privacy'));
    for(const el of root.querySelectorAll('[data-page]'))el.hidden=el.dataset.page!==name;
    for(const el of root.querySelectorAll('[data-tab]'))el.setAttribute('aria-pressed',String(el.dataset.tab===name));
    get('forget').hidden=page!=='device';
    openWorkspace(onChat);
    if(page==='chat')sizeChat();
  }
  for(const el of root.querySelectorAll('[data-tab]'))el.onclick=()=>navigate(el.dataset.tab);
  navigate('create');
  get('hide').onclick=()=>{for(const row of rows.values())row.cover()};
  window.addEventListener('pagehide',window.studioCover);
  window.addEventListener('pageshow',e=>{if(e.persisted)window.studioResume()});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)window.studioCover();
    else if(suspended)window.studioResume();
    else void resumeWorkspace();
  });
  function selectKind(next){
    kind=next;
    const select=get('models');
    choose(select,models.filter(m=>m.kind===kind).map(m=>[m.kind+':'+m.id,m.name]),select.value);
    get('kinds').replaceChildren(...[...new Set(models.map(m=>m.kind))].map(k=>{
      const b=button(k[0].toUpperCase()+k.slice(1),()=>{if(!sending&&k!==kind)selectKind(k)});
      const symbols={image:'M3 4h18v16H3zM4 17l5-5 4 4 3-3 5 5M16 8h.1',video:'M3 5h13v14H3zM16 10l5-3v10l-5-3',audio:'M3 10v4M7.5 6v12M12 3v18M16.5 8v8M21 10v4'};
      const glyph=document.createElementNS('http://www.w3.org/2000/svg','svg');
      glyph.setAttribute('viewBox','0 0 24 24');glyph.setAttribute('aria-hidden','true');
      const path=document.createElementNS(glyph.namespaceURI,'path');
      path.setAttribute('d',symbols[k]||'');glyph.append(path);b.prepend(glyph);
      b.setAttribute('aria-pressed',String(k===kind));return b;
    }));
    get('send').textContent='Generate '+(kind||'');
    decorate(get('send'),'spark');
    setModel();
  }
  function rowFor(job){
    const box=element('article',undefined,'sr-card sr-result');
    const title=element('strong',job.model);
    const progress=element('progress');
    progress.max=100;
    const state=element('p');
    const controls=element('div',undefined,'sr-actions');
    const media=element('div',undefined,'sr-preview');
    const url='/result/'+encodeURIComponent(job.id);
    const download=element('a','Download','sr-main');
    download.download='';
    decorate(download,'download');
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
    let observer,ready=false;
    const cover=()=>{
      observer?.disconnect();observer=null;
      for(const player of media.querySelectorAll('video,audio')){
        player.onerror=player.onloadedmetadata=null;
        player.pause();
        player.removeAttribute('src');
        player.load();
      }
      media.replaceChildren();
      show.textContent='Show';
    };
    function display(){
      if(!ready||media.firstChild||!paired||!online||document.hidden||suspended)return;
      const item=element(job.kind==='image'?'img':job.kind);
      if(job.kind==='image'){item.alt=job.model||'Generated image';item.decoding='async'}
      else{
        item.controls=true;item.playsInline=true;item.preload=previews?'none':'metadata';
        if(previews&&job.kind==='video')item.poster=thumbnail(job.id);
        // Ask mobile players for a first frame without starting playback.
        if(job.kind==='video'&&!previews)item.onloadedmetadata=()=>{
          if(item.paused&&!item.currentTime&&item.duration>0.05)item.currentTime=0.05;
        };
      }
      const compact=previews&&job.kind==='image';
      item.src=compact?thumbnail(job.id):url;
      if(compact){
        // A full image remains one tap away, and Download always gets the
        // original bytes even when the card displays a lightweight thumbnail.
        const full=button('View original',()=>{
          if(!item.isConnected||document.hidden||suspended||!paired||!online)return;
          item.src=url;full.remove();item.onclick=null;
        });
        item.onclick=()=>full.click();
        media.append(item,full);
      }else media.append(item);
      item.onerror=()=>{
        if(!item.isConnected)return;
        if(compact&&item.getAttribute('src')!==url){
          item.alt='Preview unavailable';return;
        }
        cover();notify('The original may be unavailable or unsupported in this browser.');
      };
      show.textContent='Hide';
    }
    function reveal(){
      if(privacy||!ready||observer||media.firstChild||document.hidden||suspended)return;
      // Keep long libraries and conversations from fetching every original at once.
      if(!window.IntersectionObserver)return display();
      observer=new IntersectionObserver(entries=>{
        if(!entries.some(e=>e.isIntersecting)||!observer)return;
        observer.disconnect();observer=null;
        if(!privacy&&box.isConnected&&!box.closest('[hidden]'))display();
      },{rootMargin:'280px'});
      observer.observe(box);
    }
    const show=button('Show',()=>{
      observer?.disconnect();observer=null;
      if(media.firstChild)cover();else display();
    });
    const cancel=button('Cancel',async()=>{
      if(!await ui.confirm('Cancel this job on the computer?','Cancel job',true))return;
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
    const stamp=new Date(job.time);
    box.append(title,element('p',Number.isNaN(stamp.getTime())?'':stamp.toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}),'sr-date'),state,progress,controls,media);
    return {box,cover,reveal,update(j){
      const live=['running','queued'].includes(j.status);
      const becameReady=!ready&&j.ready;
      if(ready&&!j.ready)cover();
      ready=!!j.ready;
      if(becameReady&&page==='jobs'&&rows.get(job.id)?.box===box)reveal();
      box.dataset.status=j.status;
      progress.hidden=!live;
      progress.value=Number.isFinite(j.progress)?j.progress:0;
      state.textContent=(j.status==='completed'?'✓ Finished':j.status==='failed'?'✕ Failed':j.status)+(live?' · '+progress.value+'%':'');
      cancel.hidden=!live;
      show.hidden=download.hidden=!j.ready;
      copy.hidden=!j.ready||!j.canCopy;
    }};
  }
  function render(data){
    const reconnecting=!online;
    online=true;
    shell.classList.remove('sr-disconnected');
    paired=!!data.paired;
    previews=!!data.previews&&(!window.StudioAndroid||window.studioPreviewSupport===true);
    syncCapture();
    setAccess(paired&&data.workspace===true);
    get('access').textContent=workspace?'Workspace enabled':'For Chat, Director and Library, select Enable workspace under Phone on your computer.';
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
      snapshots.clear();
      cursor=undefined;alertRevision++;
      files=[];known='';hideAll();
      if(page!=='create')navigate('create');
      rows.clear();
      get('jobs').replaceChildren();
      get('prompt').value=get('files').value='';
      createField.update(files);
      return;
    }
    void checkEvents(data.alerts);
    if(reconnecting)openWorkspace();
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
  let foregroundRequests=0;
  async function refresh(background=false){
    // A slower foreground refresh must not be superseded by a waiting watch.
    if(background&&foregroundRequests)return;
    if(!background)foregroundRequests++;
    const stamp=++version;
    try{
      const revision=alertRevision;
      const watch=background&&online&&paired&&!document.hidden&&snapshots.has('state');
      const since=!android?.notifications&&alerts.checked?cursor:undefined;
      const data=await snapshot('state',{watch,since},()=>stamp===version);
      if(stamp!==version)return;
      if(revision!==alertRevision)delete data.alerts;
      render(data);
    }catch{
      if(stamp!==version)return;
      online=false;
      syncCapture();
      shell.classList.add('sr-disconnected');
      hideAll();
      get('status').textContent='Reconnecting…';
      get('status').classList.remove('sr-on');
    }finally{if(!background)foregroundRequests--}
  }
  get('request').onclick=async()=>{
    const request=get('request');
    request.disabled=true;
    foregroundRequests++;
    try{
      ++version;
      const data=await ask('pair',{name:get('name').value,code:get('code').value.trim()});
      get('code').value='';
      notify('');
      render(data);
    }catch(e){notify(e.message)}
    finally{request.disabled=false;foregroundRequests--}
  };
  get('forget').onclick=async()=>{
    if(!await ui.confirm('Forget this computer and remove access to these jobs?','Forget',true))return;
    foregroundRequests++;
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
    finally{foregroundRequests--}
  };
  get('send').onclick=async()=>{
    const m=model();
    if(!m||!paired||sending||!online)return notify('Check the connection and model first.');
    const mode=get('mode').value,prompt=get('prompt').value.trim();
    if(!prompt)return notify('Enter a prompt.');
    if(createField.invalid())return notify('Attach the missing reference or correct its tag.');
    const fixed=get('seed').value.trim();
    if(fixed&&!/^\d{1,15}$/.test(fixed))return notify('Use 1–15 digits for a fixed seed.');
    const options=fixed?{seed:Number(fixed)}:{};
    if(!get('sizeLabel').hidden&&get('pixels').value){
      if(m.kind==='video')options.draft=get('pixels').value==='draft';
      else options.pixels=Number(get('pixels').value);
    }
    if(!get('qualityLabel').hidden&&get('steps').value)options.steps=Number(get('steps').value);
    if(!get('formatLabel').hidden)options.format=get('format').value;
    if(mode!=='text'&&(!files.length||files.length>limits()))return notify('Select 1 to '+limits()+' references.');
    if(mode==='omni'&&files.every(f=>/\.wav$/i.test(f.name)))return notify('Add an image or video alongside your audio.');
    if(files.some(f=>!f.size||f.size>24*1024*1024))return notify('Check each file is under 24 MB.');
    sending=true;
    get('fields').disabled=true;
    try{
      const refs=[];
      for(const file of files){
        notify((file.posterRequest||file.libraryId?'Preparing':'Uploading')+' reference '+(refs.length+1)+' of '+files.length+'…');
        refs.push(await uploadFile(file));
      }
      notify('Sending…');
      await ask('submit',{model:m.id,kind:m.kind,mode,refs,prompt,ratio:get('ratio').value,
        options,seconds:get('seconds').value==='auto'?'auto':Number(get('seconds').value),audio:!!m.audio&&get('audio').checked});
      navigate('jobs');notify('Sent to Studio.');
      await refresh();
    }catch(e){notify(e.message+' Check My jobs before retrying.')}
    finally{sending=false;get('fields').disabled=false}
  };
  void (async()=>{
    while(root.isConnected){
      await refresh(true);
      // Updated servers hold an idle state request and return as soon as
      // progress or permissions change. Keep the legacy cadence on old hosts.
      await wait(document.hidden?12000:!online?2500:!paired?1600:snapshots.has('state')?350:2500);
    }
  })();
}
if(typeof document!=='undefined'&&document.getElementById('studioPhone'))mountPhone(document.getElementById('studioPhone'));

