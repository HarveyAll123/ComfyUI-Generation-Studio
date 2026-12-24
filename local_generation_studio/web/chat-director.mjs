// Route only a fresh user message. An ordinary storyboard stays in Chat until
// the user explicitly asks to add it to Director. No action approves a render.
const hold=/\b(?:don'?t|do not|never|not yet|only if|if i|wait|hold|later|unless|first show|show me first|review first|first review|before|after i|approval|draft only|chat only|jangan|belum|tunggu|nanti|dulu)\b/;
const send=/^(?:add|append|put|take|transfer|move|send|copy|import|save|use|apply|kirim(?:kan)?|masukkan|tambahkan|pindahkan|salin|pakai)\b/;
const make=/^(?:create|write|generate|make|build|design|turn|buat(?:kan|in)?|bikin(?:kan|in)?|rancang|tulis(?:kan)?|ubah|jadikan)\b/;
const scenes=/\b(?:story\s?board|shot list|shots?|scenes?|sequence|film|movie|video|papan cerita|daftar adegan|adegan)\b/;
const destination=/\b(?:in|into|to|for|using|with|via|di|ke|untuk|pakai|gunakan)\s+(?:(?:the|my|our|current|studio|active)\s+)*director\b(?!'s)/;
const existing=/^(?:(?:the|this|that|these|those|my|our|your|current|previous|last|edited|reviewed|proposed|above|chat|studio|story|scene|shot|director)\s+)*(?:it|them|this|that|these|those|idea|story\s?board|shot list|shots?|scenes?|plan|draft|story|ini|itu|adegan|rencana|papan cerita)(?: (?:ini|itu|tadi))?$/;

export function directorAction(question){
  if(typeof question!=='string')return null;
  let text=question.trim().toLowerCase().replace(/’/g,"'").replace(/\s+/g,' ')
    .replace(/^(?:(?:ok(?:ay)?|please|tolong|silakan|now|sekarang|can you|could you|would you|go ahead and|bisa(?:kah)?(?: kamu)?)[ ,]+)+/,'')
    .replace(/[.!?, ]+$/g,'').replace(/ (?:please|now|sekarang)$/,'');
  if(!text)return null;
  if(/\b(?:director|project|proyek)\b/.test(text)){
    if(/^(?:director|project|proyek|status|progress|progres|tell me|give me|show|check|what|how|berapa|cek|bagaimana)\b/.test(text)&&
       /\b(?:status|progress|remaining|progres|selesai|tersisa)\b/.test(text))return 'status';
    if(/^(?:how (?:is|many)|is (?:my|the|this) project|berapa|apakah proyek)\b/.test(text)&&
        /\b(?:going|done|left|shots|finished|ready|siap|adegan)\b/.test(text))return 'status';
    if(/^(?:director help|help(?: me)? (?:with|use|using) director|what (?:is|can) director(?: do)?|how (?:do i|can i|to) (?:use|start|work with) director|cara (?:pakai|menggunakan) director|bantuan director)$/.test(text))return 'help';
  }
  if(/\b(?:help|refine|improve|revise|brainstorm|suggest|feedback|outline|planning|guidance|advice|bantu|revisi|perbaiki)\b/.test(text))return null;
  if(hold.test(text)||/[?？]/.test(question))return null;
  const address=/^(?:(?:use|using|in|pakai|gunakan|di) (?:the )?)?director[,: ]+(?:(?:to|for|untuk|please|tolong) )?/;
  const addressed=address.test(text);
  text=text.replace(address,'');
  const target=destination.test(text)||addressed;
  // Exclude the workspace name before matching explicit review commands.
  const request=text.replace(/ (?:in|from|di|dari) (?:the )?director$/,'').replace(/\bdirector (?=project|film|shots?|scenes?|preview|proyek|adegan)/,'');
  const command=request.replace(/^(?:render|queue|review|generate|start|run|process|buat|proses|tinjau|antrekan) (?:(?:the|my|our|full|entire|whole|current|active) )*/,'');
  if(command!==request){
    if(/^(?:project|all (?:shots|scenes)|proyek(?: ini)?|semua adegan)$/.test(command))return 'project';
    if(/^(?:selected(?: shots| scenes)?|(?:shots?|scenes?) selected|adegan (?:yang )?dipilih|adegan terpilih)$/.test(command))return 'selected';
  }
  if(/^(?:build|generate|render|make|create|buat(?:kan)?) (?:a |the |my |project )?preview(?: (?:of|for) (?:the |my )?(?:project|film))?$/.test(request))return 'preview';
  if(/^(?:export|ekspor) (?:(?:the|my|our|full|finished|current) )*(?:project|film|movie|mp4|proyek)(?: (?:to|as|ke|sebagai) (?:an? )?mp4)?$/.test(request))return 'export';
  if(!target||/\b(?:new project|proyek baru|prompt only|write a prompt|explain)\b/.test(text))return null;
  if(/^(?:use|using|pakai|gunakan) (?:the )?director$/.test(text))return null;
  if(make.test(text)&&scenes.test(text))return 'create';
  if(send.test(text)){
    const object=text.replace(send,'').replace(destination,'').trim();
    if(!object||existing.test(object))return 'append';
    if(make.test(object)&&scenes.test(object))return 'create';
    if(scenes.test(object)&&/\b(?:a|new|one|two|three|four|five|\d+|about|of|sebuah|tentang|baru)\b/.test(object))return 'create';
  }
  return null;
}
