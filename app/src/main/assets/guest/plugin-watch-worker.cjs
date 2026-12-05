'use strict';

// Reuse the worker's checked path view. No timer, watch handle, or background
// scan exists until a subscriber asks for one snapshot.
const path=require('node:path');
const {serialize}=require('node:v8');

exports.create=({fs,fsp=fs.promises,locate,locateSync,virtual,contained,containedSync,MAX_BYTES})=>{
  const kind=info=>info.isDirectory()?'directory':info.isFile()?'file':info.isSymbolicLink()?'symlink':'other';
  const stats=info=>({...info,$type:'Stats',kind:kind(info)});
  const fingerprint=info=>['dev','ino','mode','nlink','size','mtimeNs','ctimeNs','mtimeMs','ctimeMs']
    .map(name=>String(info[name]??'')).join(':');
  function zero(bigint){
    const result={$type:'Stats',kind:'unknown'};
    for(const name of ['dev','ino','mode','nlink','uid','gid','rdev','size','blksize','blocks','atimeMs','mtimeMs','ctimeMs','birthtimeMs'])result[name]=bigint?0n:0;
    for(const name of ['atime','mtime','ctime','birthtime']){result[name]=new Date(0);if(bigint)result[name+'Ns']=0n;}
    return result;
  }
  // One traversal serves remote asynchronous scans and a local host fallback.
  // Keeping the checks here avoids a second, less strict recursive scanner.
  function* scan(name,options={}){
    if(!options||typeof options!=='object'||Array.isArray(options))throw Object.assign(Error('Invalid watch snapshot options'),{code:'EINVAL'});
    let location,info;
    try{location=yield {method:'locate',args:[name]};info=yield {method:'stat',args:[location,{bigint:!!options.bigint}]};}
    catch(error){if(options.statOnly&&error.code==='ENOENT')return {missing:true,kind:'missing',fingerprint:'missing',stat:zero(!!options.bigint),entries:[]};throw error;}
    const result={missing:false,kind:kind(info),fingerprint:fingerprint(info),stat:stats(info),entries:[]};
    if(!options.statOnly&&info.isDirectory()){
      let bytes=512;
      function* walk(directory,prefix,depth=0){
        if(depth>64)throw Object.assign(Error('Plugin watch tree exceeds 64 directory levels'),{code:'EFBIG'});
        // A directory may have been replaced with a link since its parent scan.
        yield {method:'contained',args:[directory]};
        const entries=yield {method:'readdir',args:[directory,{withFileTypes:true}]};
        for(const entry of entries){
          if(result.entries.length>=16384)throw Object.assign(Error('Plugin watch tree exceeds 16384 entries'),{code:'EFBIG'});
          const relative=prefix?prefix+'/'+entry.name:entry.name;
          bytes+=Buffer.byteLength(relative)+192;
          if(bytes>MAX_BYTES-4096)throw Object.assign(Error('Plugin watch snapshot exceeds its byte limit'),{code:'EFBIG'});
          // Observe the link inode, not its target. Replacement of a same-name
          // link must change the snapshot even when both targets are directories.
          if(entry.isSymbolicLink()){
            yield {method:'contained',args:[directory]};
            let link;
            try{link=yield {method:'lstat',args:[path.join(directory,entry.name),{bigint:true}]};}
            catch(error){if(error.code==='ENOENT')continue;throw error;}
            if(link.isSymbolicLink()){result.entries.push({name:relative,kind:'symlink',fingerprint:fingerprint(link)});continue;}
          }
          let child,childInfo;
          try{child=yield {method:'locate',args:[virtual(path.join(directory,entry.name))]};childInfo=yield {method:'lstat',args:[child,{bigint:true}]};}
          catch(error){if(error.code==='ENOENT')continue;throw error;}
          result.entries.push({name:relative,kind:kind(childInfo),fingerprint:fingerprint(childInfo)});
          if(options.recursive&&childInfo.isDirectory())yield*walk(child,relative,depth+1);
        }
      }
      yield*walk(location,'');result.entries.sort((a,b)=>a.name.localeCompare(b.name));
    }
    if(serialize(result).byteLength>MAX_BYTES-4096)throw Object.assign(Error('Plugin watch snapshot exceeds its byte limit'),{code:'EFBIG'});
    return result;
  }
  async function snapshot(name,options){
    const iterator=scan(name,options);let step=iterator.next();
    while(!step.done){
      try{const {method,args}=step.value,fn=method==='locate'?locate:method==='contained'?contained:fsp[method];step=iterator.next(await fn(...args));}
      catch(error){step=iterator.throw(error);}
    }
    return step.value;
  }
  function snapshotSync(name,options){
    if(!locateSync||!containedSync)throw Object.assign(Error('Synchronous snapshots are unavailable for this path view'),{code:'ENOTSUP'});
    const iterator=scan(name,options);let step=iterator.next();
    while(!step.done){
      try{const {method,args}=step.value,fn=method==='locate'?locateSync:method==='contained'?containedSync:fs[method+'Sync'];step=iterator.next(fn(...args));}
      catch(error){step=iterator.throw(error);}
    }
    return step.value;
  }
  return {snapshot,snapshotSync};
};
