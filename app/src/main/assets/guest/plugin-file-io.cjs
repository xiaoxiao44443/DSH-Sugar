'use strict';

// Whole-file APIs retain Node's result shape; only the wire operations are
// bounded. Keep signals and iterable producers in the caller's async scope.
const CHUNK_BYTES = 1024 * 1024;
function abortError(signal) {
  return Object.assign(new Error('The operation was aborted', {cause:signal.reason}),
    {name:'AbortError',code:'ABORT_ERR'});
}
function checkSignal(signal) {
  if (signal !== undefined && (typeof signal?.aborted !== 'boolean' || typeof signal.addEventListener !== 'function'))
    throw Object.assign(new TypeError('The signal option must be an AbortSignal'),{code:'ERR_INVALID_ARG_TYPE'});
  if (signal?.aborted) throw abortError(signal);
}
function options(value, writing, append, synchronous) {
  if (value == null) value = {};
  if (typeof value === 'string') value = {encoding:value};
  if (typeof value !== 'object' || Array.isArray(value))
    throw Object.assign(new TypeError('The options argument must be a string or object'),{code:'ERR_INVALID_ARG_TYPE'});
  const result={...value,encoding:value.encoding ?? (writing?'utf8':null),flag:value.flag ?? (writing?(append?'a':'w'):'r'),mode:value.mode ?? 0o666};
  if (result.encoding !== null && !Buffer.isEncoding(result.encoding))
    throw Object.assign(new TypeError('Invalid encoding: '+result.encoding),{code:'ERR_INVALID_ARG_VALUE'});
  if (value.flush !== undefined && typeof value.flush !== 'boolean')
    throw Object.assign(new TypeError('The flush option must be a boolean'),{code:'ERR_INVALID_ARG_TYPE'});
  if (synchronous) delete result.signal;
  else checkSignal(result.signal);
  return result;
}
function bytes(value, encoding) {
  if (typeof value === 'string') return Buffer.from(value,encoding ?? 'utf8');
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer,value.byteOffset,value.byteLength);
  throw Object.assign(new TypeError('The data argument must be a string, Buffer, TypedArray, DataView, or iterable'),{code:'ERR_INVALID_ARG_TYPE'});
}
function producer(data, encoding, synchronous) {
  if (typeof data==='string' || ArrayBuffer.isView(data)) return [bytes(data,encoding)];
  if (!synchronous && data && (typeof data[Symbol.asyncIterator]==='function'||typeof data[Symbol.iterator]==='function')) return data;
  return [bytes(data,encoding)];
}
function cancellable(value,signal) {
  if(!signal)return Promise.resolve(value);
  checkSignal(signal);
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(abortError(signal));
    signal.addEventListener('abort',abort,{once:true});
    Promise.resolve(value).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
    if(signal.aborted)abort();
  });
}
exports.create = ({open,openSync,readStart,readStartSync,writeFileOnce,writeFileOnceSync,read,readSync,write,writeSync,close,closeSync,sync,syncSync}) => {
  async function using(target,opts,fn,start) {
    let fd,failed=false;
    const owned=typeof target!=='number';
    try {
      checkSignal(opts.signal);
      // Receive ownership before honoring cancellation, so an allocated remote
      // descriptor cannot be lost between response delivery and decoding.
      const initial=owned&&start?await start(target,opts):undefined;
      fd=initial?initial.fd:owned?await open(target,opts.flag,opts.mode):target;
      checkSignal(opts.signal);
      return await fn(fd,initial?.buffer);
    } catch (error) {
      failed=true;
      if(opts.signal?.aborted) throw abortError(opts.signal);
      throw error;
    } finally {
      if(owned && fd!==undefined)try{await close(fd);}catch(error){if(!failed)throw error;}
    }
  }
  function usingSync(target,opts,fn,start) {
    const owned=typeof target!=='number';let fd,failed=false;
    try{const initial=owned&&start?start(target,opts):undefined;fd=initial?initial.fd:owned?openSync(target,opts.flag,opts.mode):target;return fn(fd,initial?.buffer);}
    catch(error){failed=true;throw error;}
    finally{if(owned&&fd!==undefined)try{closeSync(fd);}catch(error){if(!failed)throw error;}}
  }
  async function readFile(target,value) {
    const opts=options(value,false,false,false);
    return using(target,opts,async(fd,initial)=>{
      const parts=initial?[initial]:[];let length=initial?.length??0;
      while(fd!==undefined){
        checkSignal(opts.signal);
        const buffer=Buffer.allocUnsafe(CHUNK_BYTES),count=await read(fd,buffer,opts.signal);
        checkSignal(opts.signal);
        if(!count)break;
        parts.push(buffer.subarray(0,count));length+=count;
      }
      const result=parts.length===1?parts[0]:Buffer.concat(parts,length);
      return opts.encoding===null?result:result.toString(opts.encoding);
    },readStart);
  }
  function readFileSync(target,value) {
    const opts=options(value,false,false,true);
    return usingSync(target,opts,(fd,initial)=>{
      const parts=initial?[initial]:[];let length=initial?.length??0;
      while(fd!==undefined){const buffer=Buffer.allocUnsafe(CHUNK_BYTES),count=readSync(fd,buffer);if(!count)break;parts.push(buffer.subarray(0,count));length+=count;}
      const result=parts.length===1?parts[0]:Buffer.concat(parts,length);return opts.encoding===null?result:result.toString(opts.encoding);
    },readStartSync);
  }
  async function writeFile(target,data,value,append=false) {
    const opts=options(value,true,append,false),input=producer(data,opts.encoding,false);
    if(typeof target!=='number'&&Array.isArray(input)&&input.length===1&&Buffer.isBuffer(input[0])&&input[0].length<=CHUNK_BYTES){
      try{checkSignal(opts.signal);await writeFileOnce(append?'appendFile':'writeFile',target,input[0],opts);checkSignal(opts.signal);return;}
      catch(error){checkSignal(opts.signal);throw error;}
    }
    return using(target,opts,async fd=>{
      const iterator=input[Symbol.asyncIterator]?.()??input[Symbol.iterator]();let ended=false;
      try {
        for(;;){
          checkSignal(opts.signal);const item=await cancellable(iterator.next(),opts.signal);
          if(item.done){ended=true;break;}
          const buffer=bytes(item.value,opts.encoding);
          for(let offset=0;offset<buffer.length;){
            checkSignal(opts.signal);
            const chunk=buffer.subarray(offset,Math.min(buffer.length,offset+CHUNK_BYTES));
            const count=await write(fd,chunk,opts.signal);
            checkSignal(opts.signal);
            if(!Number.isInteger(count)||count<=0||count>chunk.length)throw Object.assign(new Error('File write made no progress'),{code:'EIO'});
            offset+=count;
          }
        }
      } finally {
        if(!ended&&iterator.return){
          const cleanup=iterator.return();
          if(opts.signal?.aborted)void Promise.resolve(cleanup).catch(()=>{});else await cleanup;
        }
      }
      checkSignal(opts.signal);if(opts.flush)await sync(fd);
    });
  }
  function writeFileSync(target,data,value,append=false) {
    const opts=options(value,true,append,true),input=producer(data,opts.encoding,true);
    if(typeof target!=='number'&&input[0].length<=CHUNK_BYTES)return writeFileOnceSync(append?'appendFile':'writeFile',target,input[0],opts);
    return usingSync(target,opts,fd=>{
      for(const item of input){const buffer=bytes(item,opts.encoding);for(let offset=0;offset<buffer.length;){
        const chunk=buffer.subarray(offset,Math.min(buffer.length,offset+CHUNK_BYTES)),count=writeSync(fd,chunk);
        if(!Number.isInteger(count)||count<=0||count>chunk.length)throw Object.assign(new Error('File write made no progress'),{code:'EIO'});
        offset+=count;
      }}
      if(opts.flush)syncSync(fd);
    });
  }
  return {readFile,readFileSync,writeFile,writeFileSync,
    appendFile:(target,data,opts)=>writeFile(target,data,opts,true),
    appendFileSync:(target,data,opts)=>writeFileSync(target,data,opts,true)};
};
exports.checkSignal=checkSignal;
