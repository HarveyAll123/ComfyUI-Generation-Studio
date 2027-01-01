import {activeHistory,turnRefs} from './chat-history.mjs?v=9fd537eb3fa5';
import {chatFiles,chatTypes,checkChatFiles} from './chat-media.mjs?v=663cef651afd';
import {mapMentions} from './graph.mjs?v=b70cf29b3396';
import {saveFiles,loadFiles,deleteFiles} from './chat-storage.mjs?v=4b700c981777';
import {btn,el} from './ui.mjs?v=f87a5839c03a';

const uuid=()=>crypto.randomUUID();
const metadata=({id,type,name,tag,description})=>({id,type,name,tag,description});
const records=t=>[...(t.savedFiles||[]),...(t.fileHistory||[])];
const byTag=(list,tag)=>list.find(item=>item.tag===tag);
const merge=(a,b)=>[...a,...b.filter(x=>!byTag(a,x.tag))];

// Attachment limits apply per message, not to the whole conversation.
// Tags stay stable. A replacement receives a new ID so old turns can still
// resolve the file they used, even if the new file has the same name.
export function chatMemory({current,save,paint,toast,busy}){
  const states=new WeakMap();
  function state(t=current()){
    if(!states.has(t)){
      const row={items:[],saved:[],all:new Map(),offset:0};
      states.set(t,row);
      if(records(t).length){
        row.loading=true;
        row.ready=reload(t,row).catch(()=>toast('Could not load saved files for this conversation.')).finally(()=>{
          row.loading=false;
          if(current()===t)paint();
        });
      }
    }
    return states.get(t);
  }
  async function reload(t,s){
    const list=records(t),files=await loadFiles(t.mediaId,list.map(r=>r.id));
    s.all=new Map(list.map(r=>[r.id,{...r,file:files.get(r.id),missing:!files.has(r.id)}]));
    s.saved=(t.savedFiles||[]).map(r=>s.all.get(r.id));
  }
  function refs(t=current()){
    const s=state(t);
    return merge(s.items,s.saved);
  }
  function forMessage(msg,t=current()){
    const s=state(t);
    const inputs=msg?.role&&t.messages.includes(msg)?turnRefs(t,msg):msg?.refs||[];
    return inputs.map(r=>r.deleted||r.missing?{...r,missing:true}:
      s.all.get(r.id)||s.items.find(x=>x.id===r.id)||{...r,missing:true});
  }
  function prepare(files,t=current()){
    const s=state(t);
    const taken=[...records(t),...s.items];
    const fresh=chatFiles(files.map(file=>({file})));
    for(const item of fresh){
      let n=1,tag;
      do{tag=item.tag.replace(/\d+$/,String(n++))}while(byTag(taken,tag));
      Object.assign(item,{id:uuid(),tag});taken.push(item);
    }
    return fresh;
  }
  function add(files,t=current()){
    const s=state(t),fresh=prepare(files,t);
    checkChatFiles([...s.items,...fresh]);
    s.items.push(...fresh);
  }
  function remove(index){
    const t=current(),s=state();
    const gone=index==null?s.items:s.items.slice(index,index+1);
    s.items=s.items.filter(x=>!gone.includes(x));
    if(!s.items.some(f=>f.type!=='image'))s.offset=0;
    t.input=mapMentions(t.input||'',(tag,i,raw)=>byTag(gone,tag)&&!byTag(s.saved,tag)?'[Missing '+tag.slice(1)+']':raw);
    s.target=s.items.length?target(s.items):null;
  }
  function target(items){
    return items.every(f=>f.type==='image')?'image':items.every(f=>f.type==='audio')?'audio':'video';
  }
  function select(question,prior,includePrior=false,s=state(),history=activeHistory(current().messages)){
    const selected=[...s.items],tags=new Set();
    mapMentions(question,tag=>{tags.add(tag);return tag});
    if(!tags.size&&s.all&&history.some(m=>m.revisionKind)){
      // A reference still exists in Saved files after a revision. Explicit
      // @tags may select it, but “the previous image” must follow this version.
      const visible=new Map();
      for(const m of history)for(const ref of m.refs||[]){
        if(!ref.deleted&&s.all.has(ref.id))visible.set(ref.tag,s.all.get(ref.id));
      }
      for(const ref of prior?.refs||[])if(!ref.deleted&&s.all.has(ref.id))visible.set(ref.tag,s.all.get(ref.id));
      s={...s,saved:[...visible.values()]};
    }
    if(!tags.size){
      // Select just the requested medium when a previous turn mixed media.
      const ordinal=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth'];
      for(const m of question.matchAll(/\b(?:(?:the|my) )?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|last|previous|earlier|same|saved|original|prior|that|those) (?:attached )?(image|picture|photo|video|audio|clip|recording)(s?)\b/gi)){
        const which=m[1].toLowerCase(),noun=m[2].toLowerCase();
        const kind=/video|clip/.test(noun)?'video':/audio|recording/.test(noun)?'audio':'image';
        const group=(prior?.refs||[]).filter(x=>x.type===kind&&!x.deleted);
        const index=ordinal.indexOf(which);
        if(index>=0){
          const file=group[index]||s.saved.find(x=>x.type===kind&&x.tag.endsWith('-'+(index+1)));
          if(file)tags.add(file.tag);
        }else if(which==='last'&&!m[3]){
          const file=group.at(-1)||s.saved.filter(x=>x.type===kind).at(-1);
          if(file)tags.add(file.tag);
        }else for(const item of (group.length?group:s.saved.filter(x=>x.type===kind)))tags.add(item.tag);
      }
    }
    if(includePrior&&!tags.size||/\b(?:previous|last|earlier|same|saved|original|prior|sebelumnya|tadi)\s+(?:attached\s+)?(?:files?|references?|attachments?|uploads?|foto|gambar)\b/i.test(question)){
      for(const ref of prior?.refs||[])if(!ref.deleted)tags.add(ref.tag);
    }
    for(const tag of tags){
      const item=byTag(s.saved,tag);
      if(item&&!byTag(selected,tag))selected.push(item);
    }
    checkChatFiles(selected);
    if(selected.some(x=>x.missing))throw Error('Replace the unavailable reference in Saved files first.');
    if(includePrior&&prior?.refs?.length){
      const order=new Map(prior.refs.map((ref,i)=>[ref.tag,i]));
      selected.sort((a,b)=>(order.get(a.tag)??Infinity)-(order.get(b.tag)??Infinity));
    }
    return selected.map(x=>({...x}));
  }
  async function remember(t,items){
    if(!items.length)return;
    const s=state(t),fresh=items.filter(x=>!s.all.has(x.id));
    t.mediaId??=uuid();
    if(fresh.length){
      await saveFiles(t.mediaId,fresh);
      const copies=await loadFiles(t.mediaId,fresh.map(x=>x.id));
      for(const item of fresh){
        const copy=copies.get(item.id);
        if(!copy)throw Error('Could not save '+item.tag+' locally.');
        item.file=copy;
        const attached=s.items.find(x=>x.id===item.id);
        if(attached)attached.file=copy;
      }
    }
    for(const item of items)s.all.set(item.id,item);
    s.saved=merge(s.saved.map(a=>items.find(x=>x.id===a.id)||a),items);
    t.savedFiles=s.saved.map(metadata);
  }
  async function forget(t){
    states.delete(t);
    if(t.mediaId)await deleteFiles(t.mediaId);
  }
  function manage(root){
    const t=current(),s=state(t);
    if(busy()||s.loading)return;
    const dialog=el('dialog','as-chat-dialog as-saved-dialog');
    dialog.setAttribute('aria-label','Saved files');
    dialog.onclose=()=>dialog.remove();
    root.append(dialog);
    let writing=false;
    const run=async operation=>{
      if(writing||busy()||current()!==t)return;
      writing=true;dialog.querySelectorAll('button').forEach(b=>b.disabled=true);
      try{
        await operation();
        if(current()===t){paint();dialog.close()}
      }catch(e){toast(e.message);list()}
      finally{writing=false}
    };
    dialog.oncancel=e=>{if(writing)e.preventDefault()};
    function list(){
      dialog.replaceChildren(el('h2','','Saved files'),el('p','as-note','Type a tag to use it again. Replace keeps the tag for future messages. Clear only removes files from the composer.'));
      for(const [items,old] of [[s.saved,false],[(t.fileHistory||[]).map(r=>s.all.get(r.id)),true]]){
        if(old&&items.length)dialog.append(el('h3','','Previous versions'));
        for(const item of items){
          const line=el('div','as-saved-file');
          const action=(label,aria,fn,style='')=>{
            const b=btn(label,fn,style);b.setAttribute('aria-label',aria);line.append(b);return b;
          };
          const tag=el('span',item.missing?'as-missing':'as-ok',item.tag);
          tag.dataset.savedId=item.id;
          line.append(tag,el('span','as-saved-name',item.name+(item.missing?' · unavailable':'')));
          if(!old){
            action('Use','Use '+item.tag,()=>run(async()=>{
              if(!byTag(s.items,item.tag)){
                checkChatFiles([...s.items,item]);
                s.items.push({...item});s.target=target(s.items);
              }
            })).disabled=!!item.missing;
            action('Replace','Replace '+item.tag,()=>{
              const picker=el('input');picker.type='file';picker.accept=chatTypes;
              picker.onchange=()=>run(async()=>{
                if(!picker.files.length)return;
                const [fresh]=chatFiles([{file:picker.files[0]}]);
                if(fresh.type!==item.type)throw Error('Choose another '+item.type+' for '+item.tag+'.');
                fresh.id=uuid();fresh.tag=item.tag;
                await saveFiles(t.mediaId,[fresh]);
                const prev=t.savedFiles,history=t.fileHistory;
                t.savedFiles=prev.map(x=>x.id===item.id?metadata(fresh):x);
                t.fileHistory=[metadata(item),...(history||[])];
                if(!save()){
                  t.savedFiles=prev;t.fileHistory=history;
                  await deleteFiles(t.mediaId,[fresh.id]);throw Error('Could not save this change.');
                }
                await reload(t,s);
                s.items=s.items.map(x=>x.id===item.id?{...s.all.get(fresh.id)}:x);
              });
              picker.click();
            });
          }
          action('Delete','Delete '+item.name,()=>{
            dialog.replaceChildren(el('h2','','Delete this saved file?'),
              el('p','as-note',item.tag+' · '+item.name+' will be removed from this conversation. The original on disk and generated results stay in place.'),
              btn('Cancel',list),btn('Delete file',()=>run(async()=>{
                await deleteFiles(t.mediaId,[item.id]);
                t.savedFiles=t.savedFiles.filter(x=>x.id!==item.id);
                t.fileHistory=(t.fileHistory||[]).filter(x=>x.id!==item.id);
                for(const m of t.messages){
                  for(const ref of m.refs||[])if(ref.id===item.id){ref.deleted=true;delete ref.name;delete ref.description}
                  if(m.files)m.files=m.refs?.map(r=>r.tag+' · '+(r.deleted?'Deleted file':r.name))||m.files;
                }
                s.items=s.items.filter(x=>x.id!==item.id);
                s.saved=s.saved.filter(x=>x.id!==item.id);s.all.delete(item.id);
                save();
              }),'as-danger'));
          },'as-danger');
          dialog.append(line);
        }
      }
      dialog.append(btn('Done',()=>dialog.close()));
    }
    list();dialog.showModal();
  }
  return {state,refs,forMessage,prepare,add,remove,select,remember,forget,manage,metadata};
}
