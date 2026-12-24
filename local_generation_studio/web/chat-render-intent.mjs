import {detectIntent,withoutSourcePrefix,hyperFlowName,isMingRequest} from './chat-intent.mjs?v=00a18da75246';

// Only a command in the current user's message can authorize an automatic job.
// Hold and review instructions take priority, even at the end of a longer brief.
const hold=/\b(?:hold|wait|pause|stop|cancel|later|before|until|unless|if|maybe|review|preview|approve|approval|confirm|confirmation|permission|ask (?:me|questions|first|for)|clarify|discuss first|show (?:it|me|them|the result) first|let me (?:see|check|read)|check with me|(?:check|see|read) (?:it )?first|on my (?:command|signal)|after i|only after|hold off|but first|not yet|show (?:me )?(?:a |the )?(?:draft|prompt|plan)|not|never|don'?t|can'?t|no (?:need|renders?|rendering|generation|generating|automation|auto)|without (?:render|generat|creat)\w*|jangan|belum|tidak|nggak|ngga|gak|ga usah|tunggu|tahan|batal|nanti|sebelum|sampai|kalau|jika|mungkin|dulu|persetujuan|konfirmasi|izin)\b/;
const guidance=/\b(?:help|assist(?:ance)?|guidance|plan(?:ning)?|outline|brainstorm(?:ing)?|explore|discuss|suggest(?:ions?)?|advi[cs]e|recommend|tips|guidelines?|proofread|rework|rethink|polish|improv(?:e|ing)|refin(?:e|ing|ements?)|rewrit(?:e|ing)|revis(?:e|ing|ions?)|feedback|advice|evaluate|critique|optimi[sz]e|draft(?:ing)?|bantu(?:an)?|rencana(?:kan)?|perbaiki|sempurnakan|revisi|bahas|sarankan)\b/;
const discuss=/\b(?:wording|phrase|sentence|translation|generation|workflows?|recommendations?|comparison|analysis|descriptions?|summar(?:y|ies)|answers?|penjelasan|ringkasan)\b/;
const writing=/\b(?:drafts?|prompts?|proposals?|ideas?|plans?|lists?|examples?|instructions?|tips?|advice|suggestions?|tutorials?|guide|explain|how to|concepts?|scripts?|stories|story|story\s?boards?|shot lists?|scenarios?|screenplay|lyrics|captions?|text only|draf|konsep|contoh|saran|ide|cara|panduan|cerita|naskah|skenario|lirik)\b/;
const command=/^(?:generate|render|create|make|edit|produce|draw|paint|illustrate|sketch|animate|turn|convert|buat(?:kan|in)?|bikin(?:kan|in)?|gambarkan|animasikan|ubah|jadikan)\b/;
const repeat=/^(?:generate|render|create|make|buat(?:kan|in)?|bikin(?:kan|in)?) (?:it|this|that|ini|itu|tadi|yang tadi|sekarang|now)(?: (?:now|please|sekarang|langsung))?$/;
const runDraft=/^(?:generate (?:this|that)|render (?:this|that|the|your)) (?:prompt|draft)(?: (?:now|please))?$/;
const polite=/^(?:please|kindly|tolong|silakan|langsung|now|sekarang)[ ,]+/;
const addressed=/^(?:(?:can|could|would|will) you|(?:bisa|boleh)(?:kah)?(?: kamu)?) /;
const questionDetail=/\b(?:please|kindly|tolong|me|now|sekarang|of|showing|featuring|about|using|pakai|tentang|dari|berupa|dengan|pika|qwen|mini ?max|stable audio|\d+[ -]?(?:s|secs?|seconds?|detik|mins?|minutes?|menit))\b|@(image|audio|video)[_-]?\d+\b/;

