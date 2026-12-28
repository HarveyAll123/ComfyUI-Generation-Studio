import {mapMentions,normalizeMentions} from './reference-tags.mjs?v=9840d662627f';

// Older builds appended revisions to the visible transcript. Walk back
// through each turn's predecessors to get the context that produced it.
// Relative distances survive the 80-message rolling window and JSON reloads.
export function activeHistory(messages,end=messages.length-1){
  const history=[];
  for(let i=end;i>=0;i--){
    const msg=messages[i];
    history.push(msg);
    if(msg.role==='user'&&Number.isSafeInteger(msg.contextSkip)&&msg.contextSkip>0)i-=msg.contextSkip;
  }
  return history.reverse();
}

// Resolve the original turn before making a cleaned copy for display.
export function turnRequest(thread,msg){
  if(msg?.role==='user')return msg;
  const index=thread.messages.indexOf(msg);
  const request=thread.messages[index-1];
  return request?.role==='user'?request:undefined;
}

// Older conversations may have only an attachment label, or tags associated
// with their last saved proposal. Never substitute a later replacement for an
// explicitly deleted file or guess between versions with the same name.
export function turnRefs(thread,msg){
  if(!msg)return [];
  const request=turnRequest(thread,msg);
  const index=thread.messages.indexOf(msg);
  const next=index>=0&&thread.messages[index+1];
  const reply=msg.role==='assistant'?msg:next?.role==='assistant'?next:null;
  const refs=[],known=new Set();
  let records;
  function add(ref){
    if(!ref)return;
    if(typeof ref==='string'){
      const parts=ref.match(/^(@(?:image|audio|video)[_-]?\d+)(?:\s*·\s*(.*))?$/i);
      ref=parts?{tag:parts[1],name:parts[2]}:{name:ref};
    }
    const tag=normalizeMentions(ref.tag||'');
    if(!tag&&!ref.name||tag&&known.has(tag))return;
    const type=ref.type||tag.slice(1).split('-')[0].toLowerCase();
    let item;
    if(ref.deleted||ref.missing)item={...ref,tag,type,missing:true};
    else if(ref.id)item={...ref,tag,type};
    else{
      records??=[...(thread.savedFiles||[]),...(thread.fileHistory||[])];
      const candidates=records.filter(r=>(!tag||r.tag===tag)&&(!ref.name||r.name===ref.name));
      if(candidates.length===1)item=candidates[0];
      else if(tag)item={...ref,tag,type,missing:true};
    }
    if(!item?.tag||known.has(item.tag))return;
    known.add(item.tag);
    refs.push(item);
  }
  // Real IDs take precedence over labels. A reply can omit some untagged
  // inputs, so include the original request even when the reply has refs.
  const metadata=[...(request?.refs||[]),...(reply?.refs||[])];
  const identified=new Map();
  for(const ref of metadata){
    if(!ref?.tag)continue;
    const tag=normalizeMentions(ref.tag);
    if(ref.deleted||ref.id&&!identified.has(tag))identified.set(tag,ref);
  }
  for(const ref of metadata)add(identified.get(normalizeMentions(ref?.tag||''))||ref);
  for(const label of request?.files||[])add(label);
  if(!refs.length&&!request?.refs&&!request?.files&&reply?.content&&thread.proposalSource===reply.content)
    for(const tag of thread.draftTags||[])add(tag);
  // Older replies could keep their @tags while saving empty refs arrays.
  // Only use a tag from this exchange or an earlier upload in this chat.
  // An explicit deletion blocks fallback to another version of that tag.
  const wanted=new Set();
  const collect=tag=>{if(!known.has(tag))wanted.add(tag);return tag};
  mapMentions(request?.content||'',collect);
  if(reply&&!reply.incomplete&&(reply.mode==='prompt'||/\[\[\s*studio\s*:/i.test(reply.content||'')))
    mapMentions(reply.prompt||reply.content||'',collect);
  if(wanted.size){
    const history=activeHistory(thread.messages,thread.messages.indexOf(request));
    for(let i=history.length-2;i>=0&&wanted.size;i--){
      const prior=history[i];
      if(prior.role!=='user')continue;
      for(const ref of prior.refs||[]){
        const tag=normalizeMentions(ref?.tag||'');
        if(wanted.delete(tag))add(ref);
      }
      for(const label of prior.files||[]){
        const tag=normalizeMentions(String(label).split(' · ')[0]);
        if(wanted.delete(tag))add(label);
      }
    }
    for(const tag of wanted)add({tag,missing:true});
  }
  return refs;
}
