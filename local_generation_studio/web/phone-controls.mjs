// Shared phone sheets. Keep the native form controls as the workflow's source of truth.
export function mountPhoneControls(root,api){
  const paths={
    close:'M6 6l12 12M6 18 18 6',back:'M20 12H4m7-7-7 7 7 7',down:'M6 9l6 6 6-6',
    next:'M9 6l6 6-6 6',search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6',
    image:'M3 4h18v16H3zM4 17l5-5 4 4 3-3 5 5M16 8h.1',
    video:'M3 5h13v14H3zM16 10l5-3v10l-5-3',audio:'M3 10v4M7.5 6v12M12 3v18M16.5 8v8M21 10v4',
    camera:'M3 6h4l2-3h6l2 3h4v14H3zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    pc:'M2 4h20v13H2zM8 21h8M12 17v4',file:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4',
    layers:'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
    tune:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    ratio:'M2 6h20v12H2zM6 9v2m12 2v2',grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    sort:'M3 5h12M3 11h9M3 17h5M18 6v14m-4-4 4 4 4-4',
    refresh:'M20 10a8 8 0 1 0-1 7M20 4v6h-6',download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    spark:'M10 3l2.6 6.4L19 12l-6.4 2.6L10 21l-2.6-6.4L1 12l6.4-2.6zM20 2v6m-3-3h6',
    shield:'M12 2 4 5v6q0 6 8 11 8-5 8-11V5ZM8 11l3 3 5-5',
    bell:'M18 10a6 6 0 0 0-12 0c0 6-3 6-3 7h18c0-1-3-1-3-7M10 21h4',
    eye:'M2 12q10-14 20 0-10 14-20 0M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    edit:'M4 16 17 3l4 4L8 20H4zM14 6l4 4M13 20h8',
    chat:'M4 4h16v13H9l-5 4zM8 9h8M8 13h5',add:'M5 12h14M12 5v14',
    hide:'M3 3l18 18M9 5a11 11 0 0 1 13 7l-3 4M5 7l-3 5q4 7 10 7l4-1M9 10a3 3 0 0 0 5 5',
  };
  const el=(type,cls,text)=>{
    const e=document.createElement(type);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;
  };
  function icon(key){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',paths[key]||paths.tune);svg.append(path);return svg;
  }
  function symbol(key){
    const mark=el('span','sr-symbol');mark.dataset.icon=key;mark.append(icon(key));return mark;
  }
  function button(label,fn,cls=''){
    const b=el('button',cls);b.type='button';b.setAttribute('aria-label',label);b.onclick=fn;return b;
  }
  function option(key,label,detail,click,selected){
    const b=button(label,click,'sr-choice'),text=el('span');
    text.append(el('strong','',label));
    if(detail)text.append(el('small','',detail));
    b.append(symbol(key),text);
    if(selected===undefined)b.append(icon('next'));else b.setAttribute('aria-pressed',String(selected));
    return b;
  }
  let serial=0,cleanup;
  const sheet=el('dialog','sr-sheet');
  root.append(sheet);
  function clear(){
    serial++;
    cleanup?.();cleanup=null;
    for(const v of sheet.querySelectorAll('audio,video')){v.pause();v.removeAttribute('src');v.load()}
    sheet.replaceChildren();
  }
  function close(){if(sheet.open)sheet.close();clear()}
  sheet.onclose=()=>{if(!sheet.open)clear()};
  sheet.onclick=e=>{
    if(e.target!==sheet)return;
    const r=sheet.getBoundingClientRect();
    if(e.clientY<r.top||e.clientX<r.left||e.clientX>r.right)close();
  };
  function panel(title,back){
    clear();
    const head=el('div','sr-sheet-head'),dismiss=button('Close',close);
    dismiss.autofocus=true;dismiss.append(icon('close'));
    if(back){const b=button('Back',back);b.append(icon('back'));head.append(b)}
    head.append(el('h2','',title),dismiss);
    const content=el('div','sr-sheet-content');
    sheet.setAttribute('aria-label',title);sheet.append(head,content);
    if(!sheet.open)sheet.showModal();
    dismiss.focus({preventScroll:true});
    return content;
  }
  function confirmAction(question,label='Continue',danger=false){
    const content=panel(question),row=el('div','sr-sheet-buttons');
    return new Promise(resolve=>{
      cleanup=()=>resolve(false);
      const ok=button(label,()=>{resolve(true);close()},danger?'sr-danger':'sr-main');
      ok.textContent=label;
      const no=button('Cancel',close);no.textContent='Cancel';
      row.append(no,ok);content.append(row);
    });
  }
  function search(title){
    const box=el('label','sr-talk-search'),input=el('input');
    input.type='search';input.placeholder=title;input.maxLength=128;
    input.autocomplete='off';input.setAttribute('aria-label',title);
    box.append(icon('search'),input);return {box,input};
  }
  // Keep the media choices visible, including on the smallest phone.
  function mediaFilter(change,video=true,audio=true){
    const bar=el('div','sr-media-filter');
    bar.setAttribute('role','group');bar.setAttribute('aria-label','Media');
    for(const [key,label] of [['all','All'],['video','Videos'],['image','Images'],['audio','Audio']]){
      if(key==='video'&&!video||key==='audio'&&!audio)continue;
      const b=button(label,()=>{
        if(b.getAttribute('aria-pressed')==='true')return;
        for(const child of bar.children)child.setAttribute('aria-pressed',String(child===b));
        change(key);
      });
      b.textContent=label;b.dataset.media=key;b.setAttribute('aria-pressed',String(key==='all'));
      bar.append(b);
    }
    return bar;
  }
  // Keep generated originals on the PC. Only pass the opaque ID on Send.
  // Other workspaces convert compatible files to generation inputs separately.
  function chatReference(item){
    if(!item.id||!item.size||item.size>96*1024*1024||
       !/\.(?:png|jpe?g|webp|mp4|mov|webm|m4v|wav|flac|mp3|opus|ogg|m4a|aac)$/i.test(item.name))return;
    return {libraryId:item.id,name:item.name,size:item.size,kind:item.kind};
  }
  function sendToChat(item,read,attachTo){
    const file=chatReference(item);
    if(!file)return api.notify('Chat supports media up to 96 MB.');
    const body=panel('Send to Chat'),current=serial;
    const summary=el('div','sr-to-chat');
    const info=el('span');
    info.append(el('strong','',file.name),el('small','','Attach as a draft. Send when ready.'));
    summary.append(symbol(item.kind),info);
    const {box,input}=search('Search chats');
    const controls=el('div','sr-destination-search');
    const toggle=button('Hidden conversations',()=>load(!hidden),'sr-folder-toggle');
    controls.append(box,toggle);
    const list=el('div','sr-choices sr-destinations'),note=el('p','sr-fine');
    note.setAttribute('role','status');
    const create=option('add','New chat','',()=>select(''));
    create.classList.add('sr-start-chat');
    body.append(summary,controls,create,note,list);
    let version=0,hidden=false,threads=[],empty,opening=false;
    const live=id=>current===serial&&id===version&&sheet.open&&api.workspace();
    function status(text=''){note.textContent=text;note.hidden=!text}
    function paint(){
      list.replaceChildren();
      const q=input.value.trim().toLowerCase();
      for(const chat of threads){
        if(!chat.title.toLowerCase().includes(q))continue;
        list.append(option(hidden?'hide':'chat',chat.title,'',()=>select(chat.id)));
      }
      if(!list.childElementCount&&note.hidden)
        list.append(el('p','sr-fine',q?'No matching chats.':hidden?'No hidden conversations.':'No conversations yet.'));
    }
    async function load(folder){
      const id=++version;
      hidden=folder;threads=[];empty=null;
      input.value='';input.placeholder=hidden?'Search hidden chats':'Search chats';
      input.setAttribute('aria-label',input.placeholder);
      toggle.setAttribute('aria-label',hidden?'Back to chats':'Hidden conversations');
      toggle.setAttribute('aria-pressed',String(hidden));
      toggle.replaceChildren(icon(hidden?'back':'hide'));
      create.hidden=hidden;create.disabled=true;
      status(hidden?'Loading hidden conversations…':'Loading chats…');paint();
      try{
        const page=await read('',hidden);
        if(!live(id))return;
        empty=page;threads=page.threads;create.disabled=false;
        status();paint();
      }catch(e){if(live(id))status(e.message)}
    }
    async function select(thread){
      if(opening||!live(version))return;
      const id=++version;
      opening=true;toggle.disabled=input.disabled=create.disabled=list.inert=true;
      status('Opening chat…');
      try{
        const page=thread?await read(thread,hidden):empty;
        if(!live(id))return;
        attachTo(page,file);
      }catch(e){
        if(!live(id))return;
        opening=false;toggle.disabled=input.disabled=create.disabled=list.inert=false;
        status(e.message);
      }
    }
    input.oninput=paint;
    void load(false);
  }
  // A single picker design serves Create, Director, filters and analysis settings.
  const registered=new WeakMap();
  const glyph=label=>/model/i.test(label)?'layers':/duration|seconds/i.test(label)?'clock':
    /canvas|aspect|resolution/i.test(label)?'ratio':/sort/i.test(label)?'sort':/media|project/i.test(label)?'grid':
    /shot|frames/i.test(label)?'video':/audio/i.test(label)?'audio':'tune';
  function choices(select,title){
    const content=panel(title),list=el('div','sr-choices');
    const {box,input}=search('Search '+title.toLowerCase());
    const options=Array.from(select.options);
    if(options.length>8)content.append(box);
    content.append(list);
    function fill(){
      list.replaceChildren();
      for(const opt of options){
        if(opt.hidden||!opt.text.toLowerCase().includes(input.value.trim().toLowerCase()))continue;
        const m=title==='Model'&&api.models().find(m=>m.kind+':'+m.id===opt.value||m.id===opt.value);
        const info=m?m.modes.map(k=>({text:'Text',edit:'Edit',frames:'Frames',omni:'Omni'})[k]||k).join(' · '):'';
        const item=option(m?.kind||glyph(title),opt.text,info,()=>{
          close();
          if(!select.isConnected||select.matches(':disabled')||opt.disabled||!select.contains(opt)||opt.selected)return;
          select.value=opt.value;
          for(const event of ['input','change'])select.dispatchEvent(new Event(event,{bubbles:true}));
          sync();
        },opt.selected);
        item.disabled=opt.disabled;list.append(item);
      }
      if(!list.childElementCount)list.append(el('p','sr-fine','No matching choices.'));
    }
    input.oninput=fill;fill();
    if(options.length>8)list.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  }
  function sync(){
    for(const sel of root.querySelectorAll('label>select')){
      let row=registered.get(sel);
      if(!row){
        const title=sel.parentElement.firstChild?.textContent.trim()||'Choose';
        const b=button(title,()=>choices(sel,title),'sr-select');
        b.setAttribute('aria-haspopup','dialog');
        b.dataset.choice=sel.dataset.sr||sel.dataset.chat||title.toLowerCase();
        const name=el('span');
        b.append(icon(glyph(title)),name,icon('down'));
        sel.hidden=true;sel.before(b);
        row={title,b,name};registered.set(sel,row);
      }
      const name=sel.selectedOptions[0]?.text||'Unavailable';
      if(row.name.textContent!==name){
        row.name.textContent=name;
        row.b.setAttribute('aria-label',row.title+' · '+name);
      }
      const disabled=sel.disabled||!sel.options.length;
      if(row.b.disabled!==disabled)row.b.disabled=disabled;
    }
  }
  const changes=new MutationObserver(records=>{
    if(records.some(r=>r.target.tagName==='SELECT'||(r.type==='childList'&&
       Array.from(r.addedNodes).some(n=>n.tagName==='SELECT'||n.querySelector?.('select')))))sync();
  });
  changes.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled']});
  root.addEventListener('change',sync);
  sync();

  // Pickers return selected device files, or opaque Studio output IDs. PC paths
  // and authentication material never enter the picker.
  function attach(picker,add,remaining,context=()=>picker,coveredDraft){
    const label=picker.parentElement;
    const trigger=button(label.textContent.trim().replace(/^＋\s*/,'')||'Attach files',open,'sr-attach');
    trigger.setAttribute('aria-haspopup','dialog');
    trigger.append(...Array.from(label.childNodes).filter(n=>n!==picker));
    label.before(trigger);label.hidden=true;
    function open(){
      if(!remaining())return api.notify('Remove a reference before adding another.');
      const token=context();
      const active=()=>picker.isConnected&&token===context()&&!picker.closest('[data-page][hidden]');
      const accept=picker.accept,video=accept.includes('video'),audio=accept.includes('audio');
      function pick(types,camera=false){
        close();
        const input=el('input');input.type='file';input.accept=types;input.hidden=true;
        input.multiple=picker.multiple&&!camera&&remaining()>1;
        if(camera)input.setAttribute('capture','environment');
        // Returning from the system picker can resume the page before change fires.
        // Keep the original draft mounted until the result arrives or is cancelled.
        picker.pendingSelection=input;
        const finish=()=>{
          input.remove();
          if(picker.pendingSelection===input)delete picker.pendingSelection;
        };
        input.oncancel=finish;
        input.onchange=()=>{
          if(!input.isConnected)return;
          const batch=Array.from(input.files);finish();
          if(!batch.length)return;
          if(active())add(batch);
          else if(coveredDraft?.(token,batch))return;
          else api.notify('The draft changed. Reopen it to attach the file.');
        };
        root.querySelectorAll('input[data-sr-transient]').forEach(i=>i.remove());
        input.dataset.srTransient='';root.append(input);input.click();
      }
      function sources(){
        const body=panel('Add references');
        const tiles=el('div','sr-sources');
        const tile=(key,label,fn)=>{
          const item=button(label,fn);
          item.append(symbol(key),el('span','',label));tiles.append(item);
        };
        tile('image','Photos',()=>pick(video?'image/*,video/*':'image/*'));
        tile('camera','Camera',()=>pick('image/*',true));
        if(api.workspace())tile('pc','PC Library',library);
        body.append(tiles);
        const extra=el('div','sr-choices');
        if(video)extra.append(option('video','Record video','Use your camera',()=>pick('video/*',true)));
        if(audio)extra.append(option('audio','Audio','WAV from this device',()=>pick('audio/wav,.wav')));
        extra.append(option('file','Files','Browse this device',()=>pick(accept)));
        body.append(extra);
      }
      function library(){
        const body=panel('PC Library',sources),current=serial;
        const chat=picker.dataset.chat==='picker';
        const {box,input}=search('Search generated files');
        const bar=el('div','sr-line'),list=el('div','sr-choices'),footer=el('div','sr-sheet-buttons');
        let version=0,timer,offset=0,reveal=!api.privacy();
        const chosen=new Map();
        const counter=el('small','sr-fine'),toggle=button('Show previews',()=>{reveal=!reveal;paint()});
        const note=el('p','sr-fine'),paging=el('div','sr-line');
        const done=button('Attach selected',()=>{
          if(chosen.size&&active()){close();add([...chosen.values()])}
        },'sr-main');
        done.textContent='Attach';done.disabled=true;
        bar.append(counter,toggle);footer.append(done);
        let filter=video||audio?'all':'image';
        body.append(box);
        if(video||audio)body.append(mediaFilter(kind=>{filter=kind;clearTimeout(timer);void load(0)},video,audio));
        body.append(bar,note,list,paging);sheet.append(footer);
        let items=[];
        const live=()=>current===serial&&sheet.open&&active()&&api.workspace();
        function paint(){
          toggle.textContent=reveal?'Hide previews':'Show previews';
          list.replaceChildren();
          for(const item of items){
            const size=(item.size/1048576).toFixed(1)+' MB';
            const allowed=chat?!!chatReference(item):item.size>0&&item.size<=24*1024*1024&&(/\.(png|webp|jpe?g)$/i.test(item.name)||
              video&&/\.mp4$/i.test(item.name)||audio&&/\.wav$/i.test(item.name));
            const b=option(item.kind,item.name,size+(allowed?'':' · Download only'),()=>{
              if(chosen.has(item.id))chosen.delete(item.id);
              else if(chosen.size>=remaining()){note.textContent='Choose up to '+remaining()+' more.';return}
              else chosen.set(item.id,chat?chatReference(item):{name:item.name,size:item.size,libraryId:item.id});
              note.textContent='';
              b.setAttribute('aria-pressed',String(chosen.has(item.id)));
              done.textContent=chosen.size?'Attach '+chosen.size:'Attach';done.disabled=!chosen.size;
            },chosen.has(item.id));
            b.disabled=!allowed;
            if(reveal&&['image','video'].includes(item.kind)&&allowed){
              const poster=api.thumbnail?.(item.id);
              const thumb=el(poster||item.kind==='image'?'img':'video');
              if(poster||item.kind==='image'){thumb.alt='';thumb.loading='lazy'}
              else{
                thumb.playsInline=true;thumb.muted=true;thumb.preload='metadata';
                thumb.onloadedmetadata=()=>{if(thumb.isConnected&&thumb.duration>.05)thumb.currentTime=.05};
              }
              thumb.src=poster||'/result/'+encodeURIComponent(item.id);
              b.firstElementChild.replaceWith(thumb);
            }
            list.append(b);
          }
        }
        async function load(start){
          const id=++version;offset=start;
          list.replaceChildren();paging.replaceChildren();note.textContent='';counter.textContent='Loading…';
          try{
            const result=await api.library({offset,search:input.value.trim(),kind:filter,sort:'new'});
            if(!live()||version!==id)return;
            items=result.items;counter.textContent=result.total+(result.total===1?' file':' files');paint();
            if(!items.length)note.textContent='No matching Studio files.';
            if(start>0){const prev=button('Previous',()=>load(start-20));prev.textContent='Previous';paging.append(prev)}
            if(start+items.length<result.total){const next=button('Next',()=>load(start+20));next.textContent='Next';paging.append(next)}
          }catch(e){if(live()&&version===id)counter.textContent=e.message}
        }
        input.oninput=()=>{clearTimeout(timer);version++;timer=setTimeout(()=>load(0),260)};
        cleanup=()=>clearTimeout(timer);void load(0);
      }
      sources();
    }
  }
  // Chat, Create and the shot editor share one native-textarea highlighter.
  // Each instance owns its listeners, in-flight poster and object URL.
  function mentions(root,prompt,{ink,shown,resolve,poster,insert,privacy=api.privacy}){
    const node=(type,text,cls)=>el(type,cls,text);
    const events=new AbortController();
    const on=(target,type,fn,options)=>target.addEventListener(type,fn,{
      ...(options===true?{capture:true}:options),signal:events.signal
    });
    function dispose(){
      events.abort();closeTip();tip.remove();
    }
    const mention=/@(Image|Video|Audio)[_-]?(\d+)(?![\p{L}\p{M}\p{N}_@/\\-]|\.[\p{L}\p{N}_])/giu;
    function mapTags(text,fn){
      return text.replace(mention,(raw,type,n,i)=>{
        if(i&&/[\p{L}\p{M}\p{N}_.@+%/\\-]/u.test(text[i-1]))return raw;
        return fn('@'+type[0].toUpperCase()+type.slice(1).toLowerCase()+'-'+n,raw,i);
      });
    }
    // Keep native editing, selection handles and the software keyboard. Paint
    // actual tag ranges in the same text metrics, including pasted aliases.
    function marked(parent,text,tags,used){
      const ranges=[];
      mapTags(text,(tag,raw,start)=>{ranges.push({tag,raw,start});return raw});
      for(const m of text.matchAll(/\[Missing (?:Image|Video|Audio)-\d+\]/gi))
        ranges.push({tag:m[0],raw:m[0],start:m.index});
      let index=0;
      for(const {start,tag,raw} of ranges.sort((a,b)=>a.start-b.start)){
        used?.add(tag);
        const mark=node('mark',raw,tags.has(tag)?'sr-chat-tag':'sr-chat-missing');
        mark.dataset.tag=tag;
        if(parent===ink)mark.dataset.start=start;
        parent.append(text.slice(index,start),mark);
        index=start+raw.length;
      }
      parent.append(text.slice(index));
    }
    function syncInk(){
      ink.scrollTop=prompt.scrollTop;
      ink.scrollLeft=prompt.scrollLeft;
    }
    const tip=node('div',null,'sr-tag-tip');
    tip.hidden=true;tip.setAttribute('role','tooltip');root.append(tip);
    let target,tipUrl,hold,hideTip,hoverFrame,caretFrame,heldButton,previewVersion=0;
    function closeTip(){
      clearTimeout(hold?.timer);hold=null;
      cancelAnimationFrame(hoverFrame);cancelAnimationFrame(caretFrame);
      clearTimeout(hideTip);hideTip=null;target=null;++previewVersion;
      tip.hidden=true;
      const player=tip.querySelector('video,audio');
      if(player){player.pause();player.removeAttribute('src');player.load()}
      tip.replaceChildren();
      if(tipUrl)URL.revokeObjectURL(tipUrl);
      tipUrl=null;
    }
    function tagButton(tag){
      const b=button(tag,()=>{
        if(heldButton===b){heldButton=null;return}
        insert(tag);
      },'sr-chat-tag');
      b.dataset.tag=b.textContent=tag;
      return b;
    }
    function placeTip(rect){
      const view=window.visualViewport,top=view?.offsetTop||0,left=view?.offsetLeft||0;
      const width=view?.width||innerWidth,height=view?.height||innerHeight;
      const x=rect.left+rect.width/2-tip.offsetWidth/2,h=tip.offsetHeight;
      const y=rect.top-top>h+14?rect.top-h-10:rect.bottom+10;
      tip.style.left=Math.max(left+8,Math.min(left+width-tip.offsetWidth-8,x))+'px';
      tip.style.top=Math.max(top+6,Math.min(top+height-h-6,y))+'px';
    }
    function visiblePart(el,x,y){
      const crop=(ink.contains(el)?prompt:el.closest('.sr-chat-log,.sr-chat-strip,[data-chat=suggestions]'))?.getBoundingClientRect();
      const parts=[...el.getClientRects()].filter(r=>!crop||r.bottom>crop.top&&r.top<crop.bottom&&r.right>crop.left&&r.left<crop.right);
      return x===undefined?parts.at(-1):parts.find(r=>x>=r.left-1&&x<=r.right+1&&y>=r.top&&y<=r.bottom);
    }
    function hit(e){
      if(e.target!==prompt)return e.target.closest?.('[data-tag]');
      return [...ink.querySelectorAll('mark')].find(el=>visiblePart(el,e.clientX,e.clientY));
    }
    function openTip(el,rect=el&&visiblePart(el)){
      if(!el||!rect||!shown()||!root.contains(el)||root.querySelector('dialog[open]'))return closeTip();
      if(el===target){placeTip(rect);return}
      closeTip();
      target=el;
      const tag=el.dataset.tag;
      const {local,saved}=resolve(tag,el);
      const missing=el.classList.contains('sr-chat-missing');
      const name=local?.file.name||saved?.name||tag;
      const kind=tag.slice(1).split('-')[0].toLowerCase();
      const caption=node('span',missing?'Missing reference':name);
      caption.prepend(icon(missing?'hide':kind));tip.append(caption);
      tip.hidden=false;
      placeTip(rect);
      if(missing||privacy()||!local&&!saved)return;
      const version=previewVersion;
      const current=()=>version===previewVersion&&shown()&&!privacy()&&root.contains(el);
      if(local){
        const thumb=local.file.libraryId&&kind!=='audio'&&api.thumbnail?.(local.file.libraryId);
        const media=node(thumb||kind==='image'?'img':kind);
        media.setAttribute('aria-hidden','true');
        if(thumb||kind==='image')media.alt='';
        else{
          media.playsInline=true;media.preload=local.file.libraryId&&kind==='audio'?'none':'metadata';
          if(kind==='video'){
            media.muted=true;
            media.onloadedmetadata=()=>{if(current()&&media.duration>.05)media.currentTime=.05};
          }else media.controls=true;
        }
        media.onerror=()=>{if(current()){media.remove();placeTip(rect)}};
        media.src=local.file.libraryId?thumb||'/result/'+encodeURIComponent(local.file.libraryId):
          (tipUrl=URL.createObjectURL(local.file));
        tip.prepend(media);placeTip(rect);
      }else if(poster){
        // Fetch only a small poster/waveform for a saved reference. Never
        // request an original file path or put an attachment in chat state.
        void (async()=>{
          try{
            const result=await poster(tag,el);
            if(!current()||result.tag!==tag)return;
            if(kind==='audio'&&Array.isArray(result.peaks)){
              const wave=node('div',null,'sr-wave');
              for(const peak of result.peaks.slice(0,48)){
                const bar=node('i');
                bar.style.height=Math.max(4,Math.min(100,Number(peak)||0))+'%';wave.append(bar);
              }
              tip.prepend(wave);
            }else if(kind!=='audio'&&typeof result.poster==='string'&&result.poster.length<160000){
              const picture=node('img');picture.alt='';
              const data=Uint8Array.from(atob(result.poster),ch=>ch.charCodeAt(0));
              picture.src=tipUrl=URL.createObjectURL(new Blob([data],{type:'image/jpeg'}));
              tip.prepend(picture);
            }
            placeTip(rect);
          }catch{ /* Keep the filename if preview decoding or access failed. */ }
        })();
      }
    }
    function caretTip(){
      cancelAnimationFrame(caretFrame);
      caretFrame=requestAnimationFrame(()=>{
        if(!shown()||document.activeElement!==prompt||hold||heldButton)return;
        const pos=prompt.selectionStart;
        const mark=pos===prompt.selectionEnd&&[...ink.querySelectorAll('mark')].find(m=>
          pos>=+m.dataset.start&&pos<=+m.dataset.start+m.textContent.length);
        if(mark)openTip(mark);
        else if(ink.contains(target))closeTip();
      });
    }
    function dismissAfterTouch(){clearTimeout(hideTip);hideTip=setTimeout(closeTip,2600)}
    on(document,'selectionchange',caretTip);
    on(prompt,'select',caretTip);
    on(prompt,'click',caretTip);
    on(prompt,'keyup',e=>{if(e.key!=='Escape')caretTip()});
    on(root,'keydown',()=>{heldButton=null});
    on(root,'pointerdown',e=>{
      if(tip.contains(e.target))return;
      heldButton=null;closeTip();
      if(e.pointerType==='mouse'||!e.isPrimary)return;
      const el=hit(e);if(!el)return;
      const {clientX:x,clientY:y}=e;
      hold={x,y,el,timer:setTimeout(()=>{
        if(el.matches('button'))heldButton=el;
        openTip(el,visiblePart(el,x,y)||visiblePart(el));dismissAfterTouch();
      },400)};
    },true);
    on(root,'pointermove',e=>{
      if(e.pointerType!=='mouse'&&!(e.pointerType==='pen'&&!e.buttons)){
        if(hold&&Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>9)closeTip();
        return;
      }
      if(e.buttons||tip.contains(e.target))return;
      cancelAnimationFrame(hoverFrame);
      hoverFrame=requestAnimationFrame(()=>{
        const el=hit(e);
        openTip(el,el&&visiblePart(el,e.clientX,e.clientY));
      });
    },{passive:true});
    on(root,'contextmenu',e=>{
      const el=hold?.el||hit(e);
      if(!el)return;
      e.preventDefault();
      if(el.matches('button'))heldButton=el;
      openTip(el);dismissAfterTouch();
    });
    for(const event of ['pointerup','pointercancel','pointerleave'])on(root,event,()=>{
      clearTimeout(hold?.timer);hold=null;
      if(event==='pointerleave'&&target&&!hideTip)closeTip();
    });
    on(document,'scroll',e=>{
      if(e.target===ink||e.target!==document&&!root.contains(e.target)&&!e.target.contains?.(root))return;
      if(e.target===prompt)syncInk();
      if(target||hold)closeTip();
    },{capture:true,passive:true});
    on(root,'focusout',e=>{if(!hold&&!hideTip&&!tip.contains(e.relatedTarget))closeTip()});
    const resized=()=>{if(!hold){closeTip();caretTip()}};
    if(window.visualViewport)on(window.visualViewport,'resize',resized);
    on(window,'resize',resized);
    on(document,'visibilitychange',closeTip);
    on(root,'keydown',e=>{if(e.key==='Escape')closeTip()});
    function paint(tags){
      closeTip();
      const used=new Set();
      ink.replaceChildren();
      marked(ink,prompt.value,tags,used);
      ink.hidden=!used.size;
      syncInk();
      prompt.setAttribute('aria-invalid',String([...used].some(tag=>!tags.has(tag))));
      return used;
    }
    return {closeTip,caretTip,syncInk,marked,mapTags,paint,tagButton,dispose};
  }
  function referenceField(root,prompt,{poster,privacy=api.privacy}={}){
    prompt.setAttribute('aria-label','Prompt');
    const wrap=el('div','sr-write sr-reference-field'),ink=el('div','sr-field-ink');
    ink.hidden=true;ink.setAttribute('aria-hidden','true');
    prompt.before(wrap);wrap.append(ink,prompt);
    let refs=[];
    const view=mentions(root,prompt,{
      ink,privacy,
      poster:poster&&((tag,el)=>poster(tag,el,refs.find(r=>r.tag===tag)?.file)),
      shown:()=>!document.hidden&&prompt.isConnected&&!prompt.closest('[hidden],[inert]'),
      resolve(tag){
        const item=refs.find(r=>r.tag===tag);
        if(item?.file?.posterRequest){
          const {local,name}=item.file;
          return local?{local:{...item,file:local}}:{saved:{name}};
        }
        return item?.file?{local:item}:{saved:item};
      },
      insert(tag){
        const end=prompt.selectionEnd,start=prompt.selectionStart;
        const prefix=prompt.value.slice(0,start).match(/(?:^|\s)(@[a-z0-9_-]*)$/i)?.[1]||'';
        const before=start-prefix.length;
        const value=(before&&!/\s/.test(prompt.value[before-1])?' ':'')+tag+' ';
        if(prompt.value.length-end+before+value.length>prompt.maxLength)return api.notify('The prompt is full.');
        prompt.setRangeText(value,before,end,'end');prompt.focus();
        prompt.dispatchEvent(new Event('input',{bubbles:true}));
      }
    });
    const paint=()=>view.paint(new Set(refs.map(r=>r.tag)));
    prompt.addEventListener('input',e=>{paint();if(!e.isComposing)view.caretTip()});
    prompt.addEventListener('compositionend',view.caretTip);
    function update(files,saved=[]){
      const count={Image:0,Video:0,Audio:0};
      refs=files.length?files.map(file=>{
        const type=/\.wav$/i.test(file.name)?'Audio':/\.mp4$/i.test(file.name)?'Video':'Image';
        return {file,type,tag:'@'+type+'-'+(++count[type])};
      }):saved;
      paint();
      return refs;
    }
    function remove(files,i){
      const before=refs;
      files.splice(i,1);
      update(files);
      // Keep a mention bound to its file if a lower number goes away. A
      // deletion must never silently bind a reference to the next file.
      prompt.value=view.mapTags(prompt.value,(tag,raw)=>{
        const index=before.findIndex(item=>item.tag===tag);
        if(index<0)return raw;
        if(index===i)return refs.some(item=>item.tag===tag)?'[Missing '+tag.slice(1)+']':raw;
        const next=refs[index>i?index-1:index].tag;
        return next===tag?raw:next;
      });
      prompt.dispatchEvent(new Event('input',{bubbles:true}));
    }
    return {...view,update,remove,invalid:()=>prompt.getAttribute('aria-invalid')==='true'};
  }
  return {close,attach,sync,icon,symbol,mentions,referenceField,sendToChat,chatReference,mediaFilter,confirm:confirmAction};
}
