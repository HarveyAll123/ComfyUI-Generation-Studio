export const ratios=['16:9','9:16','1:1','4:3','3:4','3:2','2:3','21:9'];
export function promptRatio(text,choices=ratios){
  let explicit;
  for(const match of text.matchAll(/\b(\d{1,2})\s*[:x×]\s*(\d{1,2})\b/gi)){
    const ratio=match[1]+':'+match[2];
    if(!choices.includes(ratio))continue;
    // “Reframe 9:16 to 16:9” and “output 16:9 from 9:16” both ask for 16:9.
    if(/\b(?:to|into|output|target|jadi|menjadi)(?: (?:a|an|aspect|ratio|format))*\s*[:=]?\s*$/i.test(text.slice(0,match.index)))return ratio;
    explicit??=ratio;
  }
  if(explicit)return explicit;
  // "A portrait in a mountainous landscape" describes content, not framing.
  if(/\bultra[- ]?wide\b/i.test(text))return '21:9';
  if(/(?:^|[,;.!?]\s*)square\b(?=\s*(?:$|[,;.!?]))|\bsquare[- ](?:format|aspect|orientation|composition|crop|frame|canvas|image|photo|video|clip|post|layout|ratio)\b|\b(?:format|ratio|orientation|crop)\s*[:=]?\s*square\b/i.test(text.trim()))return '1:1';
  if(/\b(?:vertical|portrait[- ](?:orientation|format|aspect|frame|layout|video|ratio)|(?:format|orientation|layout)\s*[:=]?\s*portrait)\b/i.test(text))return '9:16';
  if(/\b(?:horizontal|widescreen|landscape[- ](?:orientation|format|aspect|frame|layout|video|ratio)|(?:format|orientation|layout)\s*[:=]?\s*landscape)\b/i.test(text))return '16:9';
  // A publishing format is a weaker cue than an explicit ratio or orientation.
  if(/\b(?:youtube\s+shorts?|instagram\s+reels?|tiktok|for\s+(?:shorts|reels?)|(?:shorts|reels?)[- ](?:format|video|clip|style))\b|(?:^|[,;]\s*)(?:shorts|reels?)\b(?=\s*(?:$|[,;.!?]))/i.test(text.trim()))return '9:16';
}

