'use strict';

// One traversal for sync/async callers. All I/O goes back through the checked
// view; user filters stay local and are never serialized to a worker.
const path=require('node:path');

// Use scalar I/O both inside a project worker and across its file boundary.
// The generator shares ownership/error rules between sync and async callers.
exports.createFileCopier=({io,constants})=>{
  const fail=(code,message,source,destination)=>Object.assign(new Error(message),{code,syscall:'copyfile',path:source,dest:destination});
  const identical=(a,b)=>a.ino!==undefined&&a.ino!==0&&a.ino!==0n&&a.ino===b.ino&&a.dev===b.dev;
  function* copy(source,destination,flags=0){
    if(typeof flags!=='number')throw fail('ERR_INVALID_ARG_TYPE','Copy flags must be an integer',source,destination);
    if(!Number.isInteger(flags)||flags<0||flags>7)throw fail('ERR_OUT_OF_RANGE','Invalid copy flags',source,destination);
    if(flags&constants.COPYFILE_FICLONE_FORCE)throw fail('ENOTSUP','Forced clone is unavailable in the plugin file view',source,destination);
    let input,output,created=false,outputInfo,failed=false;
    try{
      input=yield {method:'open',args:[source,constants.O_RDONLY]};
      const info=yield {method:'fstat',args:[input]};
      if(!info.isFile())throw fail('EISDIR','Copy source is not a regular file',source,destination);
      try{
        output=yield {method:'open',args:[destination,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,Number(info.mode)&0o7777]};
        created=true;
      }catch(error){
        if(error.code!=='EEXIST'||flags&constants.COPYFILE_EXCL)throw error;
        // Do not truncate until the open descriptor's identity is checked.
        output=yield {method:'open',args:[destination,constants.O_WRONLY]};
      }
      outputInfo=yield {method:'fstat',args:[output]};
      if(identical(info,outputInfo))return;
      yield {method:'truncate',args:[output,0]};
      const buffer=Buffer.allocUnsafe(1024*1024);
      for(;;){
        const count=yield {method:'read',args:[input,buffer]};
        if(!count)break;
        for(let offset=0;offset<count;){
          const chunk=buffer.subarray(offset,count),written=yield {method:'write',args:[output,chunk]};
          if(!Number.isInteger(written)||written<=0||written>chunk.length)throw fail('EIO','File copy made no write progress',source,destination);
          offset+=written;
        }
      }
      yield {method:'chmod',args:[output,Number(info.mode)&0o7777]};
    }catch(error){
      failed=true;
      // Only remove a file this copy created, and only while that pathname
      // still identifies our descriptor. Existing destinations are retained.
      if(created&&outputInfo)try{
        const current=yield {method:'stat',args:[destination]};
        if(identical(outputInfo,current))yield {method:'unlink',args:[destination]};
      }catch{}
      throw error;
    }finally{
      let closeError;
      for(const fd of [output,input])if(fd!==undefined)try{yield {method:'close',args:[fd]};}catch(error){closeError??=error;}
      if(!failed&&closeError)throw closeError;
    }
  }
  async function copyFile(...args){
    const iterator=copy(...args);let step=iterator.next();
    while(!step.done){try{step=iterator.next(await io[step.value.method](...step.value.args));}catch(error){step=iterator.throw(error);}}
  }
  function copyFileSync(...args){
    const iterator=copy(...args);let step=iterator.next();
    while(!step.done){try{step=iterator.next(io[step.value.method+'Sync'](...step.value.args));}catch(error){step=iterator.throw(error);}}
  }
  return {copyFile,copyFileSync};
};

