const small='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const ones=small.slice(1,10).join('|');
const pair='(?:(?:'+tens.join('|')+')(?:[ -](?:'+ones+'))?|'+small.join('|')+')';
const cardinal='(?:(?:'+ones+')[ -]hundred(?:[ -](?:and )?'+pair+')?|'+pair+')';
const timing=new RegExp('(^|[^\\w.])(\\d+(?:[.,]\\d+)?|'+cardinal+')\\s*-?\\s*(seconds?|secs?|s|detik|minutes?|mins?|menit|m)\\b','gi');
function valueOfNumber(text){
  if(/^\d/.test(text))return Number(text.replace(',','.'));
  return text.toLowerCase().split(/[ -]/).reduce((n,word)=>{
    if(word==='hundred')return n*100;
    if(word==='and')return n;
    return n+(small.includes(word)?small.indexOf(word):(tens.indexOf(word)+2)*10);
  },0);
}
const sceneWords='(?:scenes?|shots?|segments?|clips?|parts?|adegan|bagian)';
const countBefore=new RegExp('\\b(\\d+|'+pair+')\\s*$','i');
const scenesBefore=new RegExp('\\b(\\d+|'+pair+')\\s+'+sceneWords+'([ ,:]*(?:of|at|each|lasting|masing-masing)?[ ,:]*)$','i');
const scenesAfter=new RegExp('^\\s*'+sceneWords+'\\b','i');
function sceneCount(before,after){
  // "two 10-second scenes" or "two scenes of 10 seconds each".
  // A bare "2 scenes, 10s" is ambiguous, so treat 10s as the total.
  const match=before.match(scenesBefore);
  if(match&&(/[a-z]/i.test(match[2])||/^\s*(?:each|apiece|per (?:scene|shot|clip))\b/i.test(after)))return valueOfNumber(match[1]);
  if(scenesAfter.test(after)&&!/\b(?:stable audio|scene|shot|part) \d+$/i.test(before)){
    const count=before.match(countBefore);
    if(count)return valueOfNumber(count[1]);
  }
  return 1;
}
// A shot cue, source clip or rejected alternative is not the output length.
// Keep competing totals ambiguous and keep scene counts for validation.
function timingRole(before,after){
  if(/\b(?:not|instead of|rather than|no more|bukan)\s+(?:(?:an?|the|just|only)\s+)*$/i.test(before))return 'excluded';
  if(/\b(?:to|into|jadi|menjadi|actually|make (?:that|it)(?: last)?|(?:video|clip|audio|it) (?:should )?lasts?|should be)\s+(?:an? )?$|(?:→|->)\s*$/i.test(before))return 'target';
  if(/\b(?:duration|total|length|durasi)\s*(?:[:=]|is|of)?\s*$/i.test(before)||
     /^\s+(?:in total|total|overall)\b/i.test(after))return 'total';
  if(/\b(?:from|trim|cut|extend|reference|input|source|attached|original|dari)\s+(?:(?:a|an|my|this|that|the|old|original|attached)\s+)*$/i.test(before)||
     /^\s+(?:(?:clip|video|audio)\s+as (?:a |the )?)?(?:source|reference|input)\b/i.test(after))return 'source';
  if(/\b(?:at|after|before|first|during|within|last|until|then)\s+(?:the )?$/i.test(before)||
     /^\s*(?::|(?:mark|into|each|opening|intro|outro|later|scenes?|segments?|shots?)\b)/i.test(after))return 'cue';
}
export function timingRequest(text,auto=false,ignoreCues=false){
  const requests=[];
  // Allow adjacent minutes and seconds, including "2m31s" and "two minutes and thirty seconds".
  // Model suffixes, attachment indices and aspect ratios are neither
  // endpoints ("H3 - 15s") nor counts ("16:9 15s clip").
  const clean=String(text).replace(/[‐‑‒–—−]/g,'-')
    .replace(/@(?:image|audio|video)[_-]?\d+\b|\bh[ -]?3\b|\b\d+\s*:\s*\d+(?:\.\d+)?s?\b/gi,'label')
    .replace(/(\d)(m|mins?|minutes?|menit)(?=\d)/gi,'$1$2 ')
    .replace(/\ba minute\b/gi,'1 minute');
  let previousMinuteEnd=-1;
  for(const match of clean.matchAll(timing)){
    const [,separator,number,unit]=match;
    if(/^(?:18|19|20)\d0$/.test(number)&&/^s$/i.test(unit)&&match[0].endsWith(number+unit))continue;
    const before=clean.slice(0,match.index+separator.length),after=clean.slice(match.index+match[0].length);
    if(/\b\d+(?:[.,]\d+)?\s*(?:s|secs?|seconds?|detik)?\s*[-/]\s*$/i.test(before)||
       /^\s*-\s*\d+(?:[.,]\d+)?\s*(?:s|secs?|seconds?|detik)\b/i.test(after))continue;
    if(unit.toLowerCase()==='m'&&/^\s+(?:tall|high|wide|deep|away|above|below|apart|from)\b/i.test(after))continue;
    const minutes=/^m/i.test(unit);
    const value=valueOfNumber(number)*(minutes?60:1);
    if(auto&&(!(value>0)||!Number.isFinite(value)))continue;
    if(!minutes&&previousMinuteEnd>=0&&/^[,\s]*(?:and|dan)?\s*$/i.test(clean.slice(previousMinuteEnd,match.index)))
      requests.at(-1).length+=value;
    else requests.push({length:value,count:sceneCount(before.trimEnd(),after),role:timingRole(before,after),
      preferred:/\b(?:for|lasting|selama)\s*[:=]?\s*$/i.test(before)});
    previousMinuteEnd=minutes?match.index+match[0].length:-1;
  }
  let candidates=requests.filter(r=>r.role!=='excluded');
  // A correction can replace an old duration. An explicit choice between
  // different durations still needs clarification before a job can start.
  if(!/\b(?:or|atau)\s+(?:an?\s+)?(?:\d+|[a-z]+)[ -]*(?:s|secs?|seconds?|detik|mins?|minutes?|menit)\b/i.test(clean)){
    const main=candidates.filter(r=>r.count!==1||r.role!=='source'&&r.role!=='cue');
    if(main.length||ignoreCues)candidates=main;
    const preferredRole=candidates.some(r=>r.role==='target')?'target':'total';
    if(candidates.some(r=>r.role===preferredRole))candidates=candidates.filter(r=>r.count!==1||r.role===preferredRole);
  }
  if(auto){
    const target=candidates.find(r=>r.preferred)||candidates[0];
    return {seconds:target?target.length*target.count:undefined};
  }
  const totals=new Set(),counts=new Set();
  for(const {length,count} of candidates){
    const whole=Math.round(length);
    if(!Number.isSafeInteger(whole)||Math.abs(whole-length)>1e-7||whole<1)
      throw Error('Choose a duration in whole seconds.');
    totals.add(whole*count);
    if(count!==1)counts.add(count);
  }
  if(totals.size>1||counts.size>1)throw Error('Specify one total duration for this render.');
  return {seconds:[...totals][0],count:[...counts][0]??1};
}

export function promptSeconds(text,min,max){
  const seconds=timingRequest(text,true).seconds;
  if(seconds!=null)return seconds;
  return durationLimit(text,min,max);
}

export function durationLimit(text,min,max){
  const level=text.match(/\b(max(?:imum)?|longest|min(?:imum)?|shortest)[ -](?:possible |available |supported )?(?:length|duration|time|clip|video|audio)\b|\b(?:length|duration|durasi)\s*(?:[:=]|of|at|to)?\s*(?:the )?(max(?:imum)?|longest|min(?:imum)?|shortest|maksimal|minimal)\b/i);
  if(level)return /^(?:min|short)/i.test(level[1]||level[2])?min:max;
}

