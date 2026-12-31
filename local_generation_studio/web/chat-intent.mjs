// Route a brief to a reply format only. The model never chooses or starts a job.
const greeting=/^(?:hi+|hey+|hello+|howdy|good (?:morning|afternoon|evening)|hai+|halo+|selamat (?:pagi|siang|sore|malam))(?: there| studio| assistant| bot)?\b[!?,.\s👋️]*/u;
const kinds={
  image:/\b(?:images?|photos?|pictures?|portraits?|illustrations?|posters?|wallpapers?|sketch|painting|still frame|gambar|foto|potret|ilustrasi|lukisan)\b/,
  video:/\b(?:videos?|clips?|film|movie|animation|footage|timelapse|cinematic shot|tracking shot|animasi|klip|cuplikan)\b/,
  audio:/\b(?:audio|voiceover|voice over|music|song|sound(?:s|scape|track)?|sound effects?|sfx|ambience|musik|lagu|suara|bunyi|efek suara)\b/
};
const plan=/\b(?:story\s?boards?|shot lists?|shot[- ]by[- ]shot|scene[- ]by[- ]scene|multi[- ](?:scene|shot)|papan cerita|daftar (?:adegan|shot)|urutan adegan|(?:[2-9]|\d{2,}|two|three|four|five|six|seven|eight|nine|ten|several|multiple|dua|tiga|empat|lima|beberapa)[ -](?:connected |linked )?(?:shots?|scenes?|adegan))\b/;
const storySource=/\b(?:from|using|based on|with|use|dari|pakai|gunakan) (?:this |that |the |my |your |following )?(?:story|script|cerita|naskah)\b/g;
const writing=/\b(?:story|stories|script|screenplay|dialogue|poem|plot|lyrics|cerita|naskah|dialog|puisi|lirik)\b/;
const question=/^(?:what|when|where|why|who|how|which|is|are|do|does|should|apa|apakah|kenapa|mengapa|bagaimana|gimana|mana|kapan|siapa)\b/;
const discuss=/^(?:explain|analy[sz]e|compare|summari[sz]e|transcribe|describe|review|critique|tell me|brainstorm|suggest|discuss|help me understand|jelaskan|analisis|bandingkan|ringkas|transkrip|deskripsikan|bahas)\b/;
const create=/\b(?:make|create|(?:re)?generate|produce|render|write|draw|paint|design|give me|build|plan|draft|want|need|turn|convert|buat(?:kan|in)?|bikin(?:kan|in)?|tulis(?:kan)?|rancang|jadikan|mau|ingin)\b/;
const timeEdit=/^(?:(?:(?:duration|length|durasi)\s*[:=]?\s*|(?:i want it to be|it should be|let it last|it should last|set (?:its |the )?(?:duration|length) to) ))?\d+\s*(?:s|secs?|seconds?|detik)(?: please| instead| long)?[.!]?$/;
const revise=/^(?:make (?:it|this|that|the|them)|do (?:it|the same)|add|remove|replace|keep|edit|rewrite|revise|change|improve|refine|shorten|extend|continue|try again|another|use|same|more|less|switch|turn|convert|ubah|perbaiki|revisi|lanjutkan|tambahkan|hapus|ganti|pertahankan|gunakan|pakai|lebih|bikin lebih)\b/;
const editor=/\b(?:editor|current (?:draft|prompt)|my (?:draft|prompt)|draft (?:ini|saya)|prompt (?:saya|di editor|saat ini))\b/;
const prompt=/\b(?:prompts?|draft)\b/;
const nounBrief=/^(?:(?:an?|sebuah|cinematic|realistic|vertical|short|\d+[- ]?(?:s|seconds?|detik)) )*(?:image|photo|portrait|poster|illustration|video|clip|animation|audio|soundscape|sound effect|gambar|foto|animasi|suara)(?:$|[:–-]| (?:of|for|with|showing|featuring|from|about|yang|dari|tentang)\b)/;
const ideas=/^(?:(?:any|some|give me|i need|i want|share|give me some) )?(?:ideas?|tips|advice|suggestions?|ide|saran)\b/;

