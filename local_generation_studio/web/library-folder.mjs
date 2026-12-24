import {$,toast} from './ui.mjs?v=dbe7632316be';
import {bridge} from './library.mjs?v=00b7712f7c17';

// Only the host resolves and opens the directory. Paths returned here are for
// the Copy action and for users of the embedded ComfyUI interface.
export function previousFolder(args){
  if(!Array.isArray(args))return '';
  function option(name){
    for(let i=args.length-1;i>=0;i--){
      const a=args[i];
      if(a===name)return args[i+1];
      if(typeof a==='string'&&a.startsWith(name+'='))return a.slice(name.length+1);
    }
  }
  const output=option('--output-directory'),root=output||option('--base-directory');
  if(typeof root!=='string'||!(/^(?:[a-z]:[\\/]|\/)/i.test(root)))return '';
  const sep=root.startsWith('/')?'/':'\\';
  return root.replace(/[\\/]+$/,'')+sep+(output?'':'output'+sep)+'H3_Studio';
}
async function pathForCopy(){
  const get=async name=>{
    const r=await fetch('/api/'+name,{cache:'no-store',signal:AbortSignal.timeout(3500)});
    if(!r.ok)throw Error();
    return r.json();
  };
  try{
    const {directory}=await get('generation-studio/library-folder');
    if(typeof directory==='string'&&/[\\/]H3_Studio$/.test(directory))return directory;
  }catch{}
  // A ComfyUI process still running from before the desktop app update.
  if(['localhost','127.0.0.1','[::1]'].includes(location.hostname)){
    try{return previousFolder((await get('system_stats')).system?.argv)}catch{}
  }
  return '';
}

export function libraryFolder(protectedView){
  const tab=$('recent'),menu=$('libraryMenu'),gallery=$('galleryView');
  const open=$('menuOpenLibrary'),copy=$('menuCopyLibrary'),dialog=$('folderConfirm');
  const proceed=$('folderContinue'),cancel=$('folderCancel'),path=$('libraryPath');
  const desktop=new URLSearchParams(location.search);
  const manager=desktop.has('linux')?'file manager':window.webkit?.messageHandlers?.studio?'Finder':
    window.chrome?.webview?'File Explorer':'file manager';
  let native=false,invoker=null,revision=0;
  function labels(){
    const title=native?'Open in '+manager:'Show library folder path';
    for(const b of [$('openLibraryFolder'),$('galleryFolder')]){
      b.title=title;
      b.setAttribute('aria-label',native?'Open library folder in '+manager:title);
      b.querySelector('span').textContent=native?'Open folder':'Folder path';
    }
    open.querySelector('span').textContent=title;
  }
  window.addEventListener('studio-library-supported',()=>{native=true;labels()});
  labels();
  try{bridge('library-support')}catch{}
  function close(restore=false){
    if(menu.hidden)return;
    menu.hidden=true;
    if(restore)invoker?.focus({preventScroll:true});
    invoker=null;
  }
  function popup(e,target){
    e.preventDefault();
    if(dialog.open)return;
    invoker=target;
    (gallery.open?gallery:document.body).append(menu);
    menu.hidden=false;
    const bounds=target.getBoundingClientRect();
    const pointer=e.type==='contextmenu'&&(e.clientX||e.clientY);
    const x=pointer?e.clientX:bounds.left,y=pointer?e.clientY:bounds.bottom;
    const left=Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8));
    const top=y+menu.offsetHeight+8>innerHeight?y-menu.offsetHeight-5:y+4;
    menu.style.left=left+'px';
    menu.style.top=Math.max(8,top)+'px';
    open.focus({preventScroll:true});
  }
  function prompt(title,note,action,fn,value=''){
    $('folderTitle').textContent=title;
    $('folderNote').textContent=note;
    cancel.textContent=action?'Cancel':'Close';
    path.hidden=!value;path.value=value;
    proceed.hidden=!action;proceed.textContent=action;
    proceed.onclick=fn;
    if(!dialog.open)dialog.showModal();
    if(value){path.focus();path.select()}
  }
  async function showPath(copyNow=false){
    const id=++revision;
    const value=await pathForCopy();
    if(id!==revision)return;
    if(!value){
      prompt('Library folder','Look for H3_Studio inside your ComfyUI output folder. Restart ComfyUI after your jobs finish to enable the exact folder path.','');
      return;
    }
    async function copyValue(){
      try{
        await navigator.clipboard.writeText(value);
        if(id!==revision)return;
        if(dialog.open)dialog.close();
        if(gallery.open)$('galleryFolder').title='Folder path copied';
        else toast('Library folder path copied');
      }catch{
        if(id!==revision)return;
        prompt('Library folder','Select the path and press '+(/Mac/.test(navigator.platform)?'⌘C':'Ctrl+C')+' to copy it.','',null,value);
      }
    }
    if(copyNow)await copyValue();
    else prompt('Library folder','Paste this path into your file manager on the computer running ComfyUI.','Copy path',copyValue,value);
  }
  function requestOpen(){
    close(true);
    if(!native){showPath();return}
    const launch=()=>{
      if(dialog.open)dialog.close();
      try{if(bridge('open-library'))return}catch{}
      showPath();
    };
    if(protectedView()){
      prompt('Open library folder?',manager[0].toUpperCase()+manager.slice(1)+' may show thumbnails and filenames outside Studio. This won’t change your privacy settings.','Open folder',launch);
    }else launch();
  }
  for(const button of [tab,$('openLibraryFolder'),$('galleryFolder'),$('historyTitle')]){
    button.oncontextmenu=e=>popup(e,button);
    button.addEventListener('keydown',e=>{
      if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')popup(e,button);
    });
  }
  tab.setAttribute('aria-keyshortcuts','Shift+F10');
  for(const b of [open,$('openLibraryFolder'),$('galleryFolder')])b.onclick=requestOpen;
  copy.onclick=()=>{close(true);showPath(true)};
  cancel.onclick=()=>dialog.close();
  dialog.onclose=()=>{path.value='';proceed.onclick=null};
  menu.oncontextmenu=e=>e.preventDefault();
  menu.onkeydown=e=>{
    if(['Home','End','ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();
      (e.key==='Home'?open:e.key==='End'?copy:document.activeElement===open?copy:open).focus();
    }
  };
  document.addEventListener('keydown',e=>{
    if(menu.hidden)return;
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(true)}
    else if(e.key==='Tab')close(true);
  },true);
  document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))close()},true);
  document.addEventListener('focusin',e=>{if(!menu.contains(e.target))close()});
  document.addEventListener('scroll',()=>close(),true);
  window.addEventListener('resize',()=>close());
  window.addEventListener('blur',()=>close());
  gallery.addEventListener('close',()=>close());
  return ()=>{
    revision++;
    close();
    if(dialog.open)dialog.close();
  };
}
