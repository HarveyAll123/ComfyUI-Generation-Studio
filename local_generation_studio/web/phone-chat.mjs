// The companion only submits explicit user messages. The desktop owns the
// conversation, model selection, local inference, and all rendering decisions.
export function mountPhoneChat(root,api){
  root.innerHTML='<div class="sr-line"><h1>Chat</h1><button data-chat="new">＋ New chat</button></div>'+
    '<div class="sr-chat-tools"><select class="sr-chat-flex" aria-label="Conversation" data-chat="threads"></select>'+
    '<button data-chat="refresh" aria-label="Refresh chat">Refresh</button></div>'+
    '<details data-chat="settings"><summary class="sr-chat-state sr-fine" data-chat="caption">Language model & chat settings</summary>'+
    '<div class="sr-card"><label>Desktop language model<select data-chat="model"></select></label>'+
    '<p class="sr-fine">Changing the model also updates Chat on your computer.</p>'+
    '<div data-chat="manage"><label>Conversation title<input data-chat="title" type="text" maxlength="80" autocomplete="off"></label>'+
    '<div class="sr-chat-tools"><button data-chat="rename">Rename</button><button data-chat="hide">Hide chat</button></div>'+
    '<p class="sr-fine">Hidden chats can be restored on your computer.</p></div></div></details>'+
    '<div class="sr-chat-log" role="log" aria-label="Chat messages" data-chat="messages"></div>'+
    '<p class="sr-chat-state sr-fine" role="status" data-chat="status"></p>'+
    '<fieldset data-chat="composer"><div data-chat="files"></div>'+
    '<div data-chat="analysis" hidden><label class="sr-tick"><input type="checkbox" data-chat="visual">Analyze images & video frames</label>'+
    '<label>Audio analysis<select data-chat="sound"></select></label></div>'+
    '<textarea rows="3" data-chat="prompt" autocomplete="off" maxlength="4000" aria-label="Message" placeholder="Ask for ideas, draft a prompt, or generate…"></textarea>'+
    '<div data-chat="mentions" class="sr-chat-tools" hidden></div>'+
    '<div class="sr-chat-tools"><label class="sr-picker sr-chat-flex">＋ Attach<input multiple data-chat="picker" type="file" accept="image/png,image/jpeg,image/webp,video/mp4,audio/wav,.wav"></label>'+
    '<button data-chat="tags" aria-label="Tag a reference" aria-expanded="false">@</button><button class="sr-main" data-chat="send">Send</button></div>'+
    '<div class="sr-chat-tools" data-chat="suggestions" hidden></div>'+
    '<p class="sr-fine">Files upload when you send. Asking to generate can start a job on your computer.</p></fieldset>';
  const get=key=>root.querySelector('[data-chat="'+key+'"]');
  const node=(name,label,cls)=>{
    const e=document.createElement(name);
    if(label!=null)e.textContent=label;
    if(cls)e.className=cls;
    return e;
  };
  const button=(name,fn,cls)=>{
    const b=node('button',name,cls);
    b.type='button';b.onclick=fn;return b;
  };
  const prompt=get('prompt'),picker=get('picker'),log=get('messages'),status=get('status');
  const modes={off:'Names only',levels:'Loudness only',speech:'Speech',sounds:'Sounds',both:'Speech + sounds',native:'Use model audio'};
  const urls=new Set(),drafts=new Map(),submitted=new Map();
  let thread='',state=null,files=[],active=false,waiting=false,poll,ticket=0,show=false,expanded=false,polling=false;
  const shown=()=>active&&!document.hidden&&root.isConnected&&!root.hidden;
  const mention=/@(Image|Video|Audio)[_-]?(\d+)(?![\p{L}\p{M}\p{N}_@/\\-]|\.[\p{L}\p{N}_])/giu;
  function mapTags(text,fn){
    return text.replace(mention,(raw,type,n,i)=>{
      if(i&&/[\p{L}\p{M}\p{N}_.@+%/\\-]/u.test(text[i-1]))return raw;
      return fn('@'+type[0].toUpperCase()+type.slice(1).toLowerCase()+'-'+n,raw);
    });
  }
  const known=()=>new Set([...(state?.tags||[]),...files.map(f=>f.tag)]);
  function assignTags(){
    const used=new Set([...(state?.tags||[]),...(state?.reservedTags||[])]);
    const moved=new Map();
    for(const ref of files){
      let next=1;
      while(used.has('@'+ref.kind+'-'+next))next++;
      const tag='@'+ref.kind+'-'+next;
      if(ref.tag&&ref.tag!==tag)moved.set(ref.tag,tag);
      used.add(tag);ref.tag=tag;
    }
    if(moved.size)prompt.value=mapTags(prompt.value,(tag,raw)=>moved.get(tag)||raw);
  }
  function insert(tag){
    const end=prompt.selectionEnd,start=prompt.selectionStart;
    const prefix=prompt.value.slice(0,start).match(/(?:^|\s)(@[a-z0-9_-]*)$/i)?.[1]||'';
    const before=start-prefix.length;
    const value=(before&&!/\s/.test(prompt.value[before-1])?' ':'')+tag+' ';
    if(prompt.value.length-end+before+value.length>prompt.maxLength)return api.notify('The message is full.');
    prompt.setRangeText(value,before,end,'end');prompt.focus();expanded=false;paintMentions();
  }
  function paintMentions(){
    const tags=known(),used=new Set(),list=get('mentions'),suggestions=get('suggestions');
    mapTags(prompt.value,tag=>{used.add(tag);return tag});
    for(const match of prompt.value.matchAll(/\[Missing (?:Image|Video|Audio)-\d+\]/gi))used.add(match[0]);
    list.replaceChildren();
    for(const tag of used){
      const present=tags.has(tag);
      list.append(node('small',tag+(present||tag.startsWith('[')?'':' · Missing'),present?'sr-chat-tag':'sr-chat-missing'));
    }
    list.hidden=!used.size;
    const match=prompt.value.slice(0,prompt.selectionStart).match(/(?:^|\s)(@[a-z0-9_-]*)$/i);
    suggestions.replaceChildren();
    suggestions.hidden=!(expanded||match);
    get('tags').setAttribute('aria-expanded',String(!suggestions.hidden));
    if(suggestions.hidden)return;
    const clean=t=>t.toLowerCase().replace(/[-_]/g,'');
    const prefix=clean(expanded?'@':match[1]);
    for(const tag of tags)if(clean(tag).startsWith(prefix))suggestions.append(button(tag,()=>insert(tag),'sr-chat-tag'));
    if(!suggestions.childElementCount)suggestions.append(node('small',tags.size?'No matching tag.':'Attach a reference first.','sr-fine'));
  }
  function clearMedia(){
    for(const m of get('files').querySelectorAll('audio,video')){m.pause();m.removeAttribute('src');m.load()}
    get('files').replaceChildren();
    for(const url of urls)URL.revokeObjectURL(url);
    urls.clear();
  }
  function paintFiles(){
    clearMedia();
    const container=get('files');
    if(files.length){
      const bar=node('div',null,'sr-chat-tools');
      bar.append(node('small',files.length+' attached','sr-chat-flex'),button(show?'Hide previews':'Show previews',()=>{
        show=!show;paintFiles();
      }));
      container.append(bar);
    }
    for(const ref of files){
      const row=node('div',null,'sr-ref');
      const remove=button('×',()=>{
        files=files.filter(x=>x!==ref);
        prompt.value=mapTags(prompt.value,(tag,raw)=>tag===ref.tag?'[Missing '+tag.slice(1)+']':raw);
        assignTags();paintFiles();
      });
      remove.setAttribute('aria-label','Remove '+ref.file.name);
      row.append(button(ref.tag,()=>insert(ref.tag),'sr-chat-tag'),node('span',ref.file.name),remove);
      if(show&&shown()){
        const media=node(ref.kind==='Image'?'img':ref.kind.toLowerCase());
        if(ref.kind==='Image')media.alt=ref.file.name;
        else{media.controls=true;media.playsInline=true;media.preload='metadata'}
        const url=URL.createObjectURL(ref.file);urls.add(url);media.src=url;
        row.append(media);
      }
      container.append(row);
    }
    const kinds=Array.from(known(),tag=>tag.split('-')[0]);
    get('visual').parentElement.hidden=!state?.visual||!kinds.some(k=>k==='@Image'||k==='@Video');
    get('sound').parentElement.hidden=!kinds.some(k=>k==='@Audio'||k==='@Video')||get('sound').options.length<2;
    get('analysis').hidden=get('visual').parentElement.hidden&&get('sound').parentElement.hidden;
    paintMentions();
  }
  function attach(batch){
    if(!batch.length||waiting)return;
    const proposed=[...files];
    for(const file of batch){
      const kind=/\.(png|jpe?g|webp)$/i.test(file.name)?'Image':/\.mp4$/i.test(file.name)?'Video':/\.wav$/i.test(file.name)?'Audio':'';
      if(!kind)return api.notify('Choose JPG, PNG, WebP, H.264 MP4 or PCM WAV.');
      if(!file.size||file.size>24*1024*1024)return api.notify('Choose a nonempty file up to 24 MB.');
      proposed.push({kind,file});
    }
    if(proposed.length>(proposed.every(f=>f.kind==='Image')?9:8))return api.notify('Attach up to 9 pictures or 8 mixed files.');
    files=proposed;show=!api.privacy();assignTags();paintFiles();
  }

  // Only a small, non-interactive formatting vocabulary. Chat text can never
  // request external content, run markup, or turn into navigation links.
  function messageBody(text){
    const body=node('div',null,'sr-chat-body');
    const formats={'**':'strong','*':'em','__':'u','~~':'s','\x60':'code'};
    const rich=text.replace(/^(?:#{1,6} +)(.+)$/gm,'**$1**').replace(/^[-*] +/gm,'• ');
    let i=0;
    for(const match of rich.matchAll(/(\*\*|__|~~|\x60|\*)([^\n]{1,900}?)\1/g)){
      body.append(rich.slice(i,match.index),node(formats[match[1]],match[2]));
      i=match.index+match[0].length;
    }
    body.append(rich.slice(i));
    return body;
  }
  const results=[];
  function clearResults(){
    for(const row of results)row.cover();
    results.length=0;
  }
  function paintLog(changed){
    clearResults();
    const atEnd=changed||log.scrollTop+log.clientHeight>=log.scrollHeight-48;
    const y=log.scrollTop;
    log.replaceChildren();
    if(!state.messages?.length&&!state.busy){
      const card=node('div',null,'sr-card');
      card.append(node('strong','What would you like to create?'),node('p','Ask for a storyboard, refine a prompt, or generate an image, video or audio.','sr-fine'));
      log.append(card);
    }
    for(const msg of state.messages||[]){
      const mine=msg.role==='user',article=node('article',null,mine?'sr-card sr-user':'sr-card');
      const text=String(msg.text||'');
      article.append(node('small',mine?'You':'Studio',mine?'sr-fine':'sr-on'),messageBody(text));
      if(msg.files?.length)article.append(node('p',msg.files.join(' · '),'sr-fine'));
      const actions=node('div',null,'sr-chat-tools');
      if(text)actions.append(button('Copy',async()=>{
        try{await navigator.clipboard.writeText(text);api.notify('Message copied.')}
        catch{api.notify('Touch and hold the message to copy it.')}
      }));
      if(msg.jobIds?.length)actions.append(button('Open Library',()=>api.library()));
      if(actions.childElementCount)article.append(actions);
      log.append(article);
      for(const item of msg.outputs||[]){
        if(item.id&&api.result){
          const row=api.result(item);results.push(row);article.append(row.box);
          if(shown()&&!api.privacy()&&msg===state.messages.at(-1))row.reveal();
        }else article.append(node('p',item.kind+' · '+item.status,'sr-fine'));
      }
    }
    log.scrollTop=atEnd?log.scrollHeight:y;
  }
  function lock(){
    get('composer').disabled=waiting&&!polling||!state;
    get('send').disabled=waiting||!state||!!state.busy;
    for(const key of ['threads','new','refresh','rename','hide','model'])get(key).disabled=waiting;
    get('model').disabled=waiting||!!state?.busy||!state?.models?.length;
    get('rename').disabled=get('hide').disabled=waiting||!!state?.busy;
  }
  function apply(next,action){
    const changed=thread!==next.thread;
    const sent=action==='send'&&!next.error;
    const switched=changed||action==='hide'||sent;
    const newMessages=switched||JSON.stringify(next.messages)!==JSON.stringify(state?.messages);
    const repaint=switched||!state||JSON.stringify([next.tags,next.reservedTags,next.visual,next.audioModes])!==
      JSON.stringify([state.tags,state.reservedTags,state.visual,state.audioModes]);
    if(sent&&next.busy)submitted.set(next.thread,{text:prompt.value,files});
    if(action==='hide')submitted.delete(thread);
    if(switched){
      if(action==='hide'||sent)drafts.delete(thread);
      else if(prompt.value||files.length)drafts.set(thread,{text:prompt.value,files});
      else drafts.delete(thread);
      const draft=sent?null:drafts.get(next.thread);
      files=draft?.files||[];prompt.value=draft?.text||'';show=expanded=false;
      get('settings').open=false;
    }
    // Upload processing and model checks finish on the desktop after Send returns.
    // Keep the unsent draft intact on an error without replacing new typing.
    const failed=!next.busy&&next.error&&submitted.get(next.thread);
    if(failed&&!prompt.value&&!files.length){prompt.value=failed.text;files=failed.files;show=false}
    if(!next.busy)submitted.delete(next.thread);
    const modelChanged=!state||state.model!==next.model;
    thread=next.thread;state=next;
    const select=get('threads');
    select.replaceChildren(new Option('New chat',''),...next.threads.map(t=>new Option(t.title,t.id)));
    if(thread&&!next.threads.some(t=>t.id===thread))select.add(new Option('Current chat',thread));
    select.value=thread;
    get('manage').hidden=!thread;
    if(document.activeElement!==get('title')||changed)get('title').value=next.threads.find(t=>t.id===thread)?.title||'';
    get('model').replaceChildren(...(next.models||[]).map(m=>new Option(m.name,m.id)));
    get('model').value=next.model||'';
    get('caption').textContent=(next.modelName||'Language model')+' · Settings';
    if(switched||modelChanged||repaint){
      get('visual').checked=!!next.analyzeVisual&&!!next.visual;
      get('sound').replaceChildren(...(next.audioModes||['off']).map(id=>new Option(modes[id]||id,id)));
      get('sound').value=next.sound||'off';
    }
    if(newMessages)paintLog(switched);
    if(repaint||failed||modelChanged){assignTags();paintFiles()}
    status.textContent=next.error||(next.busy?'Studio is working on your computer…':'');
    status.hidden=!status.textContent;
  }
  async function run(data,attachments=[],background=false){
    if(waiting||!shown())return;
    const id=++ticket;
    clearTimeout(poll);waiting=true;polling=background;lock();
    if(!background){
      status.hidden=false;
      status.textContent=data.action==='send'?'Sending to Studio…':'Updating Chat…';
    }
    try{
      if(data.action==='send'){
        data.refs=[];
        for(const ref of attachments){
          status.textContent='Uploading '+(data.refs.length+1)+' of '+attachments.length+'…';
          ref.uploadId=ref.uploadId||await api.upload(ref.file);
          if(id!==ticket)return;
          data.refs.push(ref.uploadId);
        }
        status.textContent='Sending to Studio…';
      }
      const next=await api.call(data);
      if(id!==ticket)return;
      if(!Array.isArray(next?.threads)||typeof next.thread!=='string')throw Error(next?.error||'Chat is unavailable.');
      apply(next,data.action);
    }catch(error){
      if(id!==ticket)return;
      get('threads').value=thread;get('model').value=state?.model||'';
      status.hidden=false;
      status.textContent=(error.message||'Could not reach Chat.')+(data.action==='send'?' Refresh before sending again.':'');
    }finally{
      if(id===ticket){
        waiting=polling=false;lock();
        const live=state?.messages?.some(m=>m.outputs?.some(o=>['queued','running'].includes(o.status)));
        if(shown()&&(state?.busy||live))poll=setTimeout(()=>run({action:'state',thread},[],true),state.busy?2800:5000);
      }
    }
  }
  function send(){
    const text=prompt.value.trim();
    if(!text)return api.notify('Enter a message first.');
    if(waiting||!state||state.busy)return;
    if(get('mentions').querySelector('.sr-chat-missing'))return api.notify('Attach the missing reference or correct its tag.');
    const request={action:'send',thread,text};
    if(!get('visual').parentElement.hidden)request.visual=get('visual').checked;
    if(!get('sound').parentElement.hidden)request.sound=get('sound').value;
    void run(request,[...files]);
  }
  function refresh(){active=true;return run({action:'state',thread})}
  function cover(){
    for(const row of results)row.cover();
    active=false;clearTimeout(poll);show=expanded=false;
    paintFiles();get('suggestions').hidden=true;
  }
  function reset(){
    clearResults();
    ++ticket;waiting=polling=false;state=null;thread='';files=[];drafts.clear();submitted.clear();
    prompt.value=picker.value=get('title').value='';cover();
    for(const key of ['messages','threads','model','sound','mentions','suggestions'])get(key).replaceChildren();
    get('caption').textContent='Language model & chat settings';
    get('settings').open=false;get('manage').hidden=true;
    status.hidden=true;status.textContent='';lock();
  }
  get('new').onclick=()=>run({action:'state',thread:''});
  get('threads').onchange=e=>run({action:'state',thread:e.target.value});
  get('model').onchange=e=>run({action:'model',thread,model:e.target.value});
  get('rename').onclick=()=>{
    const title=get('title').value.trim();
    if(!title)return api.notify('Enter a conversation title.');
    void run({action:'rename',thread,title});
  };
  get('hide').onclick=()=>run({action:'hide',thread});
  get('refresh').onclick=refresh;get('send').onclick=send;
  get('tags').onclick=()=>{expanded=!expanded;paintMentions()};
  picker.onchange=()=>{const added=Array.from(picker.files);picker.value='';attach(added)};
  prompt.oninput=()=>{expanded=false;paintMentions()};
  prompt.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.isComposing){e.preventDefault();send()}};
  reset();
  return {refresh,cover,reset};
}