function requestBody(raw){
  const start=raw.replace(/^(?:hi+|hey+|hello+|hai|halo|ok(?:ay)?|yes|sure|ya|oke|baik)\b[!.,\s]*/,'').replace(polite,'');
  // "Can you generate a video?" asks about capability. A polite, specific
  // request such as "Could you make a video of a fox?" is actionable.
  if(/[?？]/.test(raw)&&(!addressed.test(start)||!(questionDetail.test(raw)||hyperFlowName.test(raw)||isMingRequest(raw))||
    !/^[^?？]+[?？]$/.test(raw)||/\b(?:possible|capable|able to|instead|or|what|when|how|why|whether|support|on (?:my|this) (?:pc|device|machine|computer|system)|(?:more|longer|less|shorter) than|any (?:length|duration|resolution|size)|maximum|limits?|bisa tidak|atau)\b/.test(raw)))return '';
  return withoutSourcePrefix(start.replace(addressed,'')
    .replace(/^(?:i (?:want|need) you to|i(?:'d| would) like you to|go ahead and) /,'')
    .replace(polite,'').replace(/[.!?,？ ]+$/,''));
}

export function renderIntent(question,{history=[]}={}){
  if(typeof question!=='string')return null;
  // Negated draft alternatives still request the actual asset.
  const raw=question.trim().toLowerCase().replace(/’/g,"'").replace(/\s+/g,' ')
    .replace(/\b(?:not an?|no) (?:prompts?|drafts?)\b(?=\s*(?:[,.!]|$))/g,'');
  if(hold.test(raw))return null;
  const text=requestBody(raw);
  if(!command.test(text))return null;
  // A comparative tweak to an existing draft is an editing conversation.
  const prior=history.at(-1);
  if(prior?.role==='assistant'&&prior.mode==='prompt'&&prior.kind===detectIntent(text).kind&&
     /^(?:make|buat|bikin) (?:this |that |the |my |our )?(?:video|image|picture|photo|audio|sound|clip|film|gambar|foto|suara)(?: ini| itu)? (?:feel |look |sound )?(?:more|less|a bit|slightly|brighter|darker|warmer|cooler|softer|shorter|longer|better|louder|quieter|faster|slower|lebih)\b/.test(text))return null;

  // A follow-up can reuse only the immediately preceding typed media prompt.
  // Never infer a job from a model suggestion, the open editor or an attachment.
  const release=text.match(/^(?:generate|render) (?:that|this|the) (video|image|audio)(?: now)?$/);
  if(repeat.test(text)||runDraft.test(text)||release){
    const last=history.at(-1);
    if(release&&last?.kind!==release[1])return null;
    if(last?.role!=='assistant'||last.mode!=='prompt'||!['image','video','audio'].includes(last.kind)||
       typeof last.content!=='string'||!last.content.trim())return null;
    return {kind:last.kind,reuse:true,prompt:last.content};
  }
  // "Generate a video from this prompt" targets the video itself.
  // "Generate a video prompt" asks for text and must stay in Chat.
  const brief=raw.replace(/\b(?:from|using|based on|with|use|dari|pakai|gunakan) (?:this |that |the |my |your |following )?(?:prompt|draft|story|script|cerita|naskah)\b/g,'')
    .replace(/\b(?:turn|convert|ubah) (?:this |that |the |my |your )?(?:draft|prompt|story|script|cerita) (?:into|to|menjadi|jadi)\b/g,'');
  if(writing.test(brief)||discuss.test(brief)||guidance.test(brief))return null;
  const body=text.replace(/@(image|audio|video)[_-]?\d+\b/g,'reference');
  if(/^(?:turn|convert|ubah|make (?:it|them|sure)|buat (?:ini|itu))\b/.test(body)&&
     !/\b(?:into|to an?|as an?|menjadi|jadi) /.test(body))return null;
  // Reuse the ordinary language router for media vocabulary and multi-scene
  // detection. No history, editor or files are passed for this decision.
  const intent=detectIntent(body);
  if(intent.mode==='chat'&&!intent.kind&&body!==raw){
    // A leading model name may be the only medium hint for a timed brief.
    const full=detectIntent(raw);
    if(full.mode==='prompt'&&full.kind)return {kind:full.kind,reuse:false};
  }
  if(intent.mode!=='prompt'||!intent.kind)return null;
  return {kind:intent.kind,reuse:false};
}
