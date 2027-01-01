// The worker always samples a native 32-pixel grid and removes the border
// before encoding. Keep the editor's exported dimensions exact.
const sizes = {
  '16:9': [[1280,720],[832,468]], '9:16': [[720,1280],[468,832]],
  '1:1': [[960,960],[640,640]], '4:3': [[1088,816],[768,576]],
  '3:4': [[816,1088],[576,768]], '3:2': [[1152,768],[768,512]],
  '2:3': [[768,1152],[512,768]], '21:9': [[1344,576],[896,384]],
};
const videoSize = s => sizes[s.ratio][s.draft ? 1 : 0].slice();

function videoGraph(s, seed) {
  const [width,height] = videoSize(s);
  const duration=s.seconds===15?{seconds:3,sequence_15s:true}:{seconds:s.seconds};
  return {
    '1': {class_type:'StudioFastMetalVideo', inputs:{prompt:s.prompt.trim(),seed,width,height,...duration}},
    '2': {class_type:'SaveVideo', inputs:{video:['1',0],format:'auto','format.codec':'auto',filename_prefix:'H3_Studio/fastmetal-5b-text'}},
  };
}
function imageGraph(s,seed) {
  const [width,height] = s.profile.size(s);
  const inputs={prompt:s.prompt.trim(),seed,width,height};
  const graph = {
    '1': {class_type:'StudioH3Image', inputs},
    '2': {class_type:'SaveImage', inputs:{images:['1',0],filename_prefix:'H3_Studio/h3-'+s.mode}},
  };
  if(s.mode==='edit' && s.profile.areaEdit && s.referenceDetail==='area'){
    // Sample only the selected area at the source pixel pitch. The original
    // supplies all pixels outside it, with a soft transition inside the crop.
    const side=1024, pos=Number(s.areaPosition??4);
    if(!Number.isInteger(pos)||pos<0||pos>8)throw Error('Choose one of the nine edit areas.');
    const x=Math.round((width-side)*(pos%3)/2),y=Math.round((height-side)*Math.floor(pos/3)/2);
    const dims={width:side,height:side};
    graph[3]={class_type:'LoadImage',inputs:{image:s.refs[0].path}};
    graph[4]={class_type:'ImageCrop',inputs:{image:['3',0],...dims,x,y}};
    Object.assign(inputs,dims,{reference_1:['4',0]});
    graph[5]={class_type:'SolidMask',inputs:{value:1,...dims}};
    graph[6]={class_type:'FeatherMask',inputs:{mask:['5',0],left:x?64:0,top:y?64:0,
      right:x+side<width?64:0,bottom:y+side<height?64:0}};
    graph[7]={class_type:'ImageCompositeMasked',inputs:{destination:['3',0],source:['1',0],mask:['6',0],
      x,y,resize_source:false}};
    graph[2].inputs.images=['7',0];
    return graph;
  }
  if(s.mode==='edit') s.refs.forEach((file,i)=>{
    const id=String(i+3);
    graph[id]={class_type:'LoadImage',inputs:{image:file.path}};
    let source=id;
    // Scale only the in-memory reference. Keep the requested output canvas.
    const short=Math.min(file.width,file.height);
    if(s.profile.referenceScale && s.referenceDetail!=='full' && short>1024){
      source=String(i+3+s.refs.length);
      const scaled=n=>Math.round(n*1024/short);
      graph[source]={class_type:'ImageScale',inputs:{image:[id,0],upscale_method:'lanczos',
        width:scaled(file.width),height:scaled(file.height),crop:'disabled'}};
    }
    inputs['reference_'+(i+1)]=[source,0];
  });
  return graph;
}
export function appleProfiles(entries,details,has,editSize) {
  const engines=details.appleEngines;
  if(!engines)return;
  if(engines.h3image && has('StudioH3Image') && has('SaveImage')){
    const slot=entries.find(p=>p.id==='h3'&&p.kind==='image');
    if(engines.h3image.ready){
      Object.assign(slot,{
        name:'MiniMax H3 Image · MLX',family:'h3-mlx',referenceScale:has('ImageScale'),
        areaEdit:['ImageCrop','ImageCompositeMasked','SolidMask','FeatherMask','LoadImage'].every(t=>has(t)),maxPixels:4096,defaultPixels:2048,
        modes:has('LoadImage')?['text','edit']:['text'], canSetCanvas:true,canScale:true,
        weights:engines.h3image.files,missing:[],blocked:has('LoadImage')?{}:{edit:['ComfyUI node LoadImage']},
        warnings:[],build:imageGraph,size(s) {
          if(s.mode==='edit')return editSize(s).canvas;
          const [w,h]=s.ratio.split(':').map(Number), r=Math.sqrt(w/h);
          const p=Math.min(s.pixels,4096/Math.max(r,1/r));
          return [r,1/r].map(x=>Math.round(p*x/32)*32);
        }
      });
    }else if(!slot.modes.length) {
      slot.name='MiniMax H3 Image · MLX';slot.missing=['Finish installing MiniMax H3 Image in the local MLX folder.'];
      slot.blocked={text:slot.missing,edit:slot.missing};
    }
  }
  if(engines.fastmetal && has('StudioFastMetalVideo') && has('SaveVideo')){
    const ready=engines.fastmetal.ready,missing=ready?[]:['Finish installing FastMetal 5B QAD in the local MLX folder.'];
    entries.unshift({
      name:'FastMetal 5B QAD · MLX',kind:'video',id:'fastmetal-5b',family:'fastmetal',
      modes:ready?['text']:[],available:['text'],blocked:ready?{}:{text:missing},
      weights:engines.fastmetal.files,missing,variants:{},warnings:[],maxRefs:0,
      audio:false,guides:false,first:false,last:false,nativeDefault:true,stepCount:3,
      fps:24,seconds:[1,2,3,4,5,15],frames:s=>s.seconds===15?360:s.seconds*24+1,size:videoSize,build:videoGraph
    });
  }
}
