// Format trusted structure only. Everything from a conversation stays text,
// including HTML, file paths and URLs. No browser HTML parser or remote assets.
import {timingRequest} from './prompt-time.mjs?v=1cee71302fbf';
import {followupBrief} from './chat-render-settings.mjs?v=4fe9ffda6eb0';
import {detectIntent,outputRequest,continuesDraft} from './chat-intent.mjs?v=22b1f71a996e';
import {unclearReply} from './chat-render-intent.mjs?v=5d28ecda9bc2';
import {chatRanges} from './chat-highlight.mjs?v=096a3f3ec18e';
import {extractTitle} from './chat-titles.mjs?v=07c28b3fb222';

import {cleanText,inline,markdownBody,node,write} from './chat-markdown.mjs?v=875d5d299ab1';
export {cleanText,copyText} from './chat-markdown.mjs?v=875d5d299ab1';

// Older models sometimes insert the routing hint after an introduction.
// The hint is presentation metadata only. A user's command authorizes a job.
export function replyParts(raw){
  const source=extractTitle(String(raw||'')).reply;
  const marker=/(\*\*|__|\x60)?\[\[\s*studio\s*:\s*(image|audio|video)\s*\]\]\1[ \t]*/gi;
  const first=marker.exec(source);
  if(!first)return {content:source,prompt:source};
  const pos=first.index,rest=source.slice(pos+first[0].length);
  const controlLine=!source.slice(source.lastIndexOf('\n',pos)+1,pos).trim();
  // A routing marker can precede the title in older saved replies.
  const content=extractTitle(source.replace(marker,'').trim()).reply.trim();
  const prompt=controlLine&&rest.trim()?extractTitle(rest.replace(marker,'').trim()).reply.trim():content;
  return {content,prompt,kind:first[2].toLowerCase()};
}

// Recover a reviewable draft for an old reply without modifying the stored
// conversation, registering a generation or changing incomplete messages.
export function displayReply(msg,request){
  if(msg?.role!=='assistant'||!msg.content)return msg;
  const reply=replyParts(msg.content);
  const safe=!msg.incomplete&&!msg.greeting&&!msg.target&&!msg.scenes?.length;
  const review=safe&&!msg.held&&(!msg.mode||msg.mode==='chat')&&reply.kind&&
    !unclearReply(reply.content)&&!unclearReply(reply.prompt);
  const prompt=reply.kind?reply.prompt:msg.prompt&&replyParts(msg.prompt).prompt;
  const visible=reply.content!==msg.content||prompt!==msg.prompt?
    {...msg,content:reply.content,...(prompt!==undefined&&{prompt})}:msg;
  if(!safe||!review&&msg.mode!=='prompt')return visible;
  // Historic UI versions sometimes recorded the prior medium or editor brief
  // on a completely new request. Retain inherited settings for true follow-ups.
  const question=request?.role==='user'?request.content:'';
  const explicit=question&&detectIntent(question).kind;
  const kind=explicit||msg.kind||reply.kind;
  const stale=explicit&&msg.brief&&msg.brief!==question&&
    (msg.kind!==explicit||detectIntent(msg.brief).kind&&detectIntent(msg.brief).kind!==explicit);
  let brief=stale?question:msg.brief;
  if(brief&&question&&brief!==question&&(kind==='video'||kind==='audio')){
    // A legacy saved brief can be missing a duration or carry the editor's
    // old default. Only the paired user request can override it here.
    const requested=timingRequest(outputRequest(question),true).seconds;
    if(requested&&requested!==timingRequest(outputRequest(brief),true).seconds){
      try{brief=followupBrief(question,brief,kind)}
      catch{brief=question}
    }
  }
  if(!review&&brief===msg.brief&&kind===msg.kind)return visible;
  return {...visible,mode:'prompt',kind,...(brief?{brief}:{})};
}

// Resolve settings from the user turns on this branch, including older
// conversations whose saved briefs lost the duration on an intermediate edit.
// Never read timings from generated scene prose or a later turn.
export function resolvedBrief(history,reply,models=[]){
  let i=history.lastIndexOf(reply);
  let turn=displayReply(reply,history[i-1]);
  const kind=turn?.kind;
  const changes=[];
  while(i>=3&&!turn?.selectedVideo&&turn?.mode==='prompt'&&['audio','video'].includes(kind)){
    const request=history[i-1];
    if(request?.role!=='user'||!continuesDraft(request.content))break;
    const prev=displayReply(history[i-2],history[i-3]);
    if(prev?.role!=='assistant'||prev.incomplete||prev.mode!=='prompt'||prev.kind!==kind)break;
    changes.push(request.content);
    turn=prev;
    i-=2;
  }
  let brief=turn?.brief||history[i-1]?.content||'';
  for(const change of changes.reverse()){
    try{brief=followupBrief(change,brief,kind,models)}
    catch{return reply?.brief||change}
  }
  return brief;
}

function highlighter(refs){
  return (parent,part)=>{
    let i=0;
    for(const {start,end,matched} of chatRanges(part,refs)){
      const label=node('mark',matched?'matched-mention':'missing-mention');
      label.textContent=part.slice(start,end);
      parent.append(part.slice(i,start),label);
      i=end;
    }
    parent.append(part.slice(i));
  };
}

export function richText(value,refs=[]){
  return markdownBody(value,highlighter(refs));
}

export function sceneSummary(scenes){
  return scenes.map((s,i)=>(i+1)+'. '+cleanText(s.title)+' · '+s.seconds+'s\n'+cleanText(s.prompt)).join('\n\n');
}
export function sceneList(scenes,refs){
  const root=node('ol','as-content as-scenes');
  for(const scene of scenes){
    const card=node('li'),title=node('strong'),info=node('span','as-scene-info');
    write(title,inline(scene.title),highlighter(refs));
    info.textContent=scene.kind+' · '+scene.seconds+'s';
    card.append(title,info,richText(scene.prompt,refs));
    root.append(card);
  }
  return root;
}
