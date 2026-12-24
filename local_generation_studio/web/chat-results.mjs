import {bindMedia} from './media-clipboard.mjs?v=1819adbc0954';
import {el,btn} from './ui.mjs?v=dbe7632316be';

// Keep only the output descriptor, never media bytes or a saved reveal flag.
// A hidden visual must have no media element, source URL, or poster.
function removePlayer(card){
  for(const node of card.querySelectorAll('.as-output')){
    node.pause?.();
    node.removeAttribute('src');
    node.load?.();
    node.remove();
  }
  card.querySelector('.as-output-error')?.remove();
}

export function clearPlayers(root){
  for(const card of root.querySelectorAll('.as-render')){
    if(card.querySelector('.as-output'))removePlayer(card);
    delete card.dataset.label;
  }
}

export function resultControls(card,job,api){
  const {file,kind,id}=job;
  const controls=el('div','as-result-controls');
  const open=btn('Open result',()=>api.openResult(id));
  card.append(controls);
  if(!file?.filename||!['audio','image','video'].includes(kind)){
    controls.append(open);
    return;
  }
  const audio=kind==='audio',picture=kind==='image';
  const toggle=btn('Show',()=>display(!card.querySelector('.as-output')));
  const download=el('a','as-download','Download');
  download.download=file.filename;
  function display(visible){
    const focus=toggle===document.activeElement;
    removePlayer(card);
    controls.replaceChildren();
    if(!audio){
      toggle.textContent=visible?'Hide':'Show';
      toggle.setAttribute('aria-expanded',String(visible));
      controls.append(toggle);
    }
    controls.append(open);
    if(focus)toggle.focus({preventScroll:true});
    if(!visible)return;
    const url=api.view(file);
    download.href=url;controls.append(download);
    const media=el(picture?'img':kind,'as-output');
    media.setAttribute('aria-label','Generated '+kind);
    if(picture){
      media.alt='Generated image';
      media.loading='lazy';media.decoding='async';
    }else{
      media.controls=true;media.playsInline=true;media.preload='metadata';
      media.disablePictureInPicture=true;
      media.onplay=()=>{
        for(const other of card.closest('.as-feed')?.querySelectorAll('video,audio')||[]){
          if(other!==media)other.pause();
        }
      };
    }
    media.onerror=()=>{
      if(media.isConnected&&media.hasAttribute('src')&&!card.querySelector('.as-output-error'))
        card.append(el('span','as-output-error as-note','Can’t preview this file here. Try Download or check the Library.'));
    };
    bindMedia(media,{url,name:file.filename});
    card.append(media);
    media.src=url;
    if(visible&&document.activeElement===toggle)card.scrollIntoView({block:'nearest'});
  }
  display(audio||!api.privacy?.());
}