export const editRatios=[...ratios,'4:5','5:4','2:1','1:2'];
export function imagePresets(model,max=model==='h3'?4096:2048,profile){
  return max===512?[512]:(model==='h3'?(profile?.family==='h3-mlx'?[1024,1536,2048,3072,4096]:[1024,2048,3072,4096]):[1024,1536,2048]).filter(n=>n<=max);
}
// Return a pixel budget, not an arbitrary width. Select among the actual
// presets so numeric requests cannot exceed what the workflow exposes.
export function requestedResolution(text){
  const level=text.match(/\b(max(?:imum)?|highest|largest|full|best|min(?:imum)?|lowest|smallest|low)(?:[ -](?:native|possible|available|supported|output|model)){0,2}[ -](?:resolution|res|size)\b|\b(?:resolution|res|size)\s*(?:[:=]|of|at|to)?\s*(?:the )?(max(?:imum)?|highest|largest|min(?:imum)?|lowest|smallest)\b|\bresolusi (maksimal|tertinggi|minimal|terendah)\b/i);
  if(level)return /^(?:min|low|small|terendah)/i.test(level[1]||level[2]||level[3])?'min':'max';
  const pair=text.match(/\b(\d{3,5})\s*[×x]\s*(\d{3,5})\b/i);
  if(pair)return Math.sqrt(+pair[1]*+pair[2]);
  const numeric=text.match(/\b(\d(?:\.\d+)?)\s*k\b|\b(\d{3,5})\s*(?:px|pixels?|p)\b|\b(?:resolution|resolusi|res|size)\s*(?:[:=]|of|at|to)?\s*(\d{3,5})\b/i);
  if(numeric)return numeric[1]?+numeric[1]*1024:+(numeric[2]||numeric[3]);
}
export function supportedResolution(request,sizes){
  if(!request||!sizes?.length)return;
  if(request==='max')return Math.max(...sizes);
  if(request==='min')return Math.min(...sizes);
  return sizes.reduce((best,n)=>Math.abs(n-request)<Math.abs(best-request)?n:best);
}
export function videoDraft(request){
  const size=supportedResolution(request,[480,768]);
  return size==null?undefined:size===480;
}
// A missing framing node should never take away Qwen's native size presets.
// Unrecognized editing recipes start with just their own default sizing.
export function editCapabilities(s){
  const p=s.profile;
  const qwen=s.model?.startsWith('qwen');
  const direct=s.model==='h3'||p?.family==='klein'||p?.family==='ming';
  if(direct&&p?.canSetCanvas!==false)return {ratio:true,resolution:true};
  if(qwen&&p?.canSetResolution===false)return {ratio:false,resolution:false,
    reason:'This Qwen node has no resolution control. The model sets the edit size.'};
  if(qwen||p?.tag==='source'){
    if(p?.canScale!==false)return {ratio:true,resolution:true};
    return {ratio:false,resolution:!!qwen,
      reason:'This setup needs ComfyUI ImageScale to change the source shape.'+
        (qwen?' Resolution presets still work.':' Only automatic sizing is available.')};
  }
  return {ratio:false,resolution:false,reason:'This workflow sets the edit size from the source image.'};
}
export function editPresets(s){
  const max=s.profile?.maxPixels??(s.model==='h3'?4096:2048);
  return [512,768,1024,1536,2048,3072,4096].filter(n=>n<=max);
}
const fit=(r,p,step=32)=>[Math.sqrt(r),1/Math.sqrt(r)].map(x=>Math.max(step,Math.round(x*p/step)*step));
// Match Python round() at half steps for source-sized ComfyUI nodes.
function roundEven(x){
  const lower=Math.floor(x);
  return x-lower===0.5?lower+lower%2:Math.round(x);
}
const nearest=(n,step)=>Math.max(step,roundEven(n/step)*step);
// Ming uses the same canvas for the reference latents and sampled image.
// Retain small sources and reduce large ones to the 2K pixel budget.
export function mingCanvas(width,height){
  const scale=Math.min(1,2048/Math.sqrt(width*height),4096/Math.max(width,height));
  let [w,h]=[width,height].map(n=>nearest(n*scale,32));
  // Rounding can push a wide or tall preset just over the limit.
  if(w*h>2048**2){
    if(w>h)w=32*Math.floor(2048**2/h/32);
    else h=32*Math.floor(2048**2/w/32);
  }
  return [w,h];
}
function nativeSize(s,w,h){
  if(!w||!h)return [0,0];
  if(s.profile?.family==='ming')return mingCanvas(w,h);
  if(s.model==='h3'){
    const short=Math.min(w,h);
    let scale=Math.max(1024,Math.min(2048,short))/short;
    // Keep automatic edits within the tested area. Manual and prompt sizes override it.
    if(s.profile?.referenceScale&&s.referenceDetail!=='full'){
      scale=Math.min(scale,1536/Math.sqrt(w*h));
    }
    return [w,h].map(n=>nearest(n*scale,32));
  }
  if(s.model?.startsWith('qwen'))return [w,h].map(n=>nearest(n,32));
  const klein=s.profile?.family==='klein';
  const scale=(s.profile?.maxPixels||1024)/Math.sqrt(w*h);
  return [w,h].map(n=>nearest(n*scale,klein?16:8));
}
function asRatio(r){
  const [w,h]=r.split(':').map(Number);
  return w/h;
}
function promptSize(text,max){
  const pair=text.match(/\b(\d{3,5})\s*[×x]\s*(\d{3,5})\b/i);
  if(pair){
    const w=+pair[1],h=+pair[2];
    if(Math.min(w,h)>=128&&Math.max(w,h)<=max*2&&w*h<=max*max)return [w,h];
  }
  return null;
}
// Compare the source and output in one place so labels, validation, queued
// jobs and the generation graph always use the same dimensions.
export function editSize(s){
  const file=s.refs?.[0],w=file?.width||0,h=file?.height||0;
  if(s.profile?.areaEdit && s.referenceDetail==='area'){
    const single=s.refs?.length===1;
    const warning=!single?'Add exactly one image for an area edit.':Math.min(w,h)<1024?
      'Choose an image at least 1024 pixels wide and tall for an area edit.':'';
    return {canvas:[w,h],output:[w,h],native:true,ratio:'source',ratioSource:'Source image',suggestion:'source',
      caps:editCapabilities(s),unknown:false,warning,max:4096,high:false,custom:false,area:true};
  }
  const source=w&&h?w/h:0;
  const qwen=s.model?.startsWith('qwen'),checkpoint=s.profile?.tag==='source',ming=s.profile?.family==='ming';
  const presets=editPresets(s),max=presets.at(-1);
  const value=s.editResolution||0,custom=value==='custom';
  const caps=editCapabilities(s);
  const text=caps.ratio?s.prompt||'':'',pair=promptSize(text,max);
  const hint=promptRatio(text,editRatios);
  const suggestion=pair?pair.join(':'):hint||'source';
  const ratio=!caps.ratio?'source':s.autoRatio===false?s.ratio||'source':suggestion;
  const ratioSource=custom?'Custom':ratio==='source'?'Source image':s.autoRatio===false?'Manual':'Prompt';
  const request=!value&&caps.resolution?requestedResolution(s.prompt||''):undefined;
  const exact=pair&&typeof request==='number';
  const requested=exact?request:supportedResolution(request,presets)||0;
  const unknown=s.profile?.canSetCanvas===false||s.profile?.canSetResolution===false||
    (!caps.resolution&&!checkpoint);
  const initial=unknown?[0,0]:nativeSize(s,w,h);
  const native=ratio==='source'&&!value&&!requested;
  const needsScale=ming||(checkpoint&&!native)||(qwen&&(custom||ratio!=='source'||!!exact));
  const baseArea=Math.sqrt(initial[0]*initial[1])||s.pixels||Math.min(max,2048);
  const pixels=custom?0:value||requested||Math.min(max,Math.max(Math.min(1024,max),baseArea));
  let warning='',output=initial;
  if(custom){
    const raw=[s.editWidth,s.editHeight].map(Number);
    if(raw.some(n=>!Number.isInteger(n)||n<128||n>max*2)){
      warning='Enter a width and height between 128 and '+max*2+' pixels.';
      output=[0,0];
    }else{
      output=raw.map(n=>Math.round(n/32)*32);
      if(output[0]*output[1]>max*max)warning='Reduce the custom size to fit this model’s '+(max*max/1e6).toFixed(2)+' MP limit.';
    }
  }else if(!native){
    if(value&&!presets.includes(value))warning='Choose an available resolution for this model.';
    if(ratio!=='source'&&!editRatios.includes(ratio)&&ratio!==pair?.join(':'))warning='Choose a supported aspect ratio.';
    if(!warning){
      const r=ratio==='source'?source:asRatio(ratio);
      // Qwen’s resolution input resizes all references to a fixed pixel
      // budget. Only its first reference determines the sampling canvas.
      if(!r)output=[0,0];
      else if(qwen&&!needsScale)output=[Math.sqrt(pixels*pixels*r),Math.sqrt(pixels*pixels/r)].map(n=>nearest(n,32));
      else if(exact&&s.autoRatio!==false)output=pair.map(n=>Math.round(n/32)*32);
      else output=fit(r,pixels);
      if(ming&&r)output=mingCanvas(...output);
    }
  }
  if(s.profile?.family==='h3-mlx'&&output.every(Boolean)){
    if(custom&&(Math.min(...output)<256||Math.max(...output)>4096))warning='Use sides between 256 and 4096 pixels for H3 Image on Mac.';
    if(!custom){
      const scale=Math.min(1,4096/Math.max(...output));
      output=output.map(x=>Math.max(256,Math.round(x*scale/32)*32));
    }
  }
  const [width,height]=output;
  const explicitShape=custom||(s.autoRatio===false&&s.ratio&&s.ratio!=='source');
  if((!caps.ratio&&explicitShape)||(!caps.resolution&&value))warning=caps.reason;
  if((!native||ming)&&file&&!width&&!warning)warning='Choose a source image with readable dimensions.';
  if(ming&&width&&Math.min(width,height)<128)warning='Choose a larger size or a less extreme aspect ratio.';
  if(!native&&Math.max(width,height)>16384)warning='Choose a smaller size or a less extreme aspect ratio.';
  // ComfyUI rounds the inset on each side to an integer before scaling.
  // Show even small crops and reject shapes that would leave zero pixels.
  let cropped=false;
  if(needsScale&&source&&width&&height){
    const target=width/height;
    const side=source>target?w:h;
    const inset=roundEven((side-side*Math.min(target/source,source/target))/2);
    cropped=inset>0;
    if(inset*2>=side)warning='Choose an aspect ratio closer to the source image.';
  }
  const high=width*height>2048**2*1.03;
  return {canvas:native&&!ming&&s.profile?.family!=='h3-mlx'?[0,0]:output,output,native,ratio,ratioSource,suggestion,caps,unknown,
    qwenResolution:qwen&&!needsScale?value||requested:0,scaleSource:needsScale,cropped,
    custom,high,warning,max,requested:!!requested,promptPixels:requested};
}
export function largeImage(s){
  return s.kind==='image'&&(s.mode==='edit'?editSize(s).high:s.pixels>2048);
}
