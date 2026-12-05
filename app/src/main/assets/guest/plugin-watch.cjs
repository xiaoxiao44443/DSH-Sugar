'use strict';

// Sucrune's file view has no inotify stream. Match its existing passive project
// watches with bounded, subscriber-owned snapshots; loading this module does no
// I/O and creates no timer. Native host paths keep native watcher behavior.
const path=require('node:path');
const {EventEmitter}=require('node:events');
const {AsyncResource}=require('node:async_hooks');

exports.create=({fs,current,filename,inWorkspace,hostPath,endpoint,sameEndpoint,remote,remoteSync,restore,error})=>{
  const fileWatches=[],nativeFileWatches=[],subscriptions=new Set();
  let hostSnapshots,disposed=false;
  const unavailable=error=>['ENOSYS','ENOTSUP','ERR_FEATURE_UNAVAILABLE_ON_PLATFORM'].includes(error?.code);
  const invalid=(message,code='ERR_INVALID_ARG_TYPE')=>Object.assign(new TypeError(message),{code});
  const aborted=signal=>Object.assign(new Error('The operation was aborted',{cause:signal?.reason}),{name:'AbortError',code:'ABORT_ERR'});
  function options(value,statOnly=false){
    if(value==null)value={};
    if(typeof value==='string'&&!statOnly)value={encoding:value};
    if(typeof value!=='object'||Array.isArray(value))throw invalid('Watch options must be an object');
    const result={...value};
    for(const name of ['persistent','recursive','bigint'])if(result[name]!==undefined&&typeof result[name]!=='boolean')throw invalid(name+' must be a boolean');
    if(result.signal!==undefined&&!(result.signal instanceof AbortSignal))throw invalid('signal must be an AbortSignal');
    result.encoding??='utf8';
    if(result.encoding!=='buffer'&&(typeof result.encoding!=='string'||!Buffer.isEncoding(result.encoding)))throw invalid('Invalid watch encoding','ERR_INVALID_ARG_VALUE');
    result.interval=statOnly?(result.interval??5007):1500;
    if(typeof result.interval!=='number'||!Number.isInteger(result.interval)||result.interval<0||result.interval>0x7fffffff)throw invalid('Invalid watch interval','ERR_OUT_OF_RANGE');
    result.interval=Math.max(1,result.interval);
    return result;
  }
  function location(value,method){
    if(disposed)throw error('EBADF',method,undefined,'plugin file view is closed');
    const name=filename(value);
    if(inWorkspace(name))return {name,ep:endpoint(method,name,false)};
    if(name==='/')throw error('ENOTSUP',method,name,'monitoring the host root is not supported');
    return {name:hostPath(name,method)};
  }
  function checkScope(ep,method,name){
    if(ep&&!sameEndpoint(ep,current()))throw error('EACCES',method,name,'watch belongs to another workspace');
  }
  function localSnapshots(){
    if(!hostSnapshots){
      const checked=value=>hostPath(filename(value),'watch');
      hostSnapshots=require('./plugin-watch-worker.cjs').create({fs,locate:checked,locateSync:checked,
        virtual:value=>value,contained:checked,containedSync:checked,MAX_BYTES:32*1024*1024});
    }
    return hostSnapshots;
  }
  function ownNative(watcher){
    const stop=()=>watcher.close();subscriptions.add(stop);
    watcher.once('close',()=>subscriptions.delete(stop));return watcher;
  }
  function nativeWatchFile(name,opts,listener){
    const bound=AsyncResource.bind(listener),watcher=fs.watchFile(name,opts,bound);
    const record={name,listener,stop(){
      fs.unwatchFile(name,bound);subscriptions.delete(record.stop);
      const index=nativeFileWatches.indexOf(record);if(index>=0)nativeFileWatches.splice(index,1);
    }};
    nativeFileWatches.push(record);subscriptions.add(record.stop);return watcher;
  }
  class Watcher extends EventEmitter {
    #ep;#name;#options;#statOnly;#prior;#closed=false;#timer;#controller;#resource;#abort;#ref;#dispose;
    constructor(place,opts,statOnly){
      super();this.#ep=place.ep;this.#name=place.name;this.#options=opts;this.#statOnly=statOnly;this.#ref=opts.persistent!==false;
      if(opts.signal?.aborted){queueMicrotask(()=>this.#stop());return;}
      this.#prior=this.#ep?remoteSync(this.#ep,'watchSnapshot',[this.#name,this.#snapshotOptions()],false)
        :localSnapshots().snapshotSync(this.#name,this.#snapshotOptions());
      this.#dispose=()=>this.#stop();subscriptions.add(this.#dispose);
      this.#abort=()=>this.#stop();opts.signal?.addEventListener('abort',this.#abort,{once:true});
      if(opts.signal?.aborted){this.#stop();return;}
      if(statOnly&&this.#prior.missing)queueMicrotask(()=>{if(!this.#closed)this.emit('change',restore(this.#prior.stat),restore(this.#prior.stat));});
      this.#schedule();
    }
    #snapshotOptions(){return {statOnly:this.#statOnly,recursive:!!this.#options.recursive,bigint:!!this.#options.bigint};}
    #check(){checkScope(this.#ep,this.#statOnly?'watchFile':'watch',this.#name);}
    #listen(type,listener,once,prepend){
      this.#check();if(typeof listener!=='function')throw invalid('The listener must be a function');
      // Each registration keeps its own full async context, including a
      // read-only caller that shares the same workspace's watcher object.
      const bound=AsyncResource.bind(listener),self=this;
      const wrapped=once?function(...args){EventEmitter.prototype.removeListener.call(self,type,wrapped);return bound.apply(this,args);}:bound;
      wrapped.listener=listener;
      EventEmitter.prototype[prepend?'prependListener':'on'].call(this,type,wrapped);return this;
    }
    on(type,listener){return this.#listen(type,listener,false,false);}
    addListener(type,listener){return this.on(type,listener);}
    once(type,listener){return this.#listen(type,listener,true,false);}
    prependListener(type,listener){return this.#listen(type,listener,false,true);}
    prependOnceListener(type,listener){return this.#listen(type,listener,true,true);}
    removeListener(type,listener){this.#check();return super.removeListener(type,listener);}
    off(type,listener){return this.removeListener(type,listener);}
    removeAllListeners(type){this.#check();return arguments.length?super.removeAllListeners(type):super.removeAllListeners();}
    #schedule(){
      if(this.#closed)return;
      this.#timer=setTimeout(()=>void this.#poll(),this.#options.interval);
      if(!this.#ref)this.#timer.unref();
    }
    async #poll(){
      if(this.#closed)return;
      this.#controller=new AbortController();let next;
      try{
        next=this.#ep?await remote(this.#ep,'watchSnapshot',[this.#name,this.#snapshotOptions()],false,undefined,
          {signal:this.#controller.signal,passive:true,ref:this.#ref,onResource:value=>{this.#resource=value;if(!this.#ref)value.unref();}})
          :await localSnapshots().snapshot(this.#name,this.#snapshotOptions());
      }catch(failure){
        if(this.#closed)return;
        // A failed scan is not an empty directory: never turn transport,
        // permission, or size-limit errors into spurious deletion events.
        this.#stop();this.emit('error',failure);return;
      }finally{this.#controller=undefined;this.#resource=undefined;}
      if(this.#closed)return;
      const previous=this.#prior;this.#prior=next;
      if(this.#statOnly){if(previous.fingerprint!==next.fingerprint)this.emit('change',restore(next.stat),restore(previous.stat));}
      else this.#changes(previous,next);
      this.#schedule();
    }
    #changes(previous,next){
      const encode=name=>this.#options.encoding==='buffer'?Buffer.from(name):Buffer.from(name).toString(this.#options.encoding);
      const event=(type,name)=>{if(!this.#closed)this.emit('change',type,encode(name));};
      if(previous.kind!=='directory'||next.kind!=='directory'){
        if(previous.fingerprint!==next.fingerprint)event(previous.kind===next.kind?'change':'rename',path.posix.basename(this.#name));
        return;
      }
      const before=new Map(previous.entries.map(entry=>[entry.name,entry])),after=new Map(next.entries.map(entry=>[entry.name,entry]));
      let emitted=false;
      for(const [name,old]of before){const value=after.get(name);if(!value||value.kind!==old.kind){event('rename',name);emitted=true;}else if(value.fingerprint!==old.fingerprint){event('change',name);emitted=true;}}
      for(const name of after.keys())if(!before.has(name)){event('rename',name);emitted=true;}
      if(!emitted&&previous.fingerprint!==next.fingerprint)event('change',path.posix.basename(this.#name));
    }
    #stop(){
      if(this.#closed)return;this.#closed=true;clearTimeout(this.#timer);this.#controller?.abort();
      subscriptions.delete(this.#dispose);
      this.#options.signal?.removeEventListener('abort',this.#abort);
      const index=fileWatches.findIndex(entry=>entry.watcher===this);if(index>=0)fileWatches.splice(index,1);
      queueMicrotask(()=>this.emit('close'));
    }
    close(){this.#check();this.#stop();}
    stop(){return this.close();}
    ref(){this.#check();this.#ref=true;this.#timer?.ref();this.#resource?.ref();return this;}
    unref(){this.#check();this.#ref=false;this.#timer?.unref();this.#resource?.unref();return this;}
    hasRef(){return !this.#closed&&this.#ref;}
    [Symbol.dispose](){this.close();}
  }
  function watch(value,opts,listener){
    if(typeof opts==='function'){listener=opts;opts=undefined;}
    if(listener!==undefined&&typeof listener!=='function')throw invalid('The listener must be a function');
    const normalized=options(opts),place=location(value,'watch');
    if(!place.ep){try{return ownNative(fs.watch(place.name,opts,listener));}catch(failure){if(!unavailable(failure))throw failure;}}
    const watcher=new Watcher(place,normalized,false);if(listener)watcher.on('change',listener);return watcher;
  }
  function watchFile(value,opts,listener){
    if(typeof opts==='function'){listener=opts;opts=undefined;}
    if(typeof listener!=='function')throw invalid('The listener must be a function');
    const normalized=options(opts,true),place=location(value,'watchFile');
    if(!place.ep){try{return nativeWatchFile(place.name,opts,listener);}catch(failure){if(!unavailable(failure))throw failure;}}
    let entry=fileWatches.find(record=>record.name===place.name&&sameEndpoint(record.ep,place.ep));
    if(!entry){entry={...place,watcher:new Watcher(place,normalized,true)};fileWatches.push(entry);}
    entry.watcher.on('change',listener);return entry.watcher;
  }
  function unwatchFile(value,listener){
    if(listener!==undefined&&typeof listener!=='function')throw invalid('The listener must be a function');
    const place=location(value,'unwatchFile');
    const entry=fileWatches.find(record=>record.name===place.name&&sameEndpoint(record.ep,place.ep));
    if(!entry){
      if(!place.ep){
        const matches=nativeFileWatches.filter(record=>record.name===place.name&&(!listener||record.listener===listener));
        if(listener){if(matches.length)matches.at(-1).stop();else fs.unwatchFile(place.name,listener);}
        else {for(const record of matches)record.stop();}
      }
      return;
    }
    if(listener)entry.watcher.removeListener('change',listener);else entry.watcher.removeAllListeners('change');
    if(!entry.watcher.listenerCount('change'))entry.watcher.close();
  }
  function promisesWatch(value,opts){
    let place,watcher,signal,abort,initialized=false,ended=false,failure;
    const queue=[],waiting=[];
    const flush=()=>{
      while(waiting.length&&(failure||queue.length||ended)){
        const next=waiting.shift();
        if(failure)next.reject(failure);else if(queue.length)next.resolve({value:queue.shift(),done:false});else next.resolve({value:undefined,done:true});
      }
    };
    const stop=()=>{ended=true;queue.length=0;signal?.removeEventListener('abort',abort);watcher?.close();flush();};
    function start(){
      if(initialized||ended)return;initialized=true;
      const normalized=options(opts);place=location(value,'watch');
      signal=normalized.signal;if(signal?.aborted)throw aborted(signal);
      const maxQueue=normalized.maxQueue??2048,overflow=normalized.overflow??'ignore';
      if(!Number.isInteger(maxQueue)||maxQueue<1)throw invalid('Invalid watch queue limit','ERR_OUT_OF_RANGE');
      if(!['ignore','throw'].includes(overflow))throw invalid('Invalid watch overflow policy','ERR_INVALID_ARG_VALUE');
      watcher=watch(value,normalized);
      watcher.on('change',(eventType,name)=>{
        if(queue.length>=maxQueue){if(overflow==='throw'){failure=error('ERR_FS_WATCH_QUEUE_OVERFLOW','watch',place.name);stop();}return;}
        queue.push({eventType,filename:name});flush();
      });
      watcher.on('error',value=>{failure=value;stop();});
      watcher.on('close',()=>{ended=true;signal?.removeEventListener('abort',abort);flush();});
      // Watcher has its own context-independent abort listener. Here only settle
      // iterator consumers, since the caller may abort from another async scope.
      abort=()=>{failure=aborted(signal);ended=true;queue.length=0;flush();};
      signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    }
    return {
      [Symbol.asyncIterator](){return this;},
      next(){
        try{start();}
        catch(error){failure=error;ended=true;}
        try{if(place?.ep)checkScope(place.ep,'watch',place.name);}
        catch(error){return Promise.reject(error);}
        return new Promise((resolve,reject)=>{waiting.push({resolve,reject});flush();});
      },
      async return(){if(place?.ep)checkScope(place.ep,'watch',place.name);stop();return {value:undefined,done:true};},
      async throw(error){if(place?.ep)checkScope(place.ep,'watch',place.name);failure=error;stop();throw error;},
      async [Symbol.asyncDispose](){await this.return();},
    };
  }
  return {watch,watchFile,unwatchFile,promisesWatch,close(){disposed=true;for(const stop of subscriptions)stop();}};
};
