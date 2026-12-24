import {highlightChat} from './chat-highlight.mjs?v=d05161e1c0a6';

// The warning preference is local to this desktop. Never store the dialog's
// draft or change the active composer while editing an earlier message.
const warningKey='studio.assistant.v1.skipRevisionWarning';
function skipWarning(){
  try{return localStorage.getItem(warningKey)==='true'}catch{return false}
}
function element(tag,cls,text){
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text)node.textContent=text;
  return node;
}
function symbol(edit){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',edit?
    'M4 16 16.5 3.5a2.83 2.83 0 0 1 4 4L8 20l-5 1Z M14 6l4 4 M13 20h8':
    'M20 10a8 8 0 0 0-14-4L3.5 9 M3.5 4v5h5 M4 14a8 8 0 0 0 14 4l2.5-3 M20.5 20v-5h-5');
  svg.append(path);
  return svg;
}

export function revisionButton({root,btn,msg,request,disabled,apply,setupEdit}){
  const edit=msg.role==='user';
  const button=btn(edit?'Edit':'Regenerate',open,'as-revise-action');
  button.prepend(symbol(edit));
  button.disabled=!!disabled||!request?.content?.trim();
  button.title=edit?'Edit this message and get a new reply':'Retry the reply without generating media';
  return button;

  function open(){
    if(button.disabled||root.querySelector('dialog[open]'))return;
    const warn=!skipWarning();
    if(!edit&&!warn)return apply(request.content);
    const dialog=element('dialog','as-chat-dialog as-revise');
    const title=element('h2','',edit?'Edit message':'Regenerate reply?');
    title.id='as-revise-title';
    const marker=element('span','as-revise-symbol');
    marker.append(symbol(edit));
    title.prepend(marker);
    dialog.setAttribute('aria-labelledby',title.id);
    const note=element('p','as-note',request.files?.length?
      'Studio will use the original attachments to write a new reply. No media will be generated.':
      'Studio will write a new reply. No media will be generated.');
    note.id='as-revise-note';
    dialog.append(title,note);
    let input,skip;
    if(edit){
      input=element('textarea','as-revise-text');
      input.setAttribute('aria-label','Edit message');
      input.value=request.content;
      input.autofocus=true;
      dialog.append(input);
    }
    if(request.files?.length){
      const list=element('ul','as-revise-files');
      list.setAttribute('aria-label','Original attachments');
      for(const name of request.files)list.append(element('li','',name));
      dialog.append(list);
    }
    if(warn){
      const warning=element('div','as-revise-warning');
      warning.id='as-revise-warning';
      warning.append(element('strong','','This replaces the reply and removes all later messages from this chat and the AI’s memory.'),
        element('p','','Your files stay in the Library.'));
      dialog.append(warning);
    }
    dialog.setAttribute('aria-describedby',note.id+(warn?' as-revise-warning':''));
    const footer=element('div','as-revise-footer');
    if(warn){
      const label=element('label','check');
      skip=element('input');
      skip.type='checkbox';
      label.append(skip,'Don’t show again');
      footer.append(label);
    }
    const cancel=btn('Cancel',()=>dialog.close());
    cancel.autofocus=!edit;
    const confirm=btn(edit?'Send edit':'Regenerate',()=>{
      const value=edit?input.value.trim():request.content;
      if(!dialog.open||!value)return;
      if(skip?.checked){
        try{localStorage.setItem(warningKey,'true')}catch{/* Keep warning if storage is unavailable. */}
      }
      dialog.close();
      return apply(value);
    },'as-primary');
    if(edit){
      const refs=(request.refs||[]).filter(r=>!r.deleted);
      setupEdit(dialog);
      input.oninput=()=>{
        highlightChat(input,refs);
        confirm.disabled=!input.value.trim()||input.getAttribute('aria-invalid')==='true';
      };
      input.oninput();
    }
    const actions=element('div','as-row');
    actions.append(cancel,confirm);
    footer.append(actions);dialog.append(footer);
    dialog.onclose=()=>dialog.remove();
    root.append(dialog);dialog.showModal();
  }
}