// Recognize a timed shot without parsing the actual duration here. Settings
// handles supported lengths and splitting, independently of the reply format.
const timed=/\b(?:\d+(?:\.\d+)?[- ]?(?:s|secs?|seconds?|detik|m|mins?|minutes?|menit)|\d+m\d+s|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)[ -](?:seconds?|minutes?))\b/;
const pika=/\b(?:pika[ -]?(?:h3|flex)|h3 flex)\b/;
export const ltxName=/\bltx[ _-]?2[._]5(?:[ _-]distilled)?(?:[ _-]nvfp4)?\b/;
// Keep these aliases shared with model selection and title cleanup. “Flash”
// alone is a lighting cue and “Ming” can be a person or historical period.
export const hyperFlowName=/\b(?:hyper[ _-]?flow(?:[ _-]?h[ _-]?3)?(?:[ _-]?flash)?|h[ _-]?3[ _-]?flash)\b/;
export const mingImageName=/\bming(?:[ _-]?image(?:[ _-]?v?0[._ ]2)?(?:[ _-]?design)?|[ _-]?v?0[._ ]2(?:[ _-]?design)?|[ _-]?design)\b/;
export const isMingRequest=text=>mingImageName.test(text)||
  /(?:^|\b(?:use|using|with|via|on|in|for|model|pakai|gunakan|dengan)[:=]? *(?:the )?)ming\b(?! (?:dynasty|vase|porcelain|art|era|period|style)\b)/.test(text);
export const creativeModelLabel=new RegExp('^(?:model *[:=] *)?(?:'+hyperFlowName.source+'|'+mingImageName.source+'|ming(?=[,:;]))[,:; –—-]+','i');
// Only the user's requested output selects the model. Keep the original
// message and attachment tags for Chat, but ignore filenames and source
// credits when reading the output kind and settings.
const mediaSuffix='\\.(?:png|jpe?g|webp|avif|gif|bmp|tiff?|webm|mp4|m4v|mov|mkv|avi|flac|wav|mp3|aac|ogg|opus|m4a)\\b';
const mediaFile=new RegExp('(^|[\\s(\\[=:,·])(?:["“‘\\x60][^"“”‘’\\x60\\n]{1,260}'+mediaSuffix+'["”’\\x60]|'+
  "'[^'\\n]{1,260}"+mediaSuffix+"'|[^@\\s()\\[\\],;]{1,260}"+mediaSuffix+')','gi');
const sourceModel=new RegExp('\\b(?:'+[hyperFlowName.source,ltxName.source,mingImageName.source,'ming',
  'pika(?:[ _-]?h[ _-]?3)?(?:[ _-]?flex)?','(?:mini[ _-]?max[ _-]?)?h[ _-]?3(?:[ _-](?:flex|flash|image))?','mini[ _-]?max',
  'qwen(?:[ _-]?image)?(?:[ _-]?2[._]1)?(?:[ _-]turbo)?','stable[ _-]?audio(?:[ _-]open(?:[ _-]1\\.0)?|[ _-]?3(?:[ _-]medium)?(?:[ _-]base)?)?',
  'z ?image(?: turbo)?'].join('|')+')\\b','gi');
