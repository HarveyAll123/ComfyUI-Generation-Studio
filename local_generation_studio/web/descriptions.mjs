// Make a description more precise only when the attachment set supports it.
// Descriptions are draft-local. Never copy filenames or labels into model text.
const numbers='one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen'.split(' ');
const media=/\b(images?|photos?|pictures?|videos?|audio(?: clips?)?)\b/gi;
const words=text=>text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
const stop=new Set(('a an the of this these those my your our its his her their attached uploaded provided reference references '+
  'please use follow match take keep from with to as in on by for at and or then but i we you have that it is are all both '+
  'first second third last each same original another other only new image images photo photos picture pictures video videos audio clip clips').split(' '));
const scene=new Set(['scenery','landscape','background','scenic']);
function keywords(text){
  return words(text).filter(w=>!stop.has(w)&&!numbers.includes(w)&&!(/^\d+$/.test(w)));
}
function matchingFiles(files,description){
  // Prefer exact phrases. Treat common landscape terms as a fallback only.
  const names=files.map(f=>keywords(f.name.replace(/(\p{L})\d+\b/gu,'$1')));
  const find=terms=>files.filter((f,i)=>terms.every(term=>names[i].includes(term)));
  const exact=find(description);
  if(exact.length||description.length!==1||!scene.has(description[0]))return exact;
  return files.filter((f,i)=>names[i].some(term=>scene.has(term)));
}
function countOf(word){
  if(word==='both')return 2;
  if(/^\d+$/.test(word))return Number(word);
  const n=numbers.indexOf(word);
  return n<0?null:n+1;
}
const attachment=/^\s+(?:(?:that\s+)?(?:i|we|you)(?:(?:'ve|’ve)|\s+have)?\s+)?(?:attached|uploaded|provided)\b/i;
const boundary=/\s+(?:and|then|or|but|as|with|in|to|for|from|by|on|at|is|are|that|who|wearing|standing|walking|running|sitting|looking|i|we|you)\b/i;
function describe(before,after,plural){
  // Keep context local so a count in an earlier instruction cannot leak in.
  const clause=before.split(/\b(?:and|then|or|but|with)\b|[,;.!?\n]/i).at(-1);
  if(/@(?:image|video|audio)[-_]?\d+|<(?:Picture|Video|Audio|image)\s*\d+>|\bimage\d+\b/i.test(clause))return;
  const left=before.split(/\b(?:and|then|or|but|use|follow|match|from|with|for|as|in|to|on|by)\b|[,;.!?\n]/i).at(-1);
  if(/@|<|>|\b(?:first|second|third|last|\d+(?:st|nd|rd|th))\b/i.test(left))return;
  const intro=after.match(attachment)?.[0]||'';
  const tail=after.slice(intro.length);
  const of=tail.match(/^\s+of(?:\s+[\p{L}\p{N}-]+){1,6}/iu)?.[0]||'';
  const subject=of.split(boundary)[0];
  const suffix=intro?'':tail.slice(subject.length).match(attachment)?.[0]||'';
  const right=intro+subject+suffix;
  const tokens=words(left);
  const count=tokens.map(countOf).find(n=>n!==null);
  const anchored=/\b(?:attached|uploaded|provided|reference|these|those|both)\b/i.test(left+' '+right);
  const terms=subject?keywords(subject):keywords(left).slice(-3);
  const size=count??(plural?null:1);
  if(!anchored&&!(terms.length&&(count!==undefined||/\b(?:the|my|our|this|that)\b/i.test(left))))return;
  return {terms,size,right};
}
export function describeReferences(text,labels){
  const pool={image:[],video:[],audio:[]};
  for(const [file,tags] of labels){
    if(!tags.length)continue;
    // An embedded soundtrack has its own tag. It is not a separate upload.
    const name=file.nickname?.trim()||file.file?.name?.replace(/\.[^.]*$/,'')||'';
    pool[file.type].push({tag:tags[0],name});
  }
  const groups=[];
  for(const match of text.matchAll(media)){
    const noun=match[0].toLowerCase(),end=match.index+noun.length;
    const type=noun.startsWith('video')?'video':noun.startsWith('audio')?'audio':'image';
    const files=pool[type];
    if(!files.length)continue;
    const before=text.slice(Math.max(0,match.index-120),match.index);
    const after=text.slice(end,end+120);
    // Do not infer new bindings alongside a direct tag, native token or numbered reference.
    if(/(?:@|<|[\w.\\/-])$/.test(before)||/^\s*(?:[-_#]?\d|[\\/.]\w)/.test(after))continue;
    const cue=describe(before,after,noun.endsWith('s'));
    if(!cue)continue;
    const {terms,size,right}=cue;
    const tail=after.slice(right.length);
    if(/^\s*[:(,\[]?\s*(?:@|<(?:Picture|Video|Audio|image)|image\d+\b)/i.test(tail))continue;
    const matches=terms.length?matchingFiles(files,terms):[];
    let chosen=matches;
    // The requested group can be unambiguous even with generic camera filenames.
    if(size===files.length||!terms.length&&size===null)chosen=files;
    if(!chosen.length||(size!==null?chosen.length!==size:chosen.length<2))continue;
    const named=matches.length===chosen.length;
    groups.push({end:end+right.length,labels:chosen.map(f=>f.tag),
      reason:named?'name':'count',subject:named?terms.join(' '):''});
  }
  return groups;
}

