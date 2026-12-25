import {detectIntent,withoutSourcePrefix,hyperFlowName,isMingRequest,modelAlternatives} from './chat-intent.mjs?v=5e5c964d6614';

// The same checks protect a new reply and a saved draft being released later.
export function unclearReply(content){
  const value=typeof content==='string'?content.trim().replace(/^[*_]+/,''):'';
  return !value||/^\[\[(?:title|studio)\s*:/i.test(value)||/[?？]\s*[*"’”]*$/u.test(value)||/^(?:\x60{3}|\[\{|[{\[]\s*"|i (?:can['’]?t|cannot|am unable|won['’]?t)|i['’]m (?:sorry|unable)|sorry\b|as an ai\b|could you\b|can you\b|please (?:provide|clarify|upload|attach|specify)|maaf\b|saya tidak bisa\b)/i.test(value);
}

// Only a command in the current user's message can authorize an automatic job.
// Hold and review instructions take priority, even at the end of a longer brief.
const hold=/\b(?:hold|wait|pause|stop|cancel|later|before|until|unless|if|maybe|review|preview|approve|approval|confirm|confirmation|permission|ask (?:me|questions|first|for)|clarify|discuss first|show (?:it|me|them|the result) first|let me (?:see|check|read)|check with me|(?:check|see|read) (?:it )?first|on my (?:command|signal)|after i|only after|hold off|but first|not yet|show (?:me )?(?:a |the )?(?:draft|prompt|plan)|not|never|don'?t|can'?t|no (?:need|renders?|rendering|generation|generating|automation|auto)|without (?:render|generat|creat)\w*|jangan|belum|tidak|nggak|ngga|gak|ga usah|tunggu|tahan|batal|nanti|sebelum|sampai|kalau|jika|mungkin|dulu|persetujuan|konfirmasi|izin)\b/;
const guidance=/\b(?:help|assist(?:ance)?|guidance|plan(?:ning)?|outline|brainstorm(?:ing)?|explore|discuss|suggest(?:ions?)?|advi[cs]e|recommend|tips|guidelines?|proofread|rework|rethink|polish|improv(?:e|ing)|refin(?:e|ing|ements?)|rewrit(?:e|ing)|revis(?:e|ing|ions?)|feedback|advice|evaluate|critique|optimi[sz]e|draft(?:ing)?|bantu(?:an)?|rencana(?:kan)?|perbaiki|sempurnakan|revisi|bahas|sarankan)\b/;
const discuss=/\b(?:wording|phrase|sentence|translation|generation(?! model\b)|workflows?|recommendations?|comparison|analysis|descriptions?|summar(?:y|ies)|answers?|penjelasan|ringkasan)\b/;
const writing=/\b(?:drafts?|prompts?|proposals?|ideas?|plans?|lists?|examples?|instructions?|tips?|advice|suggestions?|tutorials?|guide|explain|how to|concepts?|scripts?|stories|story|story\s?boards?|shot lists?|scenarios?|screenplay|lyrics|captions?|text only|draf|konsep|contoh|saran|ide|cara|panduan|cerita|naskah|skenario|lirik)\b/;
const command=/^(?:generate|render|create|make|edit|produce|draw|paint|illustrate|sketch|animate|turn|convert|buat(?:kan|in)?|bikin(?:kan|in)?|gambarkan|animasikan|ubah|jadikan)\b/;
const repeat=/^(?:generate|render|(?:generate|render|create|make|produce|buat(?:kan|in)?|bikin(?:kan|in)?) (?:it|this|that|ini|itu|tadi|yang tadi|sekarang|now))$/;
const runDraft=/^(?:generate (?:this|that)|render (?:this|that|the|your)) (?:prompt|draft)$/;
const polite=/^(?:please|kindly|tolong|silakan|langsung|now|sekarang)[ ,]+/;
const addressed=/^(?:(?:can|could|would|will) (?:you|u)|(?:bisa|boleh)(?:kah)?(?: kamu)?) /;
const questionDetail=/\b(?:please|kindly|tolong|me|now|sekarang|of|showing|featuring|about|from|with (?:this|these|my|the attached)|using|(?:max(?:imum)?|min(?:imum)?|highest|lowest) (?:resolution|duration)|pakai|tentang|dari|berupa|dengan|pika|qwen|mini ?max|stable audio|(?:first|last) frame|omni|(?:edit|animate) (?:this|these|my|the attached)|\d+[ -]?(?:s|secs?|seconds?|detik|mins?|minutes?|menit))\b|@(image|audio|video)[_-]?\d+\b|(?:generate|make|render|create) (?:it|this|that)\s*[?？]$/;
const setting=/\b(?:pika|mini ?max|qwen|stable audio|omni|(?:first|last) frame|reference|attached|\d+[ -]?(?:s|secs?|seconds?|detik|mins?|minutes?|menit))\b|@(image|audio|video)[_-]?\d+\b|\b\d{1,2}:\d{1,2}\b/;

const normalize=text=>text.trim().toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g,' ');

// Director has valid "review" and "preview" actions. Block those words
// only for media generation unless they explicitly ask to review first.
export function holdsAction(question){
  if(typeof question!=='string')return false;
  const raw=normalize(question);
  return hold.test(raw.replace(/\b(?:review|preview)\b/g,''))||
    /\b(?:(?:review|preview|draft) (?:it )?(?:only|first)|(?:only|just|first) (?:a )?(?:draft|preview|review)|no (?:auto[ -]?)?(?:action|submit|submission|queue|run|job|export|connection|pairing|creating|making)|without (?:running|sending|submitting|queuing|queueing|connecting|pairing)|don t|do nt|skip (?:the )?(?:render|generation|queue)|janganlah)\b/.test(raw);
}

// Leave anything describing a specific subject or action out of the
// open-ended retry path. A model, shape and size alone are not a subject.
export function isOpenRenderRequest(question){
  if(typeof question!=='string'||!question.trim()||holdsAction(question))return false;
  const brief=requestBody(normalize(question));
  if(!command.test(withoutSourcePrefix(brief))||writing.test(brief))return false;
  return !brief.replace(/@(?:image|video|audio)[_-]?\d+\b/g,' ')
    .replace(/\b(?:mini[ -]?max|pika|h[ -]?3|flex|hyper[ -]?flow|flash|qwen|turbo|ming|design|stable|medium|base|open)\b/g,' ')
    .replace(/\b(?:generate|render|create|make|edit|produce|animate|buat(?:kan|in)?|bikin(?:kan|in)?|animasikan|tolong|please|a|an|the|me|you|my|this|these|those|it|your|and|or|of|for|at|by|on|in|with|without|via|use|using|from|now|any|available|installed|supported|default|local|best|quality|fast|fastest|quickest|balanced|highest|max(?:imum)?|high|full|min(?:imum)?|lowest|smallest|to|as|duration|generation|length|longest|shortest|native|possible|resolution|size|aspect|ratio|res|model|steps?|px|pixels?|seconds?|secs?|minutes?|mins?|s|m|text|mode|omni|first|last|frames?|attached|attachments?|references?|vertical|horizontal|widescreen|square|images?|photos?|pictures?|videos?|clips?|films?|audio|sounds?|effects?|sfx|soundscape|gambar|foto|suara|dengan|dan|pakai|gunakan|dari|ini|terbaik|tercepat|resolusi|maksimal|detik)\b/g,' ')
    .replace(/\b\d+(?:\.\d+)?(?:px|k|s|secs?|seconds?|m|mins?|minutes?|detik)?\b/g,' ')
    .replace(/[\s.,:;=!?/()_-]/g,'');
}

function requestBody(raw){
  const start=raw.replace(/^(?:hi+|hey+|hello+|hai|halo|ok(?:ay)?|yes|sure|ya|oke|baik)\b[!.,\s]*/,'').replace(polite,'');
  // "Can you generate a video?" asks about capability. A polite, specific
  // request such as "Could you make a video of a fox?" is actionable.
  const options=/[?？]/.test(raw)?modelAlternatives(raw):[];
  const question=options.length?raw.slice(0,options[0].index)+raw.slice(options.at(-1).index):raw;
  if(/[?？]/.test(raw)&&(!addressed.test(start)||!(questionDetail.test(raw)||hyperFlowName.test(raw)||isMingRequest(raw))||
    !/^[^?？]+[?？]$/.test(raw)||/\b(?:possible|capable|able to|instead|or|what|when|how|why|whether|support|on (?:my|this) (?:pc|device|machine|computer|system)|(?:more|longer|less|shorter) than|any (?:length|duration|resolution|size)|maximum(?! (?:resolution|quality))|limits?|bisa tidak|atau)\b/.test(question)))return '';
  const body=start.replace(addressed,'')
    .replace(/^(?:i (?:want|need) you to|i(?:'d| would) like you to|go ahead(?: and)?)[ ,]+/,'')
    .replace(polite,'').replace(/[.!?,？ ]+$/,'');
  return repeat.test(body)?body:body.replace(/(?:,? (?:now|please|for me|sekarang|langsung|dong)){1,2}$/,'');
}

// Only the immediately preceding exchange may supply a missing target. If an
// older model answered in prose, use the user's media request to prepare a
// fresh prompt. Never submit assistant prose as though it were a finished draft.
function followup(history,kind,changed=false){
  const last=history.at(-1);
  if(last?.role!=='assistant'||last.incomplete||last.held||last.greeting||unclearReply(last.content))return null;
  if(last.mode==='prompt'){
    if(!['image','video','audio'].includes(last.kind)||kind&&kind!==last.kind)return null;
    return changed?{kind:last.kind,reuse:false,followup:true}:{kind:last.kind,reuse:true,prompt:last.content};
  }
  const user=history.at(-2);
  if((last.mode&&last.mode!=='chat')||last.job||last.target||last.scenes?.length||
     user?.role!=='user'||typeof user.content!=='string')return null;
  const original=user.content.trim().toLowerCase().replace(/’/g,"'").replace(/\s+/g,' ');
  if(hold.test(original)||discuss.test(original)||/\b(?:only|just|or|atau|hanya|saja)\b/.test(original))return null;
  const body=requestBody(original),request=withoutSourcePrefix(body);
  if(!command.test(request)&&!/^(?:draft\b|(?:write|give me|tuliskan) .*\b(?:prompt|draft)\b)/.test(request))return null;
  const detail=original.replace(/\b(?:prompt|draft)\b/g,'');
  if(guidance.test(detail)||writing.test(detail))return null;
  const intent=detectIntent(body);
  if(intent.mode!=='prompt'||!intent.kind||kind&&kind!==intent.kind)return null;
  return {kind:intent.kind,reuse:false,followup:true};
}

export function renderIntent(question,{history=[],items=[]}={}){
  if(typeof question!=='string')return null;
  // Negated draft alternatives still request the actual asset.
  const raw=normalize(question)
    .replace(/\b(?:not (?:just |only )?(?:an? |the )?|no )(?:prompts?|drafts?)\b(?=\s*(?:[,.!]|$))/g,'').trim();
  if(hold.test(raw)||holdsAction(raw))return null;
  const commandText=requestBody(raw),text=withoutSourcePrefix(commandText);
  // Some users give the brief first, then explicitly ask to run it. Require
  // a self-contained media brief here, never a quotation or a discussion.
  if(/\b(?:or|atau) (?:an? )?(?:video|image|picture|photo|audio|sound|film|gambar|foto|suara)\b/.test(raw))return null;
  if(!command.test(text)){
    const ending=text.match(/[,.!; –—](?:please |kindly )?(?:generate|make|render|create) (?:it|this|that)$/);
    if(!ending||writing.test(raw)||guidance.test(raw)||discuss.test(raw))return null;
    const detail=text.slice(0,ending.index).replace(/^i (?:want|need) /,'').replace(/[,.!; –—]+$/,'');
    if(!/^(?:an? |short |cinematic |realistic |vertical |\d|video\b|image\b|audio\b|portrait\b|photo\b|sound\b)/.test(detail))return null;
    const medium=detectIntent(detail);
    return medium.mode==='prompt'&&medium.kind?{kind:medium.kind,reuse:false}:null;
  }
  // A comparative tweak to an existing draft is an editing conversation.
  const prior=history.at(-1);
  if(prior?.role==='assistant'&&prior.mode==='prompt'&&
     /^(?:make|buat|bikin) (?:this |that |the |my |our )?(?:video|image|picture|photo|audio|sound|clip|film|gambar|foto|suara)(?: ini| itu)? (?:feel |look |sound )?(?:more|less|a bit|slightly|brighter|darker|warmer|cooler|softer|shorter|longer|better|louder|quieter|faster|slower|lebih)\b/.test(text)&&
     prior.kind===detectIntent(text).kind)return null;

  const release=text.match(/^(?:generate|render|make|create) (?:that|this|the) (?:actual )?(video|image|audio)(?: instead)?$/);
  if(repeat.test(text)||runDraft.test(text)||release){
    const prefix=commandText.slice(0,commandText.length-text.length);
    if(writing.test(prefix)||guidance.test(prefix)||discuss.test(prefix))return null;
    return followup(history,release?.[1],!!prefix);
  }
  // "Generate a video from this prompt" targets the video itself.
  // "Generate a video prompt" asks for text and must stay in Chat.
  const brief=raw.replace(/\b(?:from|using|based on|with|use|dari|pakai|gunakan) (?:this |that |the |my |your |following )?(?:prompt|draft|story|script|cerita|naskah)\b/g,'')
    .replace(/\b(?:turn|convert|ubah) (?:this |that |the |my |your )?(?:draft|prompt|story|script|cerita) (?:into|to|menjadi|jadi)\b/g,'');
  if(writing.test(brief)||discuss.test(brief)||guidance.test(brief))return null;
  // A changed model, duration or attachment needs a new planning pass. A
  // plain comparative such as “make it warmer” remains a draft revision.
  const changedSetting=/^(?:generate|render|make|create) it (?:(?:in|with|for) |\d)/.test(text)&&
    (setting.test(text)||hyperFlowName.test(text)||isMingRequest(text));
  if(changedSetting||
     /^(?:generate|render|create|make) (?:it|this|that)(?: now)? (?:using|from|via|pakai|dengan) /.test(text)||
     /^(?:generate|render) (?:it|this|that)(?: now)? (?:with|in|for) /.test(text)||
     /^(?:make|create) it .+ (?:and |then )(?:generate|render)(?: it)?$/.test(text))
    return followup(history,null,true);
  const body=text.replace(/@(image|audio|video)[_-]?\d+\b/g,'reference');
  if(/^edit (?:this|these|those|them|it|(?:my |the )?(?:attached )?(?:files?|references?))\b/.test(body)&&
     !/\b(?:video|audio|into|to an?)\b/.test(body)&&items.length&&items.every(f=>f.type==='image'))
    return {kind:'image',reuse:false};
  if(/^(?:turn|convert|ubah|make (?:it|them|sure)|buat (?:ini|itu))\b/.test(body)&&
     !/\b(?:into|to an?|as an?|menjadi|jadi) /.test(body)&&!/^make it an? (?!bit )/.test(body))return null;
  // Reuse the ordinary language router for media vocabulary and multi-scene
  // detection. No history, editor or files are passed for this decision.
  const intent=detectIntent(text);
  if(intent.mode==='chat'&&!intent.kind&&body!==raw){
    // A leading model name may be the only medium hint for a timed brief.
    const full=detectIntent(raw);
    if(full.mode==='prompt'&&full.kind)return {kind:full.kind,reuse:false};
  }
  if(intent.mode!=='prompt'||!intent.kind)return null;
  return {kind:intent.kind,reuse:false};
}
