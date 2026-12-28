import {markdownBody,copyText} from './chat-markdown.mjs?v=875d5d299ab1';
// The companion only submits explicit user messages. The desktop owns the
// conversation, model selection, local inference, and all rendering decisions.
export function mountPhoneChat(root,api){
  const icons={
    menu:'M3 7h18M3 16h12',new:'M13 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-7M17.5 3.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z',
    close:'M6 6l12 12M6 18 18 6',chevron:'m7 10 5 5 5-5',add:'M5 12h14M12 5v14',
    send:'M12 19V5m-7 7 7-7 7 7',down:'M12 5v14m-7-7 7 7 7-7',copy:'M9 9h11v12H9zM15 6V3H4v12h2',
    image:'M3 4h18v16H3zM4 17l5-5 4 4 3-3 5 5M16 8h.1',video:'M3 5h13v14H3zM16 10l5-3v10l-5-3',
    audio:'M3 10v4M7.5 6v12M12 3v18M16.5 8v8M21 10v4',
    draft:'M4 4h10M4 9h10M4 14h5M4 20h3M11 20l1-4 7-7 3 3-7 7-4 1z',
    chat:'M4 4h16v13H9l-5 4zM8 9h8M8 13h5',refresh:'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6',
    more:'M5 12h.1M12 12h.1M19 12h.1',hide:'M3 3l18 18M9 5a11 11 0 0 1 13 7l-3 4M5 7l-3 5q4 7 10 7l4-1M9 10a3 3 0 0 0 5 5',
    restore:'M3 12a9 9 0 1 0 3-7L3 8m0-5v5h5M12 7v5l3 2',delete:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
    auto:'M10 3l2.4 6.6L19 12l-6.6 2.4L10 21l-2.4-6.6L1 12l6.6-2.4zM19 2v5m-2.5-2.5h5',
  };
  const icon=key=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[key]+'"/></svg>';
  // Static icons only. All user and model text is inserted through textContent.
  root.innerHTML=`
    <div class="sr-talk-head">
      <button data-chat="history" aria-haspopup="dialog" aria-label="Chat history">${icon('menu')}</button>
      <button data-chat="caption" aria-haspopup="dialog" aria-label="Chat settings">
        <span><strong data-chat="name">New chat</strong><small data-chat="modelName">Studio</small></span>${icon('chevron')}
      </button>
      <button data-chat="draft" aria-haspopup="dialog">${icon('draft')}Draft</button>
      <button data-chat="new" aria-label="New chat">${icon('new')}</button>
    </div>
    <div class="sr-talk-stream">
      <div class="sr-chat-log" role="log" tabindex="0" aria-label="Chat messages" data-chat="messages"></div>
      <button data-chat="latest" aria-label="Jump to latest message" hidden>${icon('down')}</button>
    </div>
    <div class="sr-talk-bottom">
      <p class="sr-chat-state sr-fine" role="status" data-chat="status" hidden></p>
      <fieldset data-chat="composer">
        <div class="sr-chat-extras">
          <div data-chat="files"></div>
          <div data-chat="mentions" id="sr-chat-mentions" role="status" hidden></div>
        </div>
        <div class="sr-talk-input">
          <label class="sr-picker">${icon('add')}<input multiple aria-label="Attach files" data-chat="picker" type="file" accept="image/png,image/jpeg,image/webp,video/mp4,audio/wav,.wav"></label>
          <div class="sr-write">
            <div data-chat="ink" aria-hidden="true" hidden></div>
            <textarea rows="1" data-chat="prompt" autocomplete="off" maxlength="4000" aria-label="Message" aria-describedby="sr-chat-mentions" placeholder="Message Studio"></textarea>
          </div>
          <button data-chat="tags" aria-label="Tag a reference" aria-expanded="false">@</button>
          <button data-chat="send" aria-label="Send message">${icon('send')}</button>
        </div>
        <div data-chat="suggestions" class="sr-chat-tools" hidden></div>
      </fieldset>
    </div>
    <dialog data-chat="drawer" aria-label="Chat history">
      <div class="sr-line sr-history-title">
        <button data-chat="main" aria-label="Back to chats" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>
        <h2 data-chat="folder-title">Chats</h2>
        <button data-chat="options" aria-label="Conversation options" aria-haspopup="dialog">${icon('more')}</button>
        <button data-chat="close-history" aria-label="Close history" autofocus>${icon('close')}</button>
      </div>
      <label class="sr-talk-search">${icon('search')}<input data-chat="search" type="search" aria-label="Search chats" placeholder="Search chats" autocomplete="off"></label>
      <button data-chat="start">${icon('new')}New chat</button>
      <p data-chat="folder-status" class="sr-fine" role="status" hidden></p>
      <div data-chat="threads"></div>
      <div class="sr-talk-foot"><button data-chat="refresh">${icon('refresh')}Refresh chats</button>
      <button data-chat="device">Device settings</button></div>
    </dialog>
    <dialog data-chat="folders" aria-label="Conversation options">
      <div class="sr-line"><h2>Conversations</h2><button data-chat="close-folders" aria-label="Close options" autofocus>${icon('close')}</button></div>
      <button data-chat="hidden">${icon('hide')}Hidden conversations${icon('chevron')}</button>
    </dialog>
    <dialog data-chat="manage" aria-label="Conversation options">
      <div class="sr-line"><h2 data-chat="subject"></h2><button data-chat="close-actions" aria-label="Close options" autofocus>${icon('close')}</button></div>
      <div data-chat="actions">
        <button data-chat="edit-title">${icon('new')}Rename</button>
        <button data-chat="autoTitle">${icon('auto')}Use automatic title</button>
        <button data-chat="hide">${icon('hide')}Hide chat</button>
        <button data-chat="restore">${icon('restore')}Restore to Main</button>
        <button data-chat="delete">${icon('delete')}Delete chat</button>
      </div>
      <div data-chat="edit" hidden>
        <label>Chat title<input data-chat="title" type="text" maxlength="90" autocomplete="off" enterkeyhint="done"></label>
        <div class="sr-chat-pair"><button data-chat="cancel-edit">Cancel</button><button data-chat="rename" class="sr-main">Save</button></div>
      </div>
      <div data-chat="confirm" hidden>
        <p>This removes <strong data-chat="delete-title"></strong>, its messages, drafts and saved attachments from Studio on your PC. Generated files stay in the Library.</p>
        <div class="sr-chat-pair"><button data-chat="cancel-delete">Cancel</button><button data-chat="confirm-delete">Delete</button></div>
      </div>
      <p data-chat="action-status" class="sr-fine" role="status" hidden></p>
    </dialog>
    <dialog data-chat="review" aria-labelledby="sr-draft-title">
      <div class="sr-line"><h2 id="sr-draft-title">Review draft</h2><button data-chat="close-draft" aria-label="Close draft" autofocus>${icon('close')}</button></div>
      <div class="sr-revision-body">
        <div class="sr-write sr-reference-field">
          <div class="sr-field-ink" data-chat="draft-ink" aria-hidden="true" hidden></div>
          <textarea data-chat="draft-text" aria-label="Draft prompt" placeholder="Write or edit your prompt…" rows="6" maxlength="4000" autocomplete="off"></textarea>
        </div>
        <div data-chat="draft-files"></div>
        <div class="sr-draft-settings">
          <label>Open in<select data-chat="destination"></select></label>
          <label>Model<select data-chat="draft-model" aria-describedby="sr-video-advice"></select></label>
        </div>
        <p data-chat="video-advice" id="sr-video-advice" class="sr-fine" hidden></p>
        <p data-chat="draft-note" role="status"></p>
      </div>
      <div class="sr-chat-pair"><button data-chat="copy-draft">${icon('copy')}Copy</button><button data-chat="apply-draft" class="sr-main">Open in Create</button></div>
    </dialog>
    <dialog data-chat="revise" aria-labelledby="sr-revision-title">
      <div class="sr-line"><h2 data-chat="revision-title" id="sr-revision-title"></h2><button data-chat="close-revision" aria-label="Close" autofocus>${icon('close')}</button></div>
      <div class="sr-revision-body">
        <div data-chat="revision-editor">
          <div class="sr-write sr-reference-field">
            <div class="sr-field-ink" data-chat="revision-ink" aria-hidden="true" hidden></div>
            <textarea rows="4" maxlength="4000" autocomplete="off" aria-label="Edited message" data-chat="revision-text"></textarea>
          </div>
          <div data-chat="original-files"></div>
        </div>
        <div data-chat="revision-warning">
          <p>The reply and later messages will disappear while Studio generates a new reply. If it fails, they’ll return. If it succeeds, the AI will forget those messages.</p>
          <label class="sr-tick"><input type="checkbox" data-chat="skip-warning">Don’t show again</label>
        </div>
        <p data-chat="revision-status" role="status" hidden></p>
      </div>
      <p data-chat="revision-hint" id="sr-revision-hint"></p>
      <div class="sr-chat-pair"><button data-chat="cancel-revision">Cancel</button><button data-chat="confirm-revision" class="sr-main" aria-describedby="sr-revision-hint"></button></div>
    </dialog>
    <dialog data-chat="video-choice" class="sr-sheet" aria-labelledby="sr-video-heading" aria-describedby="sr-video-details">
      <h2 id="sr-video-heading">Choose a video model</h2>
      <p id="sr-video-details" class="sr-fine" data-chat="video-details"></p>
      <div class="sr-sheet-content sr-choices" data-chat="video-models"></div>
      <button type="button" data-video-cancel autofocus>Cancel</button>
    </dialog>
    <dialog data-chat="settings" aria-label="Chat settings">
      <div class="sr-line"><h2>Language model</h2><button data-chat="close-settings" aria-label="Close settings" autofocus>${icon('close')}</button></div>
      <p class="sr-fine">Runs on your PC. Your choice also applies to desktop Chat.</p>
      <label class="sr-talk-search" hidden>${icon('search')}<input type="search" data-chat="model-filter" aria-label="Find a model" placeholder="Find a model"></label>
      <div data-chat="model" class="sr-choices" role="group" aria-label="Installed language models"></div>
    </dialog>`;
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
  const urls=new Set(),drafts=new Map(),submitted=new Map();
  const dismissedErrors=new Map();
  let thread='',state=null,files=[],active=false,waiting=false,poll,ticket=0,show=false,expanded=false,polling=false;
  // A read-only status poll can lose its ticket to a tap. Never interrupt a
  // submission, an edit, or a conversation switch already in progress.
  const blocked=()=>waiting&&!polling;
  const shown=()=>active&&!document.hidden&&root.isConnected&&!root.hidden;
  const history=get('drawer'),settings=get('settings'),latest=get('latest');
  const manage=get('manage'),folders=get('folders'),revise=get('revise'),review=get('review');
  const videoChoice=get('video-choice');
  let coverVersion=0;
  const modals=[manage,folders,history,settings,revise,review,videoChoice];
  const dismiss=()=>{for(const modal of modals)if(modal.open)modal.close()};
  for(const modal of modals){
    modal.onclick=e=>{
      if(e.target!==modal)return;
      const r=modal.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close();
    };
  }
  const withIcon=(control,key)=>{
    const template=document.createElement('template');
    template.innerHTML=icon(key);
    control.prepend(template.content);
    return control;
  };
  const nearBottom=()=>!state?.messages?.length||log.scrollHeight-log.scrollTop-log.clientHeight<64;
  let pinned=true;
  function scrollEnd(){log.scrollTop=state?.messages?.length?log.scrollHeight:0;pinned=true;latest.hidden=true}
  latest.onclick=scrollEnd;
  log.onscroll=()=>{pinned=nearBottom();latest.hidden=pinned};
  new ResizeObserver(()=>{
    if(!log.clientHeight)return;
    if(pinned)scrollEnd();else latest.hidden=nearBottom();
  }).observe(log);
  const ink=get('ink');
  let promptWidth=0,promptHeight=0,resizePrompt;
  new ResizeObserver(()=>{
    if(!prompt.clientWidth||prompt.clientWidth===promptWidth&&prompt.clientHeight===promptHeight)return;
    promptWidth=prompt.clientWidth;
    promptHeight=prompt.clientHeight;
    cancelAnimationFrame(resizePrompt);
    resizePrompt=requestAnimationFrame(()=>{sizePrompt();keepCaret();syncInk()});
  }).observe(prompt);
  function keepCaret(){
    if(prompt.selectionStart!==prompt.selectionEnd)return;
    if(!prompt.selectionStart)prompt.scrollTop=0;
    else if(prompt.selectionEnd===prompt.value.length)prompt.scrollTop=prompt.scrollHeight;
  }
  function sizePrompt(){
    root.classList.toggle('sr-lines',!!files.length||prompt.value.length>17||prompt.value.includes('\n'));
    if(prompt.clientWidth){
      const top=prompt.scrollTop;
      prompt.style.height='24px';
      prompt.style.height=Math.max(24,Math.round(prompt.scrollHeight/24)*24)+'px';
      prompt.scrollTop=top;
      syncInk();
    }
    get('send').disabled=!prompt.value.trim()||blocked()||!state||!!state.busy;
  }
  // The drawer can browse and manage either folder without selecting a chat.
  // Its rows never supply the active composer's messages, drafts or references.
  let hiddenFolder=false,rows=[],choice=null,openingHidden=false,staleFolder=false;
  function say(key,message=''){
    const el=get(key);el.textContent=message;el.hidden=!message;
  }
  function paintThreads(){
    const list=get('threads'),query=get('search').value.trim().toLowerCase();
    get('folder-title').textContent=hiddenFolder?'Hidden':'Chats';
    get('main').hidden=!hiddenFolder;
    get('options').hidden=hiddenFolder;
    get('search').placeholder=hiddenFolder?'Search hidden chats':'Search chats';
    list.replaceChildren();
    for(const chat of rows){
      if(!chat.title.toLowerCase().includes(query))continue;
      const item=button('',()=>{
        if(blocked())return;
        history.close();
        void run({action:'state',thread:chat.id,hidden:hiddenFolder});
      });
      item.append(node('span',chat.title));
      item.setAttribute('aria-current',String(thread===chat.id));
      const more=withIcon(button('',()=>options(chat),'sr-chat-more'),'more');
      more.setAttribute('aria-label','Options for '+chat.title);
      more.setAttribute('aria-haspopup','dialog');
      const row=node('div',null,'sr-chat-row');
      row.append(withIcon(item,hiddenFolder?'hide':'chat'),more);list.append(row);
    }
    if(!list.childElementCount&&get('folder-status').hidden)
      list.append(node('p',query?'No matching chats.':hiddenFolder?'No hidden chats.':'Your chats will appear here.','sr-fine'));
  }
  function options(chat){
    choice=chat;
    get('subject').textContent=chat.title;
    get('title').value=chat.title;
    get('actions').hidden=false;get('edit').hidden=get('confirm').hidden=true;
    get('autoTitle').hidden=!chat.custom;
    get('hide').hidden=hiddenFolder;get('restore').hidden=!hiddenFolder;
    say('action-status',state?.busy?'Wait for Studio to finish this reply.':'');
    if(!manage.open)manage.showModal();
    manage.scrollTop=0;
  }
  function clearChoice(){
    choice=null;get('title').value='';
    for(const key of ['subject','delete-title','action-status'])get(key).textContent='';
  }
  function openFolder(hidden){
    if(blocked())return;
    hiddenFolder=hidden;rows=[];get('search').value='';
    say('folder-status','Loading chats…');paintThreads();
    void run({action:'state',thread:'',hidden},[],false,true);
  }
  function change(action,extra={}){
    if(blocked()||!choice||!manage.open||!history.open||state?.busy)return;
    say('action-status','Saving on your PC…');
    void run({action,thread:choice.id,hidden:hiddenFolder,...extra},[],false,true);
  }
  get('history').onclick=()=>{
    hiddenFolder=!!state?.hidden;rows=state?.threads||[];get('search').value='';
    say('folder-status');paintThreads();history.showModal();
    if(staleFolder)openFolder(hiddenFolder);
    // A PC message can move another chat to the top while the phone is
    // idle. Check the folder on open without loading any conversation or
    // blocking taps. A later interaction supersedes the read-only request.
    else if(!state?.busy)void run({action:'state',thread:'',hidden:hiddenFolder},[],true,true);
  };
  get('main').onclick=()=>openFolder(false);
  get('options').onclick=()=>folders.showModal();
  get('close-folders').onclick=()=>folders.close();
  get('hidden').onclick=()=>{folders.close();openFolder(true);get('close-history').focus()};
  get('refresh').onclick=()=>openFolder(hiddenFolder);
  get('close-actions').onclick=()=>manage.close();
  manage.onclose=()=>{if(!manage.open)clearChoice()};
  history.onclose=()=>{
    if(history.open)return;
    if(folders.open)folders.close();
    rows=[];get('threads').replaceChildren();get('search').value='';
    say('folder-status');if(manage.open)manage.close();clearChoice();
  };
  get('edit-title').onclick=()=>{
    get('subject').textContent='Rename chat';
    get('actions').hidden=true;get('edit').hidden=false;
    get('title').focus();get('title').select();
  };
  get('rename').onclick=()=>{
    const title=get('title').value.trim();
    if(!title)return say('action-status','Enter a chat title.');
    change('rename',{title});
  };
  get('title').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)get('rename').click()};
  for(const key of ['autoTitle','hide','restore'])get(key).onclick=()=>change(key);
  get('delete').onclick=()=>{
    get('subject').textContent='Delete chat?';
    get('delete-title').textContent='“'+choice.title+'”';
    get('actions').hidden=true;get('confirm').hidden=false;
    get('cancel-delete').focus();
  };
  get('confirm-delete').onclick=()=>change('delete',{confirmDelete:true});
  get('cancel-edit').onclick=get('cancel-delete').onclick=()=>{
    options(choice);get('close-actions').focus();
  };
  get('close-history').onclick=()=>history.close();
  get('close-settings').onclick=()=>settings.close();
  get('caption').onclick=()=>settings.showModal();
  get('search').oninput=paintThreads;
  get('device').hidden=!api.device;
  get('device').onclick=()=>{dismiss();api.device?.()};
  function welcome(){
    const box=node('div',null,'sr-talk-welcome');
    box.innerHTML='<svg viewBox="0 0 36 36" width="46" height="46" aria-hidden="true"><rect width="36" height="36" rx="11" fill="currentColor"/><path fill="#181b12" d="M7 21 15 9h5l-8 12zm5 6L24 9h5L17 27zm9 0 8-12v8l-3 4z"/></svg><h1>What would you<br>like to create?</h1>';
    const choices=node('div',null,'sr-starters');
    for(const [key,label,text] of [
      ['image','Draft an image prompt','Draft an image prompt for '],
      ['video','Plan a video','Help me plan a video about '],
      ['audio','Design a sound','Help me design a sound for '],
    ]){
      const starter=button(label,()=>{
        if(prompt.value.trim())return prompt.focus();
        prompt.value=text;prompt.focus();prompt.setSelectionRange(text.length,text.length);
        paintMentions();
      });
      starter.dataset.chatStarter=key;
      choices.append(withIcon(starter,key));
    }
    box.append(choices,node('small','Ask for a draft or say “generate” to start a job.','sr-fine'));
    return box;
  }
  const known=()=>new Set([...(state?.tags||[]),...files.map(f=>f.tag)]);
  const originalRefs=new WeakMap();
  function fileLabels(msg){
    const refs=new Map();
    for(const label of msg.files||[]){
      const match=label.match(/^(@(?:Image|Video|Audio)-\d+) · (.+)$/);
      if(match)refs.set(match[1],{tag:match[1],name:match[2],turn:msg.turn});
    }
    return refs;
  }
  function original(tag,el){return originalRefs.get(el.closest('.sr-turn'))?.get(tag)}
  const {mapTags,marked,closeTip,caretTip,tagButton,syncInk,paint}=api.mentions(root,prompt,{
    ink,shown,insert,privacy:api.privacy,
    resolve:(tag,el)=>({
      local:(log.contains(el)?submitted.get(thread)?.files:files)?.find(f=>f.tag===tag),
      saved:original(tag,el)||state?.references?.find(r=>r.tag===tag)
    }),
    poster:(tag,el)=>api.call({action:'preview',thread,hidden:!!state.hidden,tag,turn:original(tag,el)?.turn})
  });
  // Draft is a local review. It never calls Send, edits the transcript or
  // writes the computer's editor. Only an explicit Generate in Create runs it.
  const draftText=get('draft-text'),destination=get('destination'),draftModel=get('draft-model');
  const mediaModels=()=>api.models?.()||[];
  const applyDraft=get('apply-draft'),draftNote=get('draft-note');
  let proposal,lastUpload;
  // Save just enough for immediate previews. Already-uploaded inputs from
  // earlier turns use the PC's session handles, never filenames or positions.
  const localPreviews=new Map();
  function savedReference(ref,turn){
    const {source,name,tag}=ref;
    const kind=tag.slice(1).split('-')[0];
    const result={tag,name,kind,turn};
    if(source?.libraryId)result.file={...source,name,kind:kind.toLowerCase()};
    else if(source?.inputId||source?.savedId){
      const local=source.inputId&&localPreviews.get(source.inputId);
      result.file={name,...source,local,posterRequest:{action:'preview',thread,hidden:!!state.hidden,tag,turn}};
    }
    return result;
  }
  function composerRefs(text){
    const refs=new Map(files.map(r=>[r.tag,r]));
    mapTags(text,(tag,raw)=>{
      const saved=state.references?.find(ref=>ref.tag===tag);
      if(saved&&!refs.has(tag))refs.set(tag,savedReference(saved));
      return raw;
    });
    return refs;
  }
  const draftTags=api.mentions(review,draftText,{
    ink:get('draft-ink'),shown:()=>shown()&&review.open,privacy:api.privacy,
    resolve:tag=>{
      const ref=proposal?.refs.get(tag);
      return ref?.file&&!ref.file.posterRequest?{local:ref}:{saved:ref};
    },
    poster:tag=>api.call({action:'preview',thread,hidden:!!state.hidden,tag,turn:proposal?.turn}),
    insert(tag){
      const start=draftText.selectionStart,end=draftText.selectionEnd;
      const value=(start&&!/\s/.test(draftText.value[start-1])?' ':'')+tag+' ';
      if(draftText.value.length-end+start+value.length>draftText.maxLength)return;
      draftText.setRangeText(value,start,end,'end');draftText.focus();draftText.dispatchEvent(new Event('input'));
    }
  });
  const destinations=[
    ['image:text','Image · Text'],['image:edit','Image · Edit'],['video:text','Video · Text'],
    ['video:omni','Video · Omni'],['video:frames','Video · Frames'],['audio:text','Audio · Text']
  ];
  function draftRecipe(){
    const [kind,mode]=destination.value.split(':');
    const model=draftModel.value;
    const target=mediaModels().find(m=>m.kind===kind&&m.id===model&&m.modes.includes(mode));
    const candidates=mode==='text'?[]:[...proposal.refs.values()].filter(r=>mode==='omni'||r.tag.startsWith('@Image-'));
    const usable=r=>r.file?.size>0&&r.file.size<=24*1024*1024&&/\.(?:png|webp|jpe?g|mp4|wav)$/i.test(r.file.name);
    // Never move the closing frame into the opening slot, or a guide into
    // the source slot, if the required first file was removed or has expired.
    const refs=(mode==='frames'||mode==='edit')&&candidates.length&&!usable(candidates[0])?[]:candidates.filter(usable);
    const adjusted=proposal.manual&&proposal.composer&&api.draftPlan?.(draftText.value,refs,{kind,mode,model});
    const original=adjusted||proposal.source;
    const settings=kind===original.kind?{...original.settings}:{};
    const count={Image:0,Video:0,Audio:0},compact=new Map();
    for(const ref of refs){
      const type=ref.tag.slice(1).split('-')[0];
      compact.set(ref.tag,'@'+type+'-'+(++count[type]));
    }
    // Create numbers each media type from one. Never silently rebind an
    // unrelated, missing tag to one of the compacted references.
    const assigned=new Set(compact.values());
    const prompt=mapTags(draftText.value.trim(),(tag,raw)=>compact.get(tag)||
      (assigned.has(tag)?'[Missing '+tag.slice(1)+']':raw));
    const needsFiles=mode!=='text'&&(!refs.length||refs.length<candidates.length);
    let detail='Review in Create before generating.';
    if(needsFiles)detail='Reattach missing references in Create. Use JPG, PNG, WebP, MP4 or WAV up to 24 MB each.';
    else if(mode==='text'&&proposal.refs.size)detail='Only the text goes to Create. Remove any reference tags before generating.';
    const supported=target&&(!settings.seconds||!original.parts&&target.seconds?.includes(settings.seconds));
    if(!supported&&target)detail=original.parts?
      'This '+settings.seconds+'s draft needs '+original.parts+' clips. Use Chat or Director for the full sequence.':
      'Choose a model that supports the requested duration.';
    const limit=mode==='frames'?(target?.last===false?1:2):mode==='omni'?Math.min(12,target?.maxRefs||12):target?.maxRefs||1;
    const compatible=target&&refs.length<=limit&&!(mode==='omni'&&(count.Image>9||count.Video>3||count.Audio>3))&&
      !(count.Video&&target.videoRefs===false||count.Audio&&target.audioRefs===false);
    if(!compatible)detail=target?'Choose a model and input that support these references.':'Choose an available model for this draft.';
    if(!prompt)detail='Write a prompt here or tap Draft beside a previous prompt in Chat.';
    else if(prompt.length>4000)detail='Shorten this draft to 4,000 characters to open it in Create.';
    const pixels=mode==='edit'?settings.editResolution:settings.pixels;
    const steps=model==='hyperflow'?settings.flashSteps:settings.steps;
    const summary=[kind!=='image'&&settings.seconds?settings.seconds+'s':'',settings.ratio,
      kind==='image'&&pixels>0?pixels+' px':'',steps?steps+' steps':''].filter(Boolean);
    draftNote.textContent=[...summary,detail].join(' · ');
    applyDraft.disabled=!compatible||!supported||!prompt||prompt.length>4000;
    settings.audio=!!target?.audio&&(settings.audio??true);
    const advice=get('video-advice');
    advice.textContent=kind==='video'&&target?api.videoDescription?.(model,mode,settings)||'':'';
    advice.hidden=!advice.textContent;
    return {kind,mode,model,settings,prompt,references:needsFiles,files:refs.map(r=>r.file)};
  }
  function draftModels(initial){
    const [kind,mode]=destination.value.split(':');
    const choices=mediaModels().filter(m=>m.kind===kind&&m.modes.includes(mode));
    const source=proposal.source;
    const preferred=initial?source.model:draftModel.value;
    draftModel.replaceChildren(...choices.map(m=>new Option(m.name,m.id)));
    if(initial&&(source.chooseModel||preferred&&!choices.some(m=>m.id===preferred))){
      draftModel.prepend(new Option('Select a model',''));draftModel.value='';
    }else if(choices.some(m=>m.id===preferred))draftModel.value=preferred;
    draftModelsChanged();
  }
  function draftModelsChanged(){draftRecipe();api.sync?.()}
  destination.onchange=()=>{proposal.manual=true;draftModels(false)};
  draftModel.onchange=()=>{proposal.manual=true;draftModelsChanged()};
  draftText.oninput=e=>{
    if(!proposal)return;
    // Only a user-authored brief may adjust the destination automatically.
    // Preserve manual controls and never interpret an LLM scene as settings.
    if(proposal.composer&&!e.isComposing){
      proposal.refs=composerRefs(draftText.value);
      if(!proposal.manual)proposal.source=api.draftPlan?.(draftText.value,[...proposal.refs.values()])||{};
      paintDraft(!proposal.manual);
    }else{
      draftTags.paint(proposal.refs);
      draftRecipe();
    }
    if(!e.isComposing)draftTags.caretTip();
  };
  function openDraft(msg){
    if(!shown()||!state||blocked()||review.open)return;
    closeTip();
    const composer=!msg&&(prompt.value.trim()||files.length);
    // The header follows the current message or the newest completed reply.
    // Earlier drafts are available on their own message, never as a fallback.
    const latest=state.messages.at(-1);
    if(!msg&&!composer&&latest?.draft)msg=latest;
    const request=msg?.turn&&state.messages.find(m=>m.role==='user'&&m.turn===msg.turn);
    const refs=msg?.draft?.inputs?new Map(msg.draft.inputs.map(r=>[r.tag,savedReference(r,msg.turn)])):
      msg?fileLabels(request||{}):composerRefs(prompt.value);
    // Compatibility with a host that only returned display labels.
    if(!msg?.draft?.inputs&&msg?.turn&&lastUpload?.turn===msg.turn)for(const ref of lastUpload.files){
      const saved=refs.get(ref.tag);
      if(!saved?.file&&saved?.name===ref.file.name)refs.set(ref.tag,ref);
    }
    const source=msg?.draft||api.draftPlan?.(prompt.value,[...refs.values()])||{};
    proposal={source,refs,turn:msg?.turn,composer:!msg};
    draftText.value=source.prompt??msg?.text??prompt.value;
    paintDraft(true);
    review.showModal();review.querySelector('.sr-revision-body').scrollTop=0;
    draftText.scrollTop=0;draftTags.syncInk();
  }
  function paintDraft(auto){
    const {refs,source}=proposal;
    const tags=get('draft-files');tags.replaceChildren();
    for(const ref of refs.values()){
      const chip=draftTags.tagButton(ref.tag);
      chip.append(node('span',ref.file?.name||ref.name));tags.append(chip);
    }
    draftTags.paint(refs);
    if(!auto)return draftRecipe();
    const available=mediaModels();
    const fallback=refs.size&&[...refs.keys()].every(tag=>tag.startsWith('@Audio-'))?'audio':
      [...refs.keys()].some(tag=>!tag.startsWith('@Image-'))?'video':'image';
    const kind=source.kind||available.find(m=>m.kind===fallback)?.kind||available[0]?.kind||'image';
    const mode=source.mode||(refs.size&&kind!=='audio'?kind==='video'?'omni':'edit':'text');
    const selected=kind+':'+mode;
    const options=destinations.filter(([id])=>{
      const [kind,mode]=id.split(':');
      return id===selected||available.some(m=>m.kind===kind&&m.modes.includes(mode));
    });
    destination.replaceChildren(...options.map(([id,label])=>new Option(label,id)));
    destination.value=selected;
    draftModels(true);
  }
  get('draft').onclick=()=>openDraft();
  get('close-draft').onclick=()=>review.close();
  review.onclose=()=>{
    if(review.open)return;
    proposal=null;draftText.value='';draftTags.paint(new Set());get('draft-files').replaceChildren();
  };
  get('copy-draft').onclick=async()=>{
    try{await navigator.clipboard.writeText(draftText.value);draftNote.textContent='Prompt copied.'}
    catch{draftText.focus();draftText.select();draftNote.textContent='Touch and hold the selected prompt to copy it.'}
  };
  applyDraft.onclick=async()=>{
    if(!proposal||!review.open||!shown())return;
    const recipe=draftRecipe();
    if(!applyDraft.disabled)await api.openDraft(recipe,()=>shown()&&review.open);
  };
  // A revision has its own text and attachment names. A saved tag can now refer
  // to a different file, so never request its current poster for an old turn.
  const editText=get('revision-text'),originals=get('original-files'),confirmRevision=get('confirm-revision');
  const warningKey='studio.phone.skipRevisionWarning';
  let revision=null;
  const revisionTags=api.mentions(revise,editText,{
    ink:get('revision-ink'),shown:()=>shown()&&revise.open,privacy:api.privacy,
    resolve:tag=>({saved:revision?.refs.get(tag)}),
    poster:tag=>api.call({action:'preview',thread,hidden:!!state.hidden,tag,turn:revision.request.turn}),
    insert(tag){
      const start=editText.selectionStart,end=editText.selectionEnd;
      const value=(start&&!/\s/.test(editText.value[start-1])?' ':'')+tag+' ';
      if(editText.value.length-end+start+value.length>editText.maxLength)return say('revision-status','The message is full.');
      editText.setRangeText(value,start,end,'end');
      editText.focus();editText.dispatchEvent(new Event('input',{bubbles:true}));
    }
  });
  editText.oninput=e=>{
    if(!revision)return;
    say('revision-status');
    revisionTags.paint(revision.refs);
    if(!e.isComposing)revisionTags.caretTip();
  };
  function clearRevision(){
    revision=null;editText.value='';originals.replaceChildren();
    revisionTags.paint(new Set());say('revision-status');get('skip-warning').checked=false;
  }
  revise.onclose=()=>{if(!revise.open)clearRevision()};
  get('close-revision').onclick=get('cancel-revision').onclick=()=>revise.close();
  function startRevision(msg,action){
    if(!shown()||blocked()||!state||state.busy||!thread||!msg.turn||revise.open)return;
    closeTip();clearRevision();
    let skip=false;
    try{skip=localStorage.getItem(warningKey)==='yes'}catch{}
    const request={action,thread,hidden:!!state.hidden,turn:msg.turn};
    const editing=action==='edit';
    if(!editing&&skip)return void run(request);
    const refs=fileLabels(msg);
    revision={request,refs};
    get('revision-title').textContent=editing?'Edit message':'Regenerate reply?';
    confirmRevision.textContent=editing?'Send edit':'Regenerate';
    get('revision-hint').textContent=editing?
      'Edits reuse the original attachments. Asking to generate media can queue a job.':
      'Studio will rewrite the reply using the original attachments. No media will be generated.';
    get('revision-editor').hidden=!editing;
    get('revision-warning').hidden=skip;
    if(editing){
      editText.value=msg.text||'';
      for(const {tag,name} of refs.values()){
        const chip=revisionTags.tagButton(tag);
        chip.append(node('span',name));
        chip.setAttribute('aria-label','Insert '+tag+' · '+name);
        originals.append(chip);
      }
      revisionTags.paint(refs);
    }
    revise.showModal();revise.querySelector('.sr-revision-body').scrollTop=0;
    if(editing){editText.focus();editText.setSelectionRange(0,0);editText.scrollTop=0;revisionTags.syncInk()}
  }
  confirmRevision.onclick=()=>{
    if(!revision||!revise.open||!shown()||blocked()||!state||state.busy)return;
    const {request}=revision;
    if(request.thread!==thread||request.hidden!==!!state.hidden||!state.messages?.some(m=>m.turn===request.turn)){
      return say('revision-status','The chat changed. Close this window and open the message again.');
    }
    if(request.action==='edit'){
      request.text=editText.value.trim();
      if(!request.text)return say('revision-status','Enter a message first.');
      if(request.text.length>editText.maxLength)return say('revision-status','Shorten your message to 4,000 characters.');
      if(editText.getAttribute('aria-invalid')==='true')return say('revision-status','Correct or remove the missing reference.');
    }
    if(get('skip-warning').checked)try{localStorage.setItem(warningKey,'yes')}catch{}
    revise.close();
    void run(request);
  };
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
    sizePrompt();
    root.classList.toggle('sr-composing',!!prompt.value.trim()||!!files.length);
    const tags=known(),used=paint(tags),list=get('mentions'),suggestions=get('suggestions');
    list.replaceChildren();
    for(const tag of used){
      const present=tags.has(tag);
      list.append(node('small',tag+(present||tag.startsWith('[')?'':' · Missing'),present?'sr-chat-tag':'sr-chat-missing'));
    }
    list.hidden=!used.size;
    const match=prompt.value.slice(0,prompt.selectionStart).match(/(?:^|\s)(@[a-z0-9_-]*)$/i);
    suggestions.replaceChildren();
    const complete=match&&/^@(image|audio|video)[_-]?\d+$/i.test(match[1]);
    suggestions.hidden=!(expanded||match&&!complete);
    get('tags').setAttribute('aria-expanded',String(!suggestions.hidden));
    if(suggestions.hidden)return;
    const clean=t=>t.toLowerCase().replace(/[-_]/g,'');
    const prefix=clean(expanded?'@':match[1]);
    for(const tag of tags)if(clean(tag).startsWith(prefix))suggestions.append(tagButton(tag));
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
    const container=get('files'),strip=node('div',null,'sr-chat-strip');
    if(files.length){
      const bar=node('div',null,'sr-chat-tools');
      bar.append(node('small',files.length+' attached','sr-chat-flex'),button(show?'Hide previews':'Show previews',()=>{
        show=!show;paintFiles();
      }));
      container.append(bar,strip);
    }
    for(const ref of files){
      const row=node('div',null,'sr-ref');
      const remove=button('×',()=>{
        files=files.filter(x=>x!==ref);
        prompt.value=mapTags(prompt.value,(tag,raw)=>tag===ref.tag?'[Missing '+tag.slice(1)+']':raw);
        assignTags();paintFiles();
      });
      remove.setAttribute('aria-label','Remove '+ref.file.name);
      row.append(tagButton(ref.tag),node('span',ref.file.name),remove);
      if(show&&shown()){
        const media=node(ref.kind==='Image'?'img':ref.kind.toLowerCase());
        if(ref.kind==='Image')media.alt=ref.file.name;
        else{media.controls=true;media.playsInline=true;media.preload='metadata'}
        if(ref.file.libraryId){
          const thumb=ref.kind!=='Audio'&&api.thumbnail?.(ref.file.libraryId);
          if(thumb&&ref.kind==='Video')media.poster=thumb;
          if(thumb||ref.kind==='Audio')media.preload='none';
          media.src=ref.kind==='Image'&&thumb||'/result/'+encodeURIComponent(ref.file.libraryId);
        }
        else{const url=URL.createObjectURL(ref.file);urls.add(url);media.src=url}
        row.append(media);
      }
      strip.append(row);
    }
    paintMentions();
  }
  function validateFiles(current,batch){
    const proposed=[...current];
    for(const file of batch){
      const kind=file.libraryId?({image:'Image',audio:'Audio',video:'Video'})[file.kind]:
        /\.(png|jpe?g|webp)$/i.test(file.name)?'Image':/\.mp4$/i.test(file.name)?'Video':/\.wav$/i.test(file.name)?'Audio':'';
      if(!kind)throw Error('Choose JPG, PNG, WebP, H.264 MP4 or PCM WAV.');
      const cap=file.libraryId?96:24;
      if(!file.size||file.size>cap*1024*1024)throw Error('Choose a nonempty file up to '+cap+' MB.');
      if(file.libraryId&&proposed.some(ref=>ref.file.libraryId===file.libraryId))continue;
      proposed.push({kind,file});
    }
    if(proposed.length>(proposed.every(f=>f.kind==='Image')?9:8))throw Error('Attach up to 9 pictures or 8 mixed files.');
    return proposed;
  }
  function checkedFiles(current,batch){
    try{return validateFiles(current,batch)}catch(e){api.notify(e.message)}
  }
  function prepareTransfer(next,file){
    if(blocked())throw Error('Wait for the current Chat request to finish.');
    const draft=next.thread===thread?{files,text:prompt.value}:drafts.get(next.thread);
    const failed=!next.busy&&next.error&&submitted.get(next.thread);
    const existing=failed&&!draft?.text&&!draft?.files.length?failed.files:draft?.files||[];
    const proposed=validateFiles(existing,[file]);
    // Navigate only after validating the destination. Reuse the freshly read
    // thread and preserve the draft and tag assignments belonging to each chat.
    return ()=>{
      ++ticket;waiting=polling=openingHidden=false;active=true;
      // A PC snapshot can still carry the last send's warning. Keep failures
      // visible if this phone is still waiting for that submission's outcome.
      if(next.error&&!submitted.has(next.thread))dismissedErrors.set(next.thread,next.error);
      apply(next,'state');
      files=proposed;show=!api.privacy();expanded=false;
      assignTags();paintFiles();lock();followProgress();
      if(!api.privacy())for(const row of results)row.reveal();
      api.notify(proposed.length===existing.length?'Already attached.':'Attached. Send when ready.');
    };
  }
  function attach(batch){
    // State refreshes can overlap a native picker callback. The picker already
    // checks the originating conversation, and controls are locked on send.
    if(!batch.length)return;
    const proposed=checkedFiles(files,batch);
    if(!proposed)return;
    files=proposed;show=!api.privacy();assignTags();paintFiles();
  }
  let coveredThread='';
  function addToCoveredDraft(id,batch){
    if(!id||id!==coveredThread||thread)return false;
    coveredThread='';
    const draft=drafts.get(id)||{text:'',files:[]};
    const proposed=checkedFiles(draft.files,batch);
    if(proposed){
      drafts.set(id,{text:draft.text,files:proposed});
      api.notify('Attached to your hidden draft. Reopen it in Hidden.');
    }
    return true;
  }

  // Only a small, non-interactive formatting vocabulary. Chat text can never
  // request external content, run markup, or turn into navigation links.
  function sentTags(){
    return new Set([...(state.tags||[]),...(submitted.get(thread)?.files||[]).map(ref=>ref.tag)]);
  }
  function messageBody(text){
    const tags=sentTags();
    const body=markdownBody(text,(part,segment)=>marked(part,segment,tags));
    body.classList.add('sr-chat-body');
    return body;
  }
  const results=[];
  function clearResults(){
    for(const row of results)row.cover();
    results.length=0;
  }
  function paintLog(changed,received=false){
    closeTip();
    clearResults();
    const atEnd=changed||pinned;
    const y=log.scrollTop;
    log.replaceChildren();
    if(!state.messages?.length&&!state.busy){
      log.append(welcome());
    }
    const originalsByTurn=new Map();
    for(const msg of state.messages||[]){
      const mine=msg.role==='user',article=node('article',null,mine?'sr-turn sr-user':'sr-turn sr-reply');
      if(msg.turn){
        if(mine)originalsByTurn.set(msg.turn,fileLabels(msg));
        originalRefs.set(article,originalsByTurn.get(msg.turn));
      }
      const text=String(msg.text||'');
      article.setAttribute('aria-label',mine?'You':'Studio');
      const version=msg.earlier?'Earlier version':msg.revisionKind==='edit'?'Edited':
        msg.revisionKind==='regenerate'?'Regenerated':'';
      if(version)article.append(node('span',version,'sr-turn-version'));
      article.append(messageBody(text));
      if(msg.files?.length){
        const names=node('p',null,'sr-fine');
        marked(names,msg.files.join(' · '),sentTags());
        article.append(names);
      }
      const actions=node('div',null,'sr-chat-tools');
      if(text){
        const copy=button('',async()=>{
          api.notify(await copyText(text)?'Message copied.':'Touch and hold the message to copy it.');
        });
        copy.setAttribute('aria-label','Copy message');
        actions.append(withIcon(copy,'copy'));
      }
      if(msg.turn&&!state.busy){
        const action=mine?'edit':'regenerate';
        const control=withIcon(button(mine?'Edit':'Regenerate reply',()=>startRevision(msg,action)),mine?'new':'refresh');
        control.dataset.revise=action;
        actions.append(control);
      }
      if(!mine&&msg.draft){
        actions.append(withIcon(button('Draft',()=>openDraft(msg),'sr-turn-draft'),'draft'));
      }
      if(!mine&&msg.target==='director'&&api.director)
        actions.append(button(msg.review?'Review in Director':'Open Director',()=>api.director(msg.review)));
      if(!mine&&msg.target==='phone'&&api.device)actions.append(button('Device settings',()=>api.device()));
      if(!mine&&msg.target==='queue'&&api.jobs)actions.append(button('Open Jobs',()=>api.jobs()));
      if(msg.jobIds?.length||!mine&&msg.target==='library')actions.append(button('Open Library',()=>api.library()));
      if(actions.childElementCount)article.append(actions);
      log.append(article);
      for(const item of msg.outputs||[]){
        if(item.id&&api.result){
          const row=api.result(item);results.push(row);article.append(row.box);
          if(shown()&&!api.privacy())row.reveal();
        }else article.append(node('p',item.kind+' · '+item.status,'sr-fine'));
      }
    }
    if(state.busy&&state.revising){
      const pending=node('div','Generating reply…','sr-reply-pending');
      pending.setAttribute('role','status');
      log.append(pending);
    }
    if(!state.messages?.length){log.scrollTop=0;latest.hidden=true}
    else if(atEnd){
      scrollEnd();
      // A long new answer should start within view. Do not jump straight to
      // its final paragraph or move someone who scrolled up while waiting.
      const reply=log.lastElementChild;
      if(received&&reply?.classList.contains('sr-reply')&&reply.offsetHeight>log.clientHeight){
        log.scrollTop+=reply.getBoundingClientRect().top-log.getBoundingClientRect().top-12;
        pinned=nearBottom();latest.hidden=pinned;
      }
    }else log.scrollTop=y;
  }
  function lock(){
    const pending=blocked();
    get('composer').disabled=pending||!state;
    get('draft').disabled=pending||!state;
    confirmRevision.disabled=pending||!!state?.busy;
    for(const control of log.querySelectorAll('[data-revise]'))control.disabled=pending;
    sizePrompt();
    for(const key of ['start','new','refresh','main','hidden','options'])get(key).disabled=pending;
    get('threads').inert=pending;
    get('model').inert=pending||!!state?.busy;
    for(const key of ['rename','hide','restore','autoTitle','confirm-delete','delete','edit-title'])
      get(key).disabled=pending||!!state?.busy;
  }
  function caption(){
    const title=state?.threads.find(t=>t.id===thread)?.title;
    get('name').textContent=(state?.hidden?'Hidden · ':'')+(title||(thread?'Current chat':'New chat'));
  }
  function applyFolder(next,data){
    const {thread:id,action}=data;
    const changeFolder=['hide','restore','delete'].includes(action);
    if(action==='delete'){drafts.delete(id);submitted.delete(id);dismissedErrors.delete(id);if(id===coveredThread)coveredThread=''}
    if(changeFolder&&id===thread){
      // Return to the unsent New chat draft, not the next chat on the PC.
      apply({...next,thread:'',messages:[],hidden:false,threads:next.hidden?[]:next.threads,
        tags:[],references:[],reservedTags:[],error:''},action);
      staleFolder=!!next.hidden;
    }else if(state&&!!state.hidden===!!next.hidden){
      state.threads=next.threads;
      staleFolder=false;
      caption();
    }else if(changeFolder)staleFolder=true;
    // A swipe to close followed by a fresh drawer must not show a late
    // response from another folder, even if the phone is still connected.
    if(!history.open||hiddenFolder!==!!next.hidden)return;
    if(manage.open)manage.close();
    if(action!=='state')get('search').value='';
    rows=next.threads;
    say('folder-status',({hide:'Moved to Hidden.',restore:'Restored to Main.',delete:'Chat deleted.'})[action]);
    paintThreads();
  }
  function apply(next,action){
    const changed=thread!==next.thread;
    if(changed&&action!=='cover')coveredThread='';
    const sent=action==='send'&&!next.error;
    const switched=changed||sent;
    const newMessages=switched||!!next.busy!==!!state?.busy||!!next.revising!==!!state?.revising||
      JSON.stringify(next.messages)!==JSON.stringify(state?.messages);
    const last=next.messages?.at(-1);
    const received=!switched&&newMessages&&last?.role==='assistant'&&last.text!==state?.messages?.at(-1)?.text;
    const repaint=switched||!state||JSON.stringify([next.tags,next.reservedTags,next.references])!==
      JSON.stringify([state.tags,state.reservedTags,state.references]);
    if(sent)submitted.set(next.thread,{text:prompt.value,files});
    if(switched){
      if(action==='delete'||sent)drafts.delete(thread);
      else if(prompt.value||files.length)drafts.set(thread,{text:prompt.value,files});
      else drafts.delete(thread);
      const draft=sent?null:drafts.get(next.thread);
      files=draft?.files||[];prompt.value=draft?.text||'';expanded=false;show=shown()&&!api.privacy();
      if(action==='state'||sent)dismiss();
    }
    // Upload processing and model checks finish on the desktop after Send returns.
    // Keep the unsent draft intact on an error without replacing new typing.
    const failed=!next.busy&&next.error&&submitted.get(next.thread);
    if(failed&&!prompt.value&&!files.length){prompt.value=failed.text;files=failed.files;show=false}
    // A legacy host can restore only the most recent submission. Current
    // hosts identify each attachment using the source for this exact turn.
    if(changed||sent||lastUpload&&!next.revising&&!next.messages.some(m=>m.turn===lastUpload.turn))lastUpload=null;
    const sentFiles=submitted.get(next.thread);
    if(!next.busy&&!failed&&sentFiles?.files.length&&last?.turn&&last.draft&&
        next.messages.at(-2)?.text===sentFiles.text.trim())lastUpload={turn:last.turn,files:sentFiles.files};
    if(!next.busy)submitted.delete(next.thread);
    const modelChanged=!state||state.model!==next.model;
    thread=next.thread;state=next;staleFolder=false;
    caption();
    if(history.open&&!!next.hidden===hiddenFolder){rows=next.threads;paintThreads()}
    if(!settings.open||modelChanged||!get('model').childElementCount)paintModels();
    get('modelName').textContent=next.modelName||'Studio';
    if(newMessages||repaint)paintLog(switched,received);
    if(repaint||failed||modelChanged){assignTags();paintFiles()}
    if(next.error!==dismissedErrors.get(thread)||['send','edit','regenerate'].includes(action))dismissedErrors.delete(thread);
    const error=dismissedErrors.has(thread)?'':next.error;
    status.textContent=error||(next.busy&&!next.revising?next.stage||'Studio is working…':'');
    status.classList.toggle('sr-problem',!!error);
    status.hidden=!status.textContent;
  }
  function followProgress(){
    clearTimeout(poll);
    const live=state?.messages?.some(m=>m.outputs?.some(o=>['queued','running'].includes(o.status)));
    if(shown()&&(state?.busy||live))poll=setTimeout(()=>run({action:'state',thread},[],true),state.busy?2800:5000);
  }
  function chooseVideo({options,seconds,mode,token}){
    if(!Array.isArray(options)||!options.length||!token||options.some(o=>!o?.id||!o.name))
      throw Error('Video options changed. Try sending again.');
    const list=get('video-models');
    const source=({text:'Text to video',frames:'Frames',omni:'Omni'})[mode];
    get('video-details').textContent=[source,Number(seconds)>0?Number(seconds)+'s':'','Runs on your PC'].filter(Boolean).join(' · ');
    let selected=null;
    list.replaceChildren();
    for(const [i,option] of options.entries()){
      const pick=button('',()=>{
        if(!videoChoice.open||!shown())return;
        selected=option;videoChoice.close();
      },'sr-choice');
      pick.dataset.videoModel=option.id;
      const info=node('span');
      if(i===0)info.append(node('span','Recommended','sr-video-best'));
      info.append(node('strong',option.name),node('small',option.description));
      pick.append(info,withIcon(node('span','Generate','sr-video-run'),'video'));
      list.append(pick);
    }
    videoChoice.querySelector('[data-video-cancel]').onclick=()=>videoChoice.close();
    return new Promise(resolve=>{
      videoChoice.onclose=()=>{
        list.replaceChildren();videoChoice.onclose=null;
        resolve(selected);
      };
      videoChoice.showModal();list.scrollTop=0;
    });
  }
  async function run(data,attachments=[],background=false,folderOnly=false){
    if(blocked()||background&&waiting||!shown())return;
    const id=++ticket,revising=data.action==='edit'||data.action==='regenerate';
    const original=revising?state:null,version=coverVersion;
    let resumeEdit;
    if(data.hidden===undefined&&state?.hidden&&thread===data.thread)data.hidden=true;
    openingHidden=!!data.hidden;
    clearTimeout(poll);waiting=true;polling=background;lock();
    if(!background&&!folderOnly){
      status.classList.remove('sr-problem');
      status.hidden=data.action!=='send'&&!!state;
      status.textContent=data.action==='send'?'Sending…':'Opening chat…';
    }
    try{
      if(revising){
        // The round trip to the PC may take several seconds. Replace only this
        // view until the PC acknowledges the revision. Leave saved drafts alone.
        const index=original.messages.findIndex(m=>m.role==='user'&&m.turn===data.turn);
        if(index<0)throw Error('The chat changed. Reopen the conversation.');
        const request=original.messages[index];
        const pending={...request,text:data.text??request.text,revisionKind:data.action};
        state={...original,messages:[...original.messages.slice(0,index),pending],busy:true,revising:true,error:''};
        paintLog(true);
      }
      if(data.action==='send'){
        data.refs=[];
        if(state?.acceptsLabels&&attachments.length)data.labels=attachments.map(ref=>
          ref.file.name.split(/[\\/]/).at(-1).replace(/[\x00-\x1f]/g,'').slice(-140)||'Attachment');
        for(const ref of attachments){
          if(ref.file.libraryId){data.refs.push(ref.file.libraryId);continue}
          status.textContent='Uploading '+(data.refs.length+1)+' of '+attachments.length+'…';
          ref.uploadId=ref.uploadId||await api.upload(ref.file);
          if(id!==ticket)return;
          data.refs.push(ref.uploadId);
          localPreviews.set(ref.uploadId,ref.file);
          if(localPreviews.size>9)localPreviews.delete(localPreviews.keys().next().value);
        }
        status.textContent='Sending to Studio…';
      }
      let next=await api.call(data);
      if(id!==ticket)return;
      if(next?.videoChoice&&(data.action==='send'||data.action==='edit')){
        // A preflight reply is not a conversation snapshot. Keep the original
        // transcript, composer and uploaded file handles until a model is chosen.
        const pending=state,choice=next.videoChoice;
        if(original){state=original;paintLog(true)}
        status.hidden=true;status.textContent='';
        if(!shown()||version!==coverVersion)return;
        const option=await chooseVideo(choice);
        if(id!==ticket||version!==coverVersion||!shown())return;
        if(!option){
          if(original)resumeEdit=original.messages.find(m=>m.role==='user'&&m.turn===data.turn);
          return;
        }
        if(original){
          const text=data.text+' using '+option.name;
          if(text.length>editText.maxLength){
            resumeEdit=original.messages.find(m=>m.role==='user'&&m.turn===data.turn);
            throw Error('Shorten the message to fit the model name.');
          }
          state=pending;paintLog(true);
          next=await api.call({...data,text});
        }else{
          status.hidden=false;status.textContent='Sending to Studio…';
          next=await api.call({...data,model:'video:'+choice.token+':'+option.id});
        }
        if(id!==ticket)return;
        if(next?.videoChoice)throw Error('Video options changed. Try sending again.');
      }
      if(!Array.isArray(next?.threads)||typeof next.thread!=='string')throw Error(next?.error||'Chat is unavailable.');
      if(revising&&next.thread!==data.thread)throw Error(next.error||'The chat changed. Reopen the conversation.');
      if(!!next.hidden!==!!data.hidden)throw Error('Update Studio on your PC to manage hidden chats.');
      if(revising&&!next.error)pinned=true;
      if(folderOnly){
        if(background&&(!history.open||manage.open||hiddenFolder!==!!next.hidden))return;
        if(!background||JSON.stringify(rows)!==JSON.stringify(next.threads))applyFolder(next,data);
      }else apply(next,data.action);
    }catch(error){
      if(id!==ticket)return;
      if(folderOnly){
        if(history.open)say(manage.open?'action-status':'folder-status',error.message||'Could not reach Chat.');
        return;
      }
      if(original){state=original;paintLog(true)}
      dismiss();status.classList.add('sr-problem');
      status.hidden=false;
      status.textContent=(error.message||'Could not reach Chat.')+(data.action==='send'?' Refresh before sending again.':'');
    }finally{
      if(id===ticket){
        waiting=polling=openingHidden=false;lock();
        if(resumeEdit&&version===coverVersion&&shown()){
          startRevision({...resumeEdit,text:data.text},'edit');
          if(!status.hidden)say('revision-status',status.textContent);
        }
        followProgress();
      }
    }
  }
  function send(){
    const text=prompt.value.trim();
    if(!text)return api.notify('Enter a message first.');
    if(blocked()||!state||state.busy)return;
    if(get('mentions').querySelector('.sr-chat-missing'))return api.notify('Attach the missing reference or correct its tag.');
    const request={action:'send',thread,text};
    void run(request,[...files]);
  }
  function refresh(){
    active=true;
    if(shown()&&!api.privacy()){
      if(files.length){show=true;paintFiles()}
      for(const row of results)row.reveal();
    }
    if(!waiting)return run({action:'state',thread});
  }
  function cover(){
    ++coverVersion;
    for(const row of results)row.cover();
    active=false;clearTimeout(poll);show=expanded=false;dismiss();
    if(openingHidden||state?.hidden){
      ++ticket;waiting=polling=openingHidden=false;
      if(state?.hidden){
        if(picker.pendingSelection?.isConnected)coveredThread=thread;
        apply({...state,thread:'',messages:[],hidden:false,threads:[],tags:[],references:[],reservedTags:[],error:'',busy:false},'cover');
        state=null;
      }
      lock();
    }
    hiddenFolder=false;rows=[];get('threads').replaceChildren();get('search').value='';
    clearChoice();say('folder-status');
    paintFiles();get('suggestions').hidden=true;
  }
  function reset(){
    clearResults();
    picker.pendingSelection?.remove();delete picker.pendingSelection;
    ++ticket;waiting=polling=staleFolder=false;state=null;lastUpload=null;localPreviews.clear();thread=coveredThread='';files=[];drafts.clear();submitted.clear();
    dismissedErrors.clear();
    prompt.value=picker.value=get('title').value='';cover();
    for(const key of ['messages','threads','model','mentions','suggestions'])get(key).replaceChildren();
    get('name').textContent='New chat';get('modelName').textContent='Studio';
    get('search').value='';
    status.hidden=true;status.textContent='';lock();
  }
  get('new').onclick=get('start').onclick=()=>{
    dismiss();
    if(thread)void run({action:'state',thread:''});
    else{scrollEnd();prompt.focus()}
  };
  function paintModels(){
    const models=state?.models||[],list=get('model'),filter=get('model-filter');
    filter.parentElement.hidden=models.length<5;
    const query=filter.parentElement.hidden?'':filter.value.toLowerCase().trim();
    list.replaceChildren();
    for(const m of models){
      if(!m.name.toLowerCase().includes(query))continue;
      const selected=m.id===state.model;
      const b=button('',()=>{
        if(blocked()||state.busy)return;
        settings.close();
        if(!selected)void run({action:'model',thread,model:m.id});
      },'sr-choice');
      b.dataset.id=m.id;b.setAttribute('aria-pressed',String(selected));
      const glyph=withIcon(node('span',null,'sr-symbol'),'chat');
      const info=node('span');
      const specs=[m.size>0?(m.size/1073741824).toFixed(1)+' GB':'',m.vision?'Vision':'',m.audio?'Audio':''].filter(Boolean);
      info.append(node('strong',m.name),node('small',specs.join(' · ')||'On this PC'));
      b.append(glyph,info);list.append(b);
    }
    if(!list.childElementCount)list.append(node('p',models.length?'No matching models.':'Add a language model in Studio on your PC.','sr-fine'));
  }
  get('model-filter').oninput=paintModels;
  settings.addEventListener('close',()=>{get('model-filter').value='';paintModels()});
  get('send').onclick=send;
  get('tags').onclick=()=>{
    if(!get('suggestions').hidden){
      expanded=false;get('suggestions').hidden=true;get('tags').setAttribute('aria-expanded','false');
    }else{expanded=true;paintMentions()}
  };
  picker.onchange=()=>{const added=Array.from(picker.files);picker.value='';attach(added)};
  api.attach?.(picker,attach,()=>Math.max(0,(files.some(r=>r.kind!=='Image')?8:9)-files.length),()=>thread,addToCoveredDraft);
  prompt.oninput=e=>{expanded=false;paintMentions();if(!e.isComposing){keepCaret();syncInk();caretTip()}};
  prompt.oncompositionend=caretTip;
  prompt.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.isComposing){e.preventDefault();send()}};
  reset();
  return {refresh,cover,reset,prepareTransfer};
}