exports.create=({fs,filename,inWorkspace,current,sameEndpoint,endpoint,hostPath,error})=>{
  function options(value={}) {
    if(!value||typeof value!=='object'||Array.isArray(value))throw Object.assign(new TypeError('The options argument must be an object'),{code:'ERR_INVALID_ARG_TYPE'});
    const opts={recursive:false,dereference:false,force:true,errorOnExist:false,preserveTimestamps:false,verbatimSymlinks:false,mode:0,...value};
    for(const name of ['recursive','dereference','force','errorOnExist','preserveTimestamps','verbatimSymlinks'])
      if(typeof opts[name]!=='boolean')throw Object.assign(new TypeError('The '+name+' option must be a boolean'),{code:'ERR_INVALID_ARG_TYPE'});
    if(opts.filter!==undefined&&typeof opts.filter!=='function')throw Object.assign(new TypeError('The filter option must be a function'),{code:'ERR_INVALID_ARG_TYPE'});
    if(!Number.isInteger(opts.mode)||opts.mode<0||opts.mode>7)throw Object.assign(new RangeError('Invalid copy mode'),{code:'ERR_OUT_OF_RANGE'});
    return opts;
  }
  const paths=name=>inWorkspace(name)||name.startsWith('/')?path.posix:path;
  const same=(a,b)=>a.ino&&a.dev&&a.ino===b.ino&&a.dev===b.dev;
  const permissions=info=>Number(info.mode)&0o7777;
  function subdir(src,dst) {
    if(inWorkspace(src)!==inWorkspace(dst))return false;
    const relative=paths(src).relative(src,dst);
    return relative===''||relative!=='..'&&!relative.startsWith('..'+paths(src).sep)&&!paths(src).isAbsolute(relative);
  }
  function cpError(code,message,name) {return Object.assign(new Error(message),{code,path:name,syscall:'cp'});}
  function* statMaybe(name,method='lstat') {
    try{return yield {method,args:[name,{bigint:true}]};}catch(err){if(err.code==='ENOENT')return null;throw err;}
  }
  function* copy(src,dst,opts,parents,mergeExistingDirectories) {
    if(opts.filter && !(yield {filter:opts.filter,args:[src,dst]}))return;
    const method=opts.dereference?'stat':'lstat';
    const info=yield {method,args:[src,{bigint:true}]},existing=yield*statMaybe(dst,method);
    if(src===dst || existing&&same(info,existing))throw cpError('ERR_FS_CP_EINVAL','src and dest cannot be the same',dst);
    if(info.isDirectory()&&existing&&!existing.isDirectory())throw cpError('ERR_FS_CP_DIR_TO_NON_DIR','Cannot overwrite a non-directory with a directory',dst);
    if(!info.isDirectory()&&existing?.isDirectory())throw cpError('ERR_FS_CP_NON_DIR_TO_DIR','Cannot overwrite a directory with a non-directory',dst);
    if(info.isDirectory()) {
      if(!opts.recursive)throw cpError('ERR_FS_EISDIR','Source is a directory; recursive copying was not requested',src);
      if(subdir(src,dst))throw cpError('ERR_FS_CP_EINVAL','Cannot copy a directory into itself',dst);
      const real=yield {method:'realpath',args:[src]};
      if(parents.has(real))throw error('ELOOP','cp',src,'recursive symbolic link in source');
      // Detect a destination alias into the source before creating any output.
      for(let parent=paths(dst).dirname(dst);;parent=paths(parent).dirname(parent)){
        const meta=yield*statMaybe(parent,'stat');
        if(meta&&same(info,meta))throw cpError('ERR_FS_CP_EINVAL','Cannot copy a directory into itself',dst);
        if(paths(parent).dirname(parent)===parent)break;
      }
      if(existing&&!mergeExistingDirectories&&opts.errorOnExist&&!opts.force)throw cpError('ERR_FS_CP_EEXIST','Destination already exists',dst);
      if(!existing)yield {method:'mkdir',args:[dst,{recursive:true}]};
      parents.add(real);
      try {
        const names=yield {method:'readdir',args:[src]};
        for(const name of names)yield*copy(paths(src).join(src,name),paths(dst).join(dst,name),opts,parents,mergeExistingDirectories);
      } finally {parents.delete(real);}
      if(!existing)yield {method:'chmod',args:[dst,permissions(info)]};
      return;
    }
    yield {method:'mkdir',args:[paths(dst).dirname(dst),{recursive:true}]};
    if(info.isSymbolicLink()) {
      let target=yield {method:'readlink',args:[src]};
      if(!opts.verbatimSymlinks&&!paths(src).isAbsolute(target))target=paths(src).resolve(paths(src).dirname(src),target);
      if(paths(src).isAbsolute(target)&&inWorkspace(filename(target))!==inWorkspace(dst))throw error('EXDEV','cp',dst,'a symbolic link cannot cross the workspace boundary');
      if(existing){
        // Let the destination filesystem report its native EEXIST when a
        // symbolic link would replace a regular file. Never unlink that file.
        if(!existing.isSymbolicLink()){yield {method:'symlink',args:[target,dst]};return;}
        const previous=yield {method:'readlink',args:[dst]};
        const resolvedSource=paths(src).resolve(paths(src).dirname(src),target);
        const resolvedDestination=paths(dst).resolve(paths(dst).dirname(dst),previous);
        const targetInfo=yield {method:'stat',args:[src]};
        if(targetInfo.isDirectory()){
          if(subdir(resolvedSource,resolvedDestination))throw cpError('ERR_FS_CP_EINVAL','Cannot copy a symbolic link into a subdirectory of its target',dst);
          if(subdir(resolvedDestination,resolvedSource))throw cpError('ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY','Cannot overwrite a symbolic link to a parent of the source target',dst);
        }
        yield {method:'unlink',args:[dst]};
      }
      yield {method:'symlink',args:[target,dst]};return;
    }
    if(!info.isFile())throw cpError(info.isSocket()?'ERR_FS_CP_SOCKET':info.isFIFO()?'ERR_FS_CP_FIFO_PIPE':'ERR_FS_CP_UNKNOWN','Unsupported file type for copying',src);
    if(existing){
      if(!opts.force){if(opts.errorOnExist)throw cpError('ERR_FS_CP_EEXIST','Destination already exists',dst);return;}
      yield {method:'unlink',args:[dst]};
    }
    yield {method:'copyFile',args:[src,dst,opts.mode]};
    if(opts.preserveTimestamps){
      // Reading may update atime. Match the source's timestamps after the copy.
      const latest=yield {method:'stat',args:[src]};
      yield {method:'chmod',args:[dst,permissions(info)|0o200]};
      yield {method:'utimes',args:[dst,latest.atime,latest.mtime]};
    }
    yield {method:'chmod',args:[dst,permissions(info)]};
  }
  function prepare(source,destination,value,synchronous=false) {
    const src=filename(source),dst=filename(destination),opts=options(value),scope=current();
    if(opts.mode&fs.constants.COPYFILE_FICLONE_FORCE&&(inWorkspace(src)||inWorkspace(dst)))
      throw error('ENOTSUP','cp',src,'forced clone is unavailable in the plugin workspace');
    if(src==='/')throw error('ENOTSUP','cp',src,'copying the host root is not supported');
    if(!inWorkspace(src))hostPath(src,'cp');
    if(inWorkspace(dst))endpoint('cp',dst,true);else hostPath(dst,'cp');
    const guard=()=>{if(!sameEndpoint(scope,current()))throw error('EACCES','cp',src,'copy operation belongs to another workspace');};
    // Node's sync cp merges existing directories with errorOnExist; its async
    // counterpart rejects those directories when force is false.
    return {iterator:copy(src,dst,opts,new Set(),synchronous),guard};
  }
  async function cp(source,destination,value) {
    const {iterator,guard}=prepare(source,destination,value);let step=iterator.next();
    while(!step.done){
      try{guard();const op=step.value,result=op.filter?await op.filter(...op.args):await fs.promises[op.method](...op.args);guard();step=iterator.next(result);}
      catch(error){step=iterator.throw(error);}
    }
  }
  function cpSync(source,destination,value) {
    const {iterator,guard}=prepare(source,destination,value,true);let step=iterator.next();
    while(!step.done){
      try{guard();const op=step.value,result=op.filter?op.filter(...op.args):fs[op.method+'Sync'](...op.args);
        if(op.filter&&result&&typeof result.then==='function')throw Object.assign(new TypeError('A synchronous copy filter must not return a Promise'),{code:'ERR_INVALID_RETURN_VALUE'});
        guard();step=iterator.next(result);
      }catch(error){step=iterator.throw(error);}
    }
  }
  return {cp,cpSync};
};
