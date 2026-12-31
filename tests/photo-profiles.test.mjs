import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {matchCatalog} from '../local_generation_studio/web/catalog.mjs';
import {createGraph,resolveAuto,template,steps} from '../local_generation_studio/web/graph.mjs';

const files={
  diffusion_models:['qwen_image_2.1_int8_convrot.safetensors','minimax_h3_image_pruned_int8_convrot.safetensors'],
  text_encoders:['qwen3vl_8b_int8_convrot.safetensors','qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'],
  vae:['qwen_image_2.1_vae_bf16.safetensors','minimax_h3_image_vae_fp16.safetensors']
};
const stats={system:{ram_total:64*1024**3},devices:[{type:'cuda',name:'RTX 5070 Ti Laptop GPU',vram_total:12792365056}]};
const nodeTypes=new Set(['UNETLoader','CLIPLoader','VAELoader','KSampler','VAEDecode','VAEDecodeTiled',
  'SaveImage','SaveImageAdvanced','LoadImage','EmptyLatentImage','ConditioningZeroOut','MiniMaxH3ImageConditioning',
  'TextEncodeQwenImage21','QwenImage21Cache']);
const base={kind:'image',mode:'text',prompt:'Wooden chair beside a green glass',autoResolution:true,
  autoRatio:true,compact:true,pixels:1024,ratio:'1:1',random:true,refs:[],guides:[]};
function graph(s){
  const source=JSON.parse(readFileSync(new URL('../local_generation_studio/web/graphs/'+template(s)+'.json',import.meta.url)));
  return createGraph(source,{...s,...resolveAuto(s)},42);
}
const one=(g,type)=>Object.values(g).find(n=>n.class_type===type).inputs;

test('Qwen chooses INT8 on compact CUDA devices and keeps BF16 available on larger cards',()=>{
  const both=structuredClone(files);
  both.diffusion_models.push('qwen_image_2.1_bf16.safetensors');
  both.text_encoders.push('qwen3vl_8b_bf16.safetensors');
  for(const [vram,format] of [[12,'int8_convrot'],[24,'bf16']]){
    const hw={...stats,devices:[{...stats.devices[0],vram_total:vram*1024**3}]};
    const q=matchCatalog(both,nodeTypes,hw).ready.find(p=>p.id==='qwen');
    assert.equal(q.variants.text.main,'qwen_image_2.1_'+format+'.safetensors');
    assert.equal(q.variants.edit.clip,'qwen3vl_8b_'+format+'.safetensors');
  }
});

for(const [index,model] of ['qwen','h3'].entries()){
  const q=model==='qwen';
  const profile=matchCatalog(files,nodeTypes,stats).ready.find(p=>p.kind==='image'&&p.id===model);
  const s={...base,model,profile};
  test(model+' uses installed weights, quality settings and tiled decoding for both photo modes',()=>{
    assert.deepEqual(profile.modes,['text','edit']);
    for(const mode of profile.modes){
      const edit=mode==='edit';
      const g=graph({...s,mode,refs:edit?[{type:'image',path:'source.png',width:1536,height:1024}]:[]});
      assert.equal(one(g,'UNETLoader').unet_name,files.diffusion_models[index]);
      assert.equal(one(g,'CLIPLoader').clip_name,files.text_encoders[index]);
      assert.equal(one(g,'VAELoader').vae_name,files.vae[index]);
      assert.equal(Object.values(g).filter(n=>n.class_type==='CLIPLoader').length,1);
      const sample=one(g,'KSampler'),decode=one(g,'VAEDecodeTiled');
      assert.equal(steps(s),sample.steps);
      assert.deepEqual([sample.steps,sample.cfg,sample.sampler_name,sample.scheduler],[q?25:6,1,'euler','simple']);
      assert.deepEqual([decode.tile_size,decode.overlap,decode.temporal_size,decode.temporal_overlap],[768,96,64,8]);
      assert.equal(g[decode.samples[0]].inputs,sample);
      if(q)assert.equal(g[sample.model[0]].class_type,'QwenImage21Cache');
      const latent=g[sample.latent_image[0]].inputs;
      if(edit){
        assert.equal(g[latent['images.image_'+Number(q)][0]].inputs.image,'source.png');
        assert.equal(sample.latent_image[1],q?2:1);
      }else assert.deepEqual([latent.width,latent.height],[2048,2048]);
    }
  });
  test(model+' preserves manual sizes, prompt requests and the standard decoder fallback',()=>{
    const canvas=g=>one(g,q?'EmptyLatentImage':'MiniMaxH3ImageConditioning');
    assert.equal(canvas(graph({...s,autoResolution:false,pixels:1024})).width,1024);
    assert.equal(canvas(graph({...s,prompt:'A wooden chair, 1K'})).width,1024);
    const nodes=new Set(nodeTypes);nodes.delete('VAEDecodeTiled');
    const fallback=matchCatalog(files,nodes,stats).ready.find(p=>p.id===model);
    const g=graph({...s,profile:fallback});
    assert.equal(canvas(g).width,1024);
    assert(one(g,'VAEDecode'));
  });
}
