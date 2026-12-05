'use strict';

// One protocol for the parent/carrier IPC channel and the worker HTTP stream.
// IPC handles are execution-local: only message values cross this boundary.
const {serialize,deserialize}=require('node:v8');
const {EventEmitter}=require('node:events');
const {ChildProcess,spawnSync}=require('node:child_process');
const MAX_MESSAGE_BYTES=1024*1024,MAX_QUEUED_BYTES=16*1024*1024;
const ipcCapabilities=new Map();
function error(code,message){return Object.assign(Error(message),{code});}
function unsupported(option){return error('ENOTSUP','Plugin process option is not supported: '+option);}
function packError(value){return {message:value.message,code:value.code,name:value.name};}
function unpackError(value){return Object.assign(Error(value.message),{code:value.code,name:value.name??'Error'});}
function requireIPC(runtime,probe){
  const key=JSON.stringify([runtime,probe]);
  if(!ipcCapabilities.has(key)){
    const result=spawnSync(runtime,[probe],{stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:6000,killSignal:'SIGKILL',maxBuffer:4096,windowsHide:true});
    ipcCapabilities.set(key,!result.error&&result.status===0&&result.stdout==='SUGAR_PLUGIN_IPC_OK');
  }
  if(!ipcCapabilities.get(key))throw unsupported('IPC (runtime native channel unavailable)');
}
function encode(value,mode='json'){
  if(value===undefined||typeof value==='function'||typeof value==='symbol')throw error('ERR_INVALID_ARG_TYPE','IPC message must be a serializable value');
  const bytes=mode==='advanced'?serialize(value):Buffer.from(JSON.stringify(value));
  if(bytes.length>MAX_MESSAGE_BYTES)throw error('ERR_IPC_MESSAGE_TOO_LARGE','Plugin IPC message exceeds 1 MiB');
  return bytes.toString('base64');
}
function decode(data,mode='json'){
  if(typeof data!=='string'||data.length>Math.ceil(MAX_MESSAGE_BYTES/3)*4)throw error('ERR_IPC_MESSAGE_TOO_LARGE','Invalid or oversized plugin IPC message');
  const bytes=Buffer.from(data,'base64');
  return mode==='advanced'?deserialize(bytes):JSON.parse(bytes.toString());
}
function descriptors(value='pipe'){
  const values=Array.isArray(value)?[...value]:[value,value,value];
  if(values.length>32)throw unsupported('stdio (at most 32 descriptors)');
  while(values.length<3)values.push(undefined);
  let ipc=-1;
  for(let i=0;i<values.length;i++){
    let mode=values[i]??(i<3?'pipe':'ignore');
    if(mode==='ipc'){
      if(i<3||ipc!==-1)throw error('ERR_IPC_ONE_PIPE','IPC requires exactly one descriptor after stderr');
      ipc=i;
    }else if(mode==='inherit'||typeof mode==='number'){
      if(i>2||!(mode==='inherit'||mode===i))throw unsupported('stdio external descriptor');
      mode='inherit';
    }else if(mode!=='pipe'&&mode!=='ignore')throw unsupported('stdio');
    values[i]=mode;
  }
  return {values,ipc};
}
function attachParent(carrier,mode){
  // Own the public IPC lifecycle instead of overriding Node's internal channel
  // callbacks. disconnect() drains acknowledged sends, then closes the carrier.
  const child=Object.create(ChildProcess.prototype);EventEmitter.call(child);
  for(const name of ['pid','stdin','stdout','stderr','stdio','spawnfile','spawnargs','exitCode','signalCode','killed','channel']){
    Object.defineProperty(child,name,{enumerable:true,get:()=>carrier[name],set:value=>{carrier[name]=value;}});
  }
  for(const name of ['kill','ref','unref'])child[name]=(...args)=>{const result=carrier[name](...args);return result===carrier?child:result;};
  const pending=new Map();let sequence=0,queued=0,connected=true,disconnecting=false,exitSeen=false,closeSeen=false;
  Object.defineProperty(child,'connected',{enumerable:true,get:()=>connected});
  function drain(){if(disconnecting&&!pending.size&&carrier.connected)carrier.disconnect();}
  function finish(id,failure){
    const item=pending.get(id);if(!item)return;
    pending.delete(id);queued-=item.bytes;
    if(item.callback)item.callback(failure??null);else if(failure)child.emit('error',failure);
    drain();
  }
  function close(){if(closeSeen)return;closeSeen=true;child.emit('close',carrier.exitCode,carrier.signalCode);}
  function maybeClose(){
    // Native Node 24 can omit close after an explicit IPC disconnect. Both
    // execution exit and every output pipe still have to finish before ours.
    setImmediate(()=>{if(exitSeen&&!carrier.connected&&carrier.stdio.slice(1).every(s=>!s||s.destroyed||s.readableEnded))close();});
  }
  for(const stream of carrier.stdio.slice(1))if(stream){stream.on('close',maybeClose);stream.on('end',maybeClose);}
  carrier.on('spawn',()=>child.emit('spawn'));
  carrier.on('error',failure=>child.emit('error',failure));
  carrier.on('exit',(...args)=>{exitSeen=true;child.emit('exit',...args);maybeClose();});
  carrier.on('close',close);
  carrier.on('disconnect',()=>{
    connected=false;
    for(const id of [...pending.keys()])finish(id,error('ERR_IPC_CHANNEL_CLOSED','Plugin IPC channel closed'));
    child.emit('disconnect');maybeClose();
  });
  carrier.on('message',frame=>{
    if(frame?.type==='ack')finish(frame.id,frame.error?unpackError(frame.error):null);
    else if(frame?.type==='message'){
      let value;try{value=decode(frame.data,mode);}catch(failure){carrier.kill('SIGKILL');child.emit('error',failure);return;}
      child.emit('message',value,undefined);
    }
    else if(frame?.type==='error')child.emit('error',unpackError(frame.error));
  });
  child.send=function(message,handle,options,callback){
    if(typeof handle==='function'){callback=handle;handle=undefined;options=undefined;}
    else if(typeof options==='function'){callback=options;options=undefined;}
    if(handle!==undefined&&handle!==null)throw unsupported('IPC sendHandle');
    if(callback!==undefined&&typeof callback!=='function')throw error('ERR_INVALID_ARG_TYPE','IPC callback must be a function');
    if(!connected){
      const failure=error('ERR_IPC_CHANNEL_CLOSED','Plugin IPC channel closed');
      process.nextTick(()=>callback?callback(failure):child.emit('error',failure));return false;
    }
    const data=encode(message,mode),bytes=Buffer.byteLength(data);
    if(queued+bytes>MAX_QUEUED_BYTES)throw error('ERR_IPC_MESSAGE_TOO_LARGE','Plugin IPC send queue exceeds 16 MiB');
    const id=++sequence;pending.set(id,{callback,bytes});queued+=bytes;
    try{return carrier.send({type:'message',id,data},failure=>{if(failure)finish(id,failure);})&&queued<65536;}
    catch(failure){finish(id,failure);return false;}
  };
  child.disconnect=function(){
    if(!connected){child.emit('error',error('ERR_IPC_DISCONNECTED','IPC channel is already disconnected'));return;}
    connected=false;disconnecting=true;drain();
  };
  return child;
}
module.exports={MAX_MESSAGE_BYTES,MAX_QUEUED_BYTES,error,unsupported,packError,unpackError,encode,decode,descriptors,attachParent,requireIPC};
