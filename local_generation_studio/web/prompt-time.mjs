const small='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const ones=small.slice(1,10).join('|');
const pair='(?:(?:'+tens.join('|')+')(?:[ -](?:'+ones+'))?|'+small.join('|')+')';
const cardinal='(?:(?:'+ones+')[ -]hundred(?:[ -](?:and )?'+pair+')?|'+pair+')';
const timing=new RegExp('(?:^|[^\\w./–—-])(\\d+(?:[.,]\\d+)?|'+cardinal+')\\s*-?\\s*(seconds?|secs?|s|detik|minutes?|mins?|menit|m)\\b','gi');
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
export function timingRequest(text,auto=false){
  const requests=[];
  // Allow adjacent minutes and seconds, including "2m31s" and "two minutes and thirty seconds".
  const clean=String(text).replace(/(\d)(m|mins?|minutes?|menit)(?=\d)/gi,'$1$2 ')
    .replace(/\ba minute\b/gi,'1 minute');
  let previousMinuteEnd=-1;
  for(const match of clean.matchAll(timing)){
    const [,number,unit]=match;
    if(/^(?:18|19|20)\d0$/.test(number)&&/^s$/i.test(unit)&&match[0].endsWith(number+unit))continue;
    const before=clean.slice(0,match.index),after=clean.slice(match.index+match[0].length);
    if(/\d\s*[-–—/]\s*$/.test(before)||/^\s*[-–—]\s*\d+\s*(?:s|secs?|seconds?|detik)\b/i.test(after))continue;
    if(unit.toLowerCase()==='m'&&/^\s+(?:tall|high|wide|deep|away|above|below|apart|from)\b/i.test(after))continue;
    const minutes=/^m/i.test(unit);
    const value=valueOfNumber(number)*(minutes?60:1);
    const requested=auto?value:Math.round(value);
    if(auto&&(!(value>0)||!Number.isFinite(value)))continue;
    if(!auto&&(!Number.isSafeInteger(requested)||Math.abs(requested-value)>1e-7||requested<1))
      throw Error('Choose a duration in whole seconds.');
    if(!minutes&&previousMinuteEnd>=0&&/^[,\s]*(?:and|dan)?\s*$/i.test(clean.slice(previousMinuteEnd,match.index)))
      requests.at(-1).length+=requested;
    else requests.push({length:requested,count:sceneCount(before,after),
      target:/\b(?:to|into|for|duration|total|last|lasting|length|durasi|selama|jadi|menjadi)\s*[:=]?\s*$/i.test(before)});
    previousMinuteEnd=minutes?match.index+match[0].length:-1;
  }
  if(auto){
    // A source length can precede an explicit target, e.g. "cut 15s to 8s".
    const target=requests.find(r=>r.target)||requests[0];
    return {seconds:target?target.length*target.count:undefined};
  }
  const totals=new Set(requests.map(r=>r.length*r.count));
  const counts=new Set(requests.map(r=>r.count).filter(n=>n!==1));
  if(totals.size>1||counts.size>1)throw Error('Specify one total duration for this render.');
  return {seconds:[...totals][0],count:[...counts][0]??1};
}

export function promptSeconds(text,min,max){
  const seconds=timingRequest(text,true).seconds;
  if(seconds!=null)return seconds;
  const level=text.match(/\b(max(?:imum)?|longest|min(?:imum)?|shortest)[ -](?:possible |available |supported )?(?:length|duration|time|clip|video|audio)\b|\b(?:length|duration|durasi)\s*(?:[:=]|of|at|to)?\s*(?:the )?(max(?:imum)?|longest|min(?:imum)?|shortest|maksimal|minimal)\b/i);
  if(level)return /^(?:min|short)/i.test(level[1]||level[2])?min:max;
}

