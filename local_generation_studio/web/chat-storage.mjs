// Only IDs belong in conversation JSON. Store the File objects themselves in
// one atomic transaction so a failed send never leaves a partial attachment set.
const database='generation-studio-chat-media';
const storeName='files';

function transact(mode,operation){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(database,1);
    let blocked=false;
    request.onupgradeneeded=()=>request.result.createObjectStore(storeName);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>{
      blocked=true;
      reject(Error('Chat media storage is open in another Studio version.'));
    };
    request.onsuccess=()=>{
      const db=request.result;
      let tx;
      try{
        if(blocked)return;
        tx=db.transaction(storeName,mode);
        tx.onabort=()=>reject(tx.error||Error('Chat media storage was interrupted.'));
        const result=operation(tx.objectStore(storeName));
        tx.oncomplete=()=>resolve(result);
      }catch(error){
        // A synchronous clone failure must also roll back earlier puts.
        tx?.abort();
        reject(error);
      }finally{
        db.close(); // Pending transactions can still complete.
      }
    };
  });
}

function checkId(id){
  if(typeof id!=='string'||!id)throw TypeError('Missing Chat media ID.');
}

// A File returned by the desktop picker may only be a link to its path.
// Read in bounded chunks before opening IndexedDB so the saved attachment
// survives a rename or deletion, even for the largest supported videos.
async function snapshot(file){
  const parts=[],chunk=4*1024*1024;
  for(let offset=0;offset<file.size;offset+=chunk){
    const bytes=await file.slice(offset,offset+chunk).arrayBuffer();
    parts.push(new Blob([bytes]));
  }
  return new File(parts,file.name,{type:file.type,lastModified:file.lastModified});
}

export async function saveFiles(threadId,items){
  checkId(threadId);
  if(!Array.isArray(items))throw TypeError('Expected Chat attachments.');
  if(!items.length)return;
  const records=items.map(({id,file})=>{
    checkId(id);
    if(!(file instanceof File))throw TypeError('Expected a Chat file.');
    return {id,file};
  });
  for(const item of records)item.file=await snapshot(item.file);
  return transact('readwrite',store=>{
    for(const {id,file} of records)store.put(file,[threadId,id]);
  });
}

export async function loadFiles(threadId,ids){
  checkId(threadId);
  if(!Array.isArray(ids))throw TypeError('Expected Chat file IDs.');
  const keys=new Set(ids);
  keys.forEach(checkId);
  if(!keys.size)return new Map();
  return transact('readonly',store=>{
    const files=new Map();
    for(const id of keys){
      const request=store.get([threadId,id]);
      request.onsuccess=()=>{
        if(request.result instanceof File)files.set(id,request.result);
      };
    }
    return files;
  });
}

export async function deleteFiles(threadId,ids){
  checkId(threadId);
  if(ids===undefined){
    // String file IDs sort before the [] key. Limit removal to this exact
    // thread regardless of whether another thread has an identical file ID.
    const range=IDBKeyRange.bound([threadId],[threadId,[]],false,true);
    return transact('readwrite',store=>{store.delete(range)});
  }
  if(!Array.isArray(ids))throw TypeError('Expected Chat file IDs.');
  const keys=new Set(ids);
  keys.forEach(checkId);
  if(!keys.size)return;
  return transact('readwrite',store=>{
    for(const id of keys)store.delete([threadId,id]);
  });
}