// Recognize “or” only between adjacent model names. An unrelated “or”
// in the scene description must never authorize an ambiguous render.
const optionLink=/^\s*,?\s*(?:\b(?:or|atau)\b|\/)\s*(?:the\s+)?$/i;
export function modelAlternatives(text){
  if(!/\b(?:or|atau)\b|\//i.test(text))return [];
  const matches=[...text.matchAll(sourceModel)];
  if(matches.length<2)return [];
  let linked=false;
  for(let i=1;i<matches.length;i++){
    const left=matches[i-1],right=matches[i];
    const join=text.slice(left.index+left[0].length,right.index);
    if(optionLink.test(join))linked=true;
    else if(!/^\s*,\s*$/.test(join))return [];
  }
  return linked?matches:[];
}
// Whether the user is revising an existing brief. This carries settings
// only. Authorization to submit media is always decided by renderIntent.
export function continuesDraft(text){
  const value=String(text).trim().toLowerCase().replace(/^(?:(?:ok(?:ay)?|please|now|then|just|pls|tolong|(?:can|could|would|will) you)[,!\s]+)+/,'');
  if(/\b(?:new|unrelated|different|fresh|start over|from scratch|separate|baru)\s+(?:(?:\d+[- ]?s|short|long) )?(?:video|clip|film|scene|audio|project|prompt|story|subject|topic)\b|\b(?:start over|from scratch|unrelated)\b/.test(value))return false;
  return revise.test(value)||timeEdit.test(value)||/^(?:adjust|update|brighter|darker|slower|faster|(?:generate|render|create|make) (?:it|this|that|the (?:video|audio|clip|image)))\b/.test(value);
}

export function outputRequest(text){
  return String(text).replace(mediaFile,'$1mediaRef').replace(sourceModel,(name,index,body)=>{
    const before=body.slice(Math.max(0,index-90),index).replace(/\s+/g,' ');
    const after=body.slice(index+name.length,index+name.length+70);
    const credit=/\b(?:generated|made|created|rendered|edited|taken|dibuat) (?:by|with|using|in|on|via|dengan|oleh) (?:the )?$/i.test(before);
    const media=/^\s+(?:images?|photos?|videos?|clips?|audio|frames?)\b/i.test(after)||/[ _-]image$/i.test(name);
    const source=/\b(?:from|based on|out of|dari) (?:the |my |an? |this |that |attached |original )*$/i.test(before)&&
      (media||/^\s+(?:to|using|with|via|pakai)\b/i.test(after)||/(?:@\w+[_-]?\d+|\b(?:image|photo|video|clip|audio|file|reference)) from $/i.test(before));
    const attached=media&&(/\b(?:this|that|attached|original|saved|uploaded|library) $/i.test(before)||
      /^\s*(?:(?:image|photo|clip|audio)\s+)?to (?:generate|make|create|render) (?:an? )?video\b/i.test(after)||
      /^qwen.*image/i.test(name)&&/^\s+image\b/i.test(after));
    const label=/^(?:[- ]generated\b|\s+(?:output|result|attachment|file)\b)/i.test(after)||
      /^\s*(?:(?:image|photo|video|clip|audio)\s+)?as (?:an? |the |my )?(?:input|reference|source|first frame|last frame)\b/i.test(after)||
      /@(?:image|video|audio)[_-]?\d+\s*[(\[]\s*$/i.test(before)&&/^\s*[\])]/.test(after);
    return credit||source||attached||label?'reference':name;
  });
}
// Only unambiguous model names in output positions can change a prior draft's
// medium. An input credited to another model or bare “MiniMax H3” cannot.
export function requestedModelKind(text){
  const target=outputRequest(text).toLowerCase();
  if(/\b(?:qwen|mini[ _-]?max[ _-]?h[ _-]?3[ _-]image|z[ -]image|image model)\b/.test(target)||isMingRequest(target))return 'image';
  if(/\b(?:stable[ _-]?audio|audio model)\b/.test(target))return 'audio';
  if(pika.test(target)||hyperFlowName.test(target)||ltxName.test(target)||/\b(?:video model|(?:using|with|via|pakai|dengan) (?:the )?pika)\b/.test(target))return 'video';
  return null;
}
const scene=/\b(?:shots?|scenes?|adegan)\b/;
const planning=/\b(?:plans?|outline|story\s?boards?|shot lists?|shot[- ]by[- ]shot|scene[- ]by[- ]scene|^split|breakdown|papan cerita|daftar adegan|urutan adegan)\b/;
const modelLabel=/^(?:model *[:=] *)?(?:pika[ -]?(?:h3(?: flex)?|flex)|(?:mini ?max )?h3(?: image| flex)?|qwen(?: image)?(?: 2\.1)?(?: turbo)?|z[ -]image(?: turbo)?|stable audio(?: (?:open(?: 1\.0)?|3(?: medium)?(?: base)?))?)[,:; –—-]+/;

// In “Using @Image-1 and @Image-2, make a video” the sources and model
// belong to settings. Only the command after them determines the output.
export function withoutSourcePrefix(text){
  return text.replace(creativeModelLabel,'').replace(modelLabel,'')
    .replace(/^(?:use|using|with|gunakan|pakai|dengan) (?:\d\.\d|[^!?."'“”\x60])+?[ ,:]+(?:(?:to|and|untuk|dan) )?(?=(?:(?:please|tolong) )?(?:(?:re)?generate|render|make|create|edit|produce|draw|animate|buat(?:kan|in)?|bikin(?:kan|in)?)\b)/,'')
    .replace(/^(?:please|tolong) /,'');
}

function medium(text){
  // Only a conversion command changes the target at “into”. “Make a video
  // of a train turning into a painting” still asks for a video.
  const normalized=withoutSourcePrefix(text).replace(mingImageName,'').replace(/\bmusic video\b/,'video')
    .replace(/\b(?:image|video|audio)[ -]to[ -](image|video|audio)\b/,'$1');
  const conversion=/^(?:turn|convert|edit|ubah|jadikan|make (?:it|this|that|the|my|our|these|those|them|reference))\b|^make an? (?:image|photo|video) into\b/.test(normalized);
  const to=conversion&&normalized.match(/\b(?:into|as an?|to an?|to make|menjadi|jadi)\b/);
  const output=to?normalized.slice(to.index+to[0].length):normalized;
  const target=Object.values(kinds).some(pattern=>pattern.test(output))?output:normalized;
  if(/^(?:animate|animasikan)\b/.test(target))return 'video';
  if(/^(?:draw|paint|sketch|illustrate|gambarkan)\b/.test(target))return 'image';
  // The medium can be implicit in an explicit workflow name. A first
  // frame or Omni image is a video input unless another output is stated.
  const videoMode=/\b(?:omni|(?:first|last|start|end|opening|closing)[ -]frames?|frames? mode|mode frames?|frame (?:awal|akhir|pertama|terakhir))\b/;
  const otherOutput=/\b(?:into|to|make|(?:re)?generate|create|render|produce|edit|draw|draft) (?:(?:it|me|as|again|another|new|an?|my|these|the|still) ){0,5}(?:images?|photos?|pictures?|audio|sound|still frame)\b/;
  if(videoMode.test(text)&&!otherOutput.test(normalized))return 'video';
  const matches=Object.keys(kinds).filter(k=>kinds[k].test(target));
  const first=matches.sort((a,b)=>target.search(kinds[a])-target.search(kinds[b]))[0];
  // In a model-specific brief, a source like “from the attached image”
  // describes an input. An explicit output (“make an image”) still wins.
  if(first&&/\b(?:with|from|using|based on|use|dari|pakai|gunakan|dengan) (?:[\w-]+ ){0,4}$/.test(target.slice(0,target.search(kinds[first])))){
    if(hyperFlowName.test(text)||pika.test(text)||ltxName.test(text))return 'video';
    if(isMingRequest(text))return 'image';
  }
  const timedScene=(timed.test(text)||pika.test(text)||hyperFlowName.test(text))&&scene.test(target);
  if(timedScene&&(!first||target.search(scene)<target.search(kinds[first])))return 'video';
  if(first)return first;
  // A model prefix can disambiguate a draft after removing the prefix
  // from the command. Only use these hints when there is no explicit target.
  if(hyperFlowName.test(text)||ltxName.test(text))return 'video';
  if(isMingRequest(text))return 'image';
  if(pika.test(text)&&(prompt.test(text)||timed.test(text)||/\b(?:with|using|via|pakai|gunakan|dengan) (?:the )?pika\b/.test(text)))return 'video';
  if(create.test(text)||prompt.test(text)||timed.test(text)){
    if(/\bstable audio\b/.test(text))return 'audio';
    if(/\b(?:qwen(?: image| 2\.1)|mini ?max h3 image|z[ -]image|(?:using|with|via|pakai|dengan) qwen)\b/.test(text))return 'image';
  }
  return null;
}

export function detectIntent(questionText,{history=[],draft={},items=[]}={}){
  const raw=questionText.trim().toLowerCase().replace(/’/g,"'").replace(/\s+/g,' ');
  const chat={mode:'chat',kind:null,useEditor:false,greeting:false};
  const brief=raw.replace(greeting,'').trim();
  if(!brief)return {...chat,greeting:!!raw};
  // Media tags identify sources, not the requested output format.
  const tags=[...brief.matchAll(/@(image|video|audio)[_-]?\d+\b/g)].map(m=>m[1]);
  const text=outputRequest(brief).replace(/@(image|video|audio)[_-]?\d+\b/g,'reference').replace(/\s+/g,' ').trim()
    .replace(/^(?:(?:can|could|would|will) you |(?:bisa|boleh)(?:kah)? (?:kamu )?)?(?:(?:please|tolong|coba|now|sekarang)[ ,]+)*/,'');
  const latest=history.slice().reverse().find(m=>m.role==='assistant');
  const prior=latest?.mode==='prompt'||latest?.mode==='plan'?latest:null;
  const explicit=editor.test(text);
  const tagged=!items.length&&tags.some(type=>draft.refs?.some(r=>r.type===type));
  // A negative instruction followed by a draft request still needs a
  // usable media prompt, without opening the editor or submitting a job.
  if(/^(?:don'?t|do not|jangan|no need)\b/.test(text)&&prompt.test(text)&&
     !/^(?:don'?t|do not|jangan|no need) (?:write |make |create |give me |generate )?(?:an? |the )?(?:draft|prompt)\b/.test(text)){
    if(plan.test(text))return {...chat,mode:'plan'};
    const kind=medium(text)||prior?.kind||tags[0]||items[0]?.type||null;
    return {mode:'prompt',kind,useEditor:explicit||tagged,greeting:false};
  }
  if(!text||/^(?:reference[ ,]*)+$/.test(text)||question.test(text)||discuss.test(text)||ideas.test(text)||
      /^(?:don'?t|do not|jangan|no need|can i|could i|would|isn't)\b/.test(text))return {...chat,useEditor:explicit||tagged};

  if(/^(?:help (?:me )?(?:to )?|assist (?:me )?|bantu (?:aku |saya )?)/.test(text)&&!prompt.test(text))
    return plan.test(text)?{...chat,mode:'plan',useEditor:explicit}:{...chat,useEditor:explicit};
  if(/^(?:plan|outline|explore|suggest|brainstorm|advise|rencanakan|bahas)\b/.test(text)&&!plan.test(text)&&!prompt.test(text))
    return {...chat,useEditor:explicit};
  const timedEdit=prior?.mode==='prompt'&&['video','audio'].includes(prior.kind)&&
    timeEdit.test(text);
  const change=revise.test(text)||timedEdit;
  const making=create.test(text.replace(mingImageName,''))||change;
  const reference=items.length>0||tags.length>0;
  const reviseEditor=change&&!reference&&!prior&&!!draft.prompt&&!text.includes(':')&&
    (prompt.test(text)||!latest&&/^(?:make|improve|edit|change|revise|rewrite|refine|ubah|perbaiki) (?:it|this|ini)\b/.test(text));
  const useEditor=explicit||tagged||reviseEditor;
  // An explicit timed deliverable can span scenes. Outlines, storyboards
  // and requests with a scene count alone still go to the planning flow.
  const kind=medium(text);
  const timedMedia=timed.test(text)&&(kind==='video'||kind==='audio')&&!planning.test(text);
  if(plan.test(text)&&!timedMedia)return {...chat,mode:'plan',useEditor};
  if(writing.test(text.replace(storySource,''))&&!prompt.test(text)&&!/(?:into|to make|menjadi|jadi) /.test(text))return chat;
  const direct=!text.includes('?')&&nounBrief.test(text);
  if(kind&&(making||direct||prompt.test(text)||/^(?:animate|illustrate|animasikan|gambarkan)\b/.test(text)))
    return {mode:'prompt',kind,useEditor,greeting:false};
  if(change&&prior?.mode==='plan'&&!explicit&&!prompt.test(text))return {...chat,mode:'plan'};
  const source=tags[0]||items[0]?.type;
  const requestPrompt=prompt.test(text)&&(making||/^prompt\b/.test(text));
  if(requestPrompt||change&&(source||useEditor||prior?.mode==='prompt')){
    const destination=(useEditor?draft.kind:prior?.kind)||source||null;
    return {mode:'prompt',kind:destination,useEditor,greeting:false};
  }
  return chat;
}
