// One window onto the complete filtered library for both the strip and full grid.
export const pageSize=48;
export const stamp=r=>r.modified||r.finished||r.started||0;
const natural=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
const filename=(a,b)=>natural.compare(a.file.filename,b.file.filename)||a.file.filename.localeCompare(b.file.filename);
const orders={
  newest:(a,b)=>stamp(b)-stamp(a)||filename(a,b),
  oldest:(a,b)=>stamp(a)-stamp(b)||filename(a,b),
  'name-asc':filename,
  'name-desc':(a,b)=>filename(b,a)
};

export function libraryPage(items,{kind='all',query='',sort='newest',page=0}={},label=r=>r.modelName||''){
  const term=query.trim().toLowerCase();
  const matches=items.filter(r=>(kind==='all'||r.kind===kind)&&
    (!term||r.file.filename.toLowerCase().includes(term)||label(r).toLowerCase().includes(term)));
  matches.sort(orders[sort]||orders.newest);
  const total=matches.length,pages=Math.ceil(total/pageSize);
  const index=Math.max(0,Math.min(page,pages-1)),start=index*pageSize;
  return {total,pages,index,items:matches.slice(start,start+pageSize)};
}

