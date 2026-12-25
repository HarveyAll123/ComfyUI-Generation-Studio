const paths={
  chat:'M21 12a9 9 0 0 1-9 9 10 10 0 0 1-4.1-.9L3 21l.9-4.8A9 9 0 1 1 21 12ZM8 10h8M8 14h5',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
  copy:'M9 9h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10a1 1 0 0 1-1-1V9ZM15 6V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h2',
  folder:'M3 8V5a1 1 0 0 1 1-1h5l2 2h8a2 2 0 0 1 2 2v2M3 8v10a2 2 0 0 0 2 2h13a2 2 0 0 0 2-1.6l2-8.4H6l-2.5 9',
  fullscreen:'M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3',
  windowed:'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5',
  shield:'M12 2 3.8 5v6c0 5.6 3.9 9.1 8.2 11 4.3-1.9 8.2-5.4 8.2-11V5L12 2zM8.5 12l2.4 2.4L16 9',
  eye:'M2 12S5.5 5 12 5s10 7 10 7-3.5 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  conceal:'M3 3l18 18M10 5a11 11 0 0 1 2-.2c6.5 0 10 7.2 10 7.2s-1 2-3 3.9M6 6.9C3.5 9 2 12 2 12s3.5 7 10 7c1.9 0 3.6-.6 5-1.5M9.6 9.6a3.4 3.4 0 0 0 4.8 4.8',
  done:'M5 12.5l4.5 4.6L19 7',
  history:'M3 11a9 9 0 1 1 2 7M3 4v7h6m3-4v5l3 2',
  phone:'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 19h2',
  grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  sync:'M20 4v6h-6M4 20v-6h6m10-4a8 8 0 0 0-15-2m-1 6a8 8 0 0 0 15 2',
  list:'M8 6h13M8 12h13M8 18h13M3 6h.2M3 12h.2M3 18h.2',
  image:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M3 17l5-5 4 4 4-5 5 5M16 7a1 1 0 1 1 0 .1',
  video:'M4 5h10q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2M16 10l6-4v12l-6-4',
  audio:'M3 10v4m4-8v12m5-15v18m5-13v8m4-6v4',
  spark:'M10 3c1.3 6.3 2.6 7.7 9 9-6.4 1.3-7.7 2.7-9 9-1.3-6.3-2.6-7.7-8-9 5.4-1.3 6.7-2.7 8-9ZM19 2v6m-3-3h6',
  erase:'M3 14 13 4q1.5-1.5 3 0l4 4q1.5 1.5 0 3l-9 9H8l-5-4q-1-1 0-2M7 10l7 7M10 20h11',
  graph:'M3 3h7v6H3zM14 15h7v6h-7zM6 9v5q0 4 4 4h4',
  sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  down:'m6 9 6 6 6-6',expand:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
  plus:'M12 4v16M4 12h16',close:'M6 6l12 12M6 18 18 6',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  layers:'m12 3 10 5-10 5L2 8zM3 13l9 4 9-4M3 17l9 4 9-4',
  upload:'M12 3v12m-5-7 5-5 5 5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  frame:'M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4M6 12h12M12 8v8'
};
export const $=id=>document.getElementById(id);
export function el(tag,cls='',text=''){
  const x=document.createElement(tag);if(cls)x.className=cls;if(text)x.textContent=text;return x;
}
export function icon(name){
  const i=el('i'); i.setAttribute('aria-hidden','true');
  i.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';return i;
}
for(const i of document.querySelectorAll('i[data-icon]'))i.replaceWith(icon(i.dataset.icon));
export function badge(m){
  if(!['h3','pika','qwen','ming','hyperflow'].includes(m)){
    $('modelIcon').replaceChildren(icon(m.startsWith('wan')?'video':'layers'));return;
  }
  const bg={hyperflow:'#1d3742',ming:'#422e29',h3:'#35303f',qwen:'#312858',pika:'#403f22'}[m];
  const art={
    hyperflow:'<path d="M5 14h6l5-8-1 8h10l-11 10 2-7H5z" fill="#77e5f4"/>',
    ming:'<path d="M6 22V8l9 10 9-10v14M15 6v5" fill="none" stroke="#ffb38b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
    h3:'<path d="M5 19l5-10 5 10 5-10 5 10" fill="none" stroke="#ff9093" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/><path d="M7 14l4-5 4 10 5-10 4 5" stroke="#a596ff" fill="none" stroke-width="1.5"/>',pika:'<path fill="#eee860" d="M5 11h3V6h4v5h5V6h4v5h3v9h-4v3H9v-3H5z"/><path stroke="#302b12" stroke-width="2" d="M11 14v3m7-3v3"/>',qwen:'<path d="m15 5 4 7h5l-4 7h-1l-4 6-4-7H6l4-7h1z" stroke="#c5afff" stroke-width="2" fill="none"/><path fill="#c5afff" d="M15 10l4 7h-8z"/>'}[m];
  $('modelIcon').innerHTML='<svg viewBox="0 0 30 30" aria-hidden="true"><rect width="30" height="30" rx="9" fill="'+bg+'"/>'+art+'</svg>';
}
export function btn(text,fn,cls='',symbol=''){
  const b=el('button',cls);if(symbol)b.append(icon(symbol));if(text)b.append(document.createTextNode(text));b.onclick=fn;return b;
}
export function check(text,checked,fn){
  const lab=el('label','check'),box=el('input');box.type='checkbox';box.checked=checked;box.onchange=()=>fn(box.checked);lab.append(box,document.createTextNode(text));return lab;
}
export function select(label,id,options,current,fn,symbol,wide=false){
  const w=el('div',wide?'wide':''),box=el('div','select'),sel=el('select'),lab=el('label','',label);sel.id=id;lab.htmlFor=id;
  for(const [key,value] of options)sel.add(new Option(value,String(key)));
  sel.value=String(current);
  if(symbol==='aspect'){
    const shape=el('span','aspect'),[a,b]=current.split(':').map(Number);
    shape.style.width=Math.round(15*a/Math.max(a,b))+'px';shape.style.height=Math.round(15*b/Math.max(a,b))+'px';box.append(shape);
  }else if(symbol)box.append(icon(symbol));
  sel.onchange=()=>fn(sel.value);box.append(el('span','',sel.selectedOptions[0]?.text),icon('down'),sel);
  w.append(lab,box);return w;
}
let toastTimer;
export function toast(text){clearTimeout(toastTimer);$('toast').hidden=false;$('toast').textContent=text;toastTimer=setTimeout(()=>$('toast').hidden=true,3600)}
export function error(text=''){$('error').textContent=text;$('error').hidden=!text}
export const ideas=[
  ['alpine','Quiet waters','Landscape  /  Golden hour','A tiny canoe crosses the glassy water of a mountain lake. A huge apricot sun sinks behind jagged, snow-dusted peaks. Layers of dark teal pine trees descend into drifting mist. Birds pass above the glowing reflection. Rich film colors, soft grain, a quiet symmetrical composition.','A slow push toward the boat. Ripples move across the reflection as birds cross the sky. Gentle paddle strokes, distant birdsong, no music.'],
  ['orbit','Beyond the dunes','Science fiction  /  Wide shot','A lone explorer in a flowing red scarf stands on windswept rust-colored dunes, dwarfed by an enormous blue planet with luminous gold rings. A deep indigo star field and slanting amber light. Cinematic wide shot with crisp, intricate sand ridges.','The camera glides just above the ridge as the scarf flutters and fine grains drift in the wind. Quiet wind with a low, atmospheric score.'],
  ['bloom','In full bloom','Botanical  /  Macro','A single crimson blossom in extreme macro, dense layers of translucent coral petals, delicate golden stamens and fine veins catching soft light. Deep burgundy shadows, sculptural texture and a very shallow depth of field.','The camera slowly orbits the center as the outer petals unfurl. A few grains of pollen float toward the lens. Subtle leaves rustling in the distance.']
];
