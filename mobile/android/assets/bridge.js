// The companion uses the native pinned client for POST requests. WebView
// never receives the authentication cookie or decides which server to trust.
(()=>{
  // Older pinned clients do not accept the lightweight preview route.
  window.studioPreviewSupport=true;
  const callbacks=new Map();
  let seq=0;
  window.__studioReply=(id,status,data)=>{
    const pair=callbacks.get(id);
    if(!pair)return;
    callbacks.delete(id);
    if(!status)pair.reject(new Error('Connection lost. Check your computer and private network.'));
    else pair.resolve(new Response(data,{status,headers:{'Content-Type':'application/json'}}));
  };
  const original=window.fetch.bind(window);
  window.fetch=async function(input,options={}){
    const url=new URL(input,location.href);
    if(url.origin!==location.origin)throw new Error('Private Studio address required.');
    if(options.method!=='POST')return original(input,options);
    const id=++seq;
    const mime=new Headers(options.headers).get('Content-Type');
    const payload=options.body;
    const signal=options.signal;
    if(url.pathname==='/upload'&&payload instanceof Blob){
      if(!payload.size)throw new Error('Select a non-empty file.');
      if(payload.size>24*1024*1024)throw new Error('Limit each file to 24 MB.');
      for(let i=0;i<payload.size;i+=196608){
        if(signal?.aborted)throw new Error('Upload timed out.');
        const bytes=new Uint8Array(await payload.slice(i,i+196608).arrayBuffer());
        let raw='';
        for(let j=0;j<bytes.length;j+=8192)raw+=String.fromCharCode(...bytes.subarray(j,j+8192));
        if(!window.StudioAndroid.chunk(id,btoa(raw)))throw new Error('Upload unavailable.');
      }
    }else if(url.pathname!=='/phone'||typeof payload!=='string'){
      throw new Error('Invalid Studio request.');
    }
    if(signal?.aborted)throw new Error('Connection timed out.');
    return new Promise((resolve,reject)=>{
      callbacks.set(id,{resolve,reject});
      signal?.addEventListener('abort',()=>{
        if(callbacks.delete(id))reject(new Error('Connection timed out. Check your jobs before retrying.'));
      },{once:true});
      const type=url.pathname==='/upload'&&/^audio\/(?:x-wav|wave|vnd\.wave)$/i.test(mime)?'audio/wav':mime;
      window.StudioAndroid.submit(id,url.pathname,type||'',typeof payload==='string'?payload:'');
    });
  };
  document.addEventListener('click',event=>{
    const link=event.target.closest('a[download]');
    if(!link)return;
    event.preventDefault();
    window.StudioAndroid.save(link.href);
  },true);
})();

