import {hyperFlowName,mingImageName,creativeModelLabel} from './chat-intent.mjs?v=22b1f71a996e';

// The fallback uses only user turns. Assistant replies, attachment names and
// editor state can belong to an unrelated project.
const greeting=/^(?:hi+|hey+|hello+|howdy|hai+|halo+|hallo+|good (?:morning|afternoon|evening)|selamat (?:pagi|siang|sore|malam))\b(?: there| studio| assistant| bot)?[\s!?.,:👋️]*/iu;
const acknowledgment=/^(?:ok(?:ay|e)?|yes|no|thanks|thank you|great|sure|sounds good|continue|go on|again|how are you|apa kabar|iya|ya|tidak|makasih|terima kasih|lanjut(?:kan)?|lagi|sip)$/i;
const lead=/^(?:please|pls|can you|could you|would you|help me(?: with)?|i (?:want|need|would like)|i'd like|do you have|can i have|have any|minta|tolong|bisa(?:kah)?(?: kamu)?|(?:saya|aku) (?:mau|ingin)|bantu(?: saya| aku)?|(?:apakah )?(?:kamu )?(?:punya|ada))\b[\s,:]*/i;
const request=/^(?:make|create|write|generate|draft|draw|design|plan|give|buat(?:kan|in)?|bikin(?:kan|in)?|tulis(?:kan)?|rancang(?:kan)?|gambarkan)\b(?: (?:me|saya|aku))?\s*/i;
const article=/^(?:a|an|the|this|that|sebuah|satu|seorang)\s+/i;
const medium=/^(image|picture|photo|video|audio|storyboard|story|soundscape|prompt|scene|clip|gambar|foto|cerita|suara|adegan|klip)\b(?: prompt\b)?(?: (?:about|of|for|with|featuring|tentang|mengenai|untuk|dengan|berisi)\b)?[\s,:-]*/i;
const reference=/(^|[\s(,])(?:(?:using|with|from|use|dari|pakai|gunakan|dengan|and|or|dan|atau|&|plus)\s+)?@(image|audio|video)[_-]?\d+\b/gi;
const duration=/\b(?:for |selama |berdurasi |durasi )?\d+(?:[.,]\d+)?[ -]?(?:seconds?|secs?|s|detik|minutes?|mins?|menit)\b/gi;
const model=new RegExp(String.raw`\b(?:using|with|via|on|pakai|gunakan|menggunakan|dengan)\s+(?:the |model )?(?:pika(?: h3)?(?: flex)?|mini ?max(?: h3)?|qwen(?: image)?(?: 2\.1)?|stable audio(?: 3)?|`+
  hyperFlowName.source+'|'+mingImageName.source+')\\b','gi');
const generic=/^(?:this|it|something|anything|that|now|ini|itu|dong|please|sekarang|yang tadi|ideas?|ide|any ideas|help)$/i;

function compact(value){
  const chars=Array.from(value);
  if(chars.length>48){
    let short=chars.slice(0,47).join('');
    if(short.lastIndexOf(' ')>=24)short=short.slice(0,short.lastIndexOf(' '));
    value=short.replace(/[\s,.:;-]+$/,'')+'…';
  }
  return value.replace(/^\p{Ll}/u,c=>c.toUpperCase());
}

function clean(value){
  return value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')
    .replace(/<\/?u>/gi,'').replace(/^\s*(?:#{1,6}|>|[-+•] |\d+[.)] )\s*/,'')
    .replace(/[*\x60~]|__|==/g,'').replace(/(?:^|\s)_([^_]+)_(?=\s|$)/g,' $1')
    .replace(/\s+--+\s+/g,' ').replace(/\s+/g,' ')
    .replace(/^[\s“”"‘’',.:;–—-]+|[\s“”"‘’',.:;!?…–—-]+$/gu,'');
}

function turn(content){
  if(typeof content!=='string')return {};
  let tag='';
  const untagged=clean(content.slice(0,1000)).replace(reference,(_,space,type)=>{
    tag ||= type.toLowerCase();
    return space;
  });
  let body=clean(untagged);
  const greeted=greeting.test(body);
  if(greeted)body=body.replace(greeting,'').trim();
  if(acknowledgment.test(body)||!/[\p{L}\p{N}]/u.test(body))body='';
  return {body,tag,greeted};
}

export function wantsTitle(thread,question){
  if(thread?.title||thread?.autoTitle||!turn(question).body)return false;
  return !!thread?.messages?.some(msg=>msg?.role==='user'&&turn(msg.content).body);
}

// Some models omit the "title:" field. Accept that form only as a short,
// standalone heading. Preserve inline links, code, nested arrays and other
// control fields (especially [[studio:video]]) for their own parsers.
const titleLine=/^\s*(?:#{1,6}[ \t]+)?(\*\*|__)?\[\[[ \t]*(title[ \t]*:)?([^\r\n\[\]]*)\]\]\1[ \t]*(?:\r?\n|$)/i;
const bareHeading=/^\p{L}[\p{L}\p{M}\p{N}'’–-]*(?:[ \t]+[\p{L}\p{M}\p{N}'’&–-]+){1,9}$/u;

export function extractTitle(reply){
  const header=reply.match(titleLine);
  if(!header)return {title:'',reply};
  const raw=header[3].trim();
  if(!header[2]&&(raw.length>96||!bareHeading.test(raw)))return {title:'',reply};
  const rest=reply.slice(header[0].length);
  const name=clean(clean(raw).replace(reference,'$1').replace(model,''));
  const invalid=!/[\p{L}\p{N}]/u.test(name)||
    /^(?:short topic|new chat|untitled|none|null|n\/a)$/i.test(name)||
    /[<>@]|https?:\/\/|\.(?:jpe?g|png|webp|mp4|mov|webm|m4v|wav|mp3|flac|aac|ogg|m4a)\b/i.test(name);
  // A title can be the entire answer. Keep it readable instead of returning
  // an empty message or truncating the body to the sidebar character limit.
  return {title:invalid?'':compact(name),reply:rest.trim()?rest:name};
}

export function autoTitle(thread){
  let fallback='',topic='';
  for(const msg of thread?.messages||[]){
    if(msg?.role!=='user')continue;
    const {body,tag,greeted}=turn(msg.content);
    if(tag||msg.files?.length)fallback=tag?compact(tag)+' reference':'Media references';
    if(greeted)fallback ||= 'Greeting';
    if(!body)continue;
    let value=body.replace(creativeModelLabel,'');
    while(lead.test(value))value=value.replace(lead,'');
    value=value.replace(request,'').replace(article,'')
      .replace(/^(?:any |some )?(?:ideas?|ide|suggestions?|saran) (?:for|about|untuk|tentang|buat) /i,'')
      .replace(/^(?:ide|saran) (?=(?:gambar|foto|video|adegan|cerita)\b)/i,'')
      .replace(article,'');
    const brief=clean(value.replace(model,'').replace(duration,''))
      .replace(/^prompt (?:for|untuk) (?:a |an )?(?=(?:video|image|audio|gambar|foto)\b)/i,'');
    const match=brief.match(medium);
    if(match){
      // An open-ended first question may name only a format. Prefer a more
      // specific format once a later user turn supplies the actual subject.
      const type=compact(match[1]);
      if(!topic||/^(?:Scene|Clip|Prompt|Adegan|Klip)$/.test(topic))topic=type;
      value=brief.slice(match[0].length).replace(article,'').trim();
    }else value=brief;
    if(!value||generic.test(value))continue;
    const subject=compact(clean(value.split(/[.!?](?:\s|$)/,1)[0]));
    if(subject)return topic&&Array.from(subject+topic).length<=45?subject+' · '+topic:subject;
  }
  return topic||fallback||'New chat';
}
