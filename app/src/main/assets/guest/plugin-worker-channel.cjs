'use strict';
// Private authorization channel. User messages/transfer lists use Node's own
// Worker channel and never share framing with filesystem or policy requests.
const {MessageChannel,receiveMessageOnPort}=require('node:worker_threads');
const {serialize,deserialize}=require('node:v8');
const TIMEOUT=35000;
const aborted=signal=>Object.assign(new Error('The operation was aborted',{cause:signal?.reason}),{name:'AbortError',code:'ABORT_ERR'});
const failure=error=>({message:String(error?.message||error),code:error?.code||'EIO',syscall:error?.syscall,path:error?.path,dest:error?.dest});
const unpack=bytes=>{const result=deserialize(bytes);if(result.error)throw Object.assign(Error(result.error.message),result.error);return result.value;};
exports.failure=failure;
exports.reply=(port,state,value)=>{try{port.postMessage(serialize(value));}finally{Atomics.store(state,0,1);Atomics.notify(state,0);}};
exports.create=port=>{
  function packet(method,args){
    const {port1,port2}=new MessageChannel(),state=new Int32Array(new SharedArrayBuffer(4));
    try{port.postMessage({method,args,reply:port2,state},[port2]);}catch(error){port1.close();port2.close();throw error;}
    return {reply:port1,state};
  }
  function sync(method,...args){
    const {reply,state}=packet(method,args),deadline=Date.now()+TIMEOUT;
    try{
      for(;;){
        const result=receiveMessageOnPort(reply);if(result)return unpack(result.message);
        const left=deadline-Date.now();if(left<=0)throw Object.assign(Error('Plugin Worker authorization timed out; keep the parent event loop responsive'),{code:'ETIMEDOUT'});
        Atomics.wait(state,0,0,Math.min(left,50));
        // Notification is published after the packet. Reset only after checking
        // again, so unusual delivery ordering cannot turn this into a busy loop.
        if(Atomics.load(state,0)){const delivered=receiveMessageOnPort(reply);if(delivered)return unpack(delivered.message);Atomics.store(state,0,0);}
      }
    }finally{reply.close();}
  }
  function asyncCall(method,args,options={}){
    const {signal}=options;if(signal?.aborted)return Promise.reject(aborted(signal));
    return new Promise((resolve,reject)=>{
      const {reply}=packet(method,args);let done=false;
      const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);reply.close();error?reject(error):resolve(value);};
      const cancel=()=>{try{reply.postMessage('cancel');}catch{/* Peer may already be gone. */}};
      const abort=()=>{cancel();finish(aborted(signal));};
      const timer=setTimeout(()=>{cancel();finish(Object.assign(Error('Plugin Worker request timed out'),{code:'ETIMEDOUT'}));},TIMEOUT);
      reply.once('message',bytes=>{try{finish(null,unpack(bytes));}catch(error){finish(error);}});
      reply.once('close',()=>finish(Object.assign(Error('Plugin Worker authorization channel closed'),{code:'ERR_WORKER_NOT_RUNNING'})));
      signal?.addEventListener('abort',abort,{once:true});
      // Adding the first message listener refs a MessagePort. Apply the desired
      // lifetime afterwards, including resources reported to watch.unref().
      if(options.ref===false){reply.unref();timer.unref();}
      const setRef=referenced=>{
        if(done)return;
        if(referenced){reply.ref();timer.ref();}else{reply.unref();timer.unref();}
        try{reply.postMessage({type:'ref',value:referenced});}catch{/* Completion may have closed the peer. */}
      };
      try{options.onResource?.({ref(){setRef(true);},unref(){setRef(false);}});}
      catch(error){cancel();finish(error);}
      if(signal?.aborted)abort();
    });
  }
  return {sync,asyncCall};
};
