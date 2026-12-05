'use strict';
const native=require('node:worker_threads');
const path=require('node:path');
const {fileURLToPath}=require('node:url');
const {AsyncResource}=require('node:async_hooks');
const wire=require('./plugin-worker-channel.cjs');
exports.create=({current,transport,globalEndpoint,home,pluginRoots,resolveEntry})=>{
  const live=new Set();
  class Worker extends native.Worker {
    #cleanup;
    constructor(filename,options={}){
      if(options.env===native.SHARE_ENV)throw Object.assign(Error('Plugin Workers cannot share the DSH host environment; pass an explicit env object'),{code:'ENOTSUP'});
      const env=Object.fromEntries(Object.entries(options.env??process.env).filter(([key])=>!/^(SUGAR_|SUCRUNE_|DSH_|NODE_OPTIONS)/.test(key)));
      // Loading modules from a remote filesystem needs a module resolver, not
      // just fs interception. Never accidentally load the host's /workspace.
      if(!options.eval && !(filename instanceof URL && filename.protocol==='data:')){
        const entry=filename instanceof URL?fileURLToPath(filename):filename;
        if(typeof entry==='string' && (!path.isAbsolute(entry)||/^\/workspace(?:\/|$)/.test(path.posix.normalize(entry))))
          throw Object.assign(Error('Plugin Worker entry must be an absolute plugin file or file URL; use eval/data URLs for generated code'),{code:'ENOTSUP'});
        if(typeof entry==='string'){
          try{
            const resolved=resolveEntry(entry);
            if(typeof resolved==='string'&&/^\/workspace(?:\/|$)/.test(resolved))
              throw Object.assign(Error('Plugin Worker entry cannot resolve to the remote workspace'),{code:'ENOTSUP'});
          }catch(error){if(error.code!=='ENOENT'&&error.code!=='ENOTDIR')throw error;}
        }
      }
      const {port1,port2}=new native.MessageChannel();
      const run=AsyncResource.bind(fn=>fn());
      const handles=new Map(),requests=new Set(),pending=new Set();let stopped=false,cleanupPromise;
      const closeHandle=async record=>{try{await transport.request(record.ep,{method:record.method,args:[],handle:record.handle,writable:false});}catch{/* Worker/env shutdown may have already released it. */}};
      async function dispatch({method,args,reply,state}){
        const abort=new AbortController();requests.add(abort);
        let resource,referenced=args[2]?.ref!==false;
        reply.on('message',value=>{
          if(value==='cancel')abort.abort();
          else if(value?.type==='ref'&&typeof value.value==='boolean'){
            referenced=value.value;if(resource)resource[referenced?'ref':'unref']();
          }
        });
        reply.on('close',()=>abort.abort());
        let opened;
        try{
          if(stopped)throw Object.assign(Error('Plugin Worker has stopped'),{code:'ERR_WORKER_NOT_RUNNING'});
          let value;
          if(method==='current')value=current();
          else if(method==='global')value=globalEndpoint?.();
          else if(method==='request'){
            const [requested,operation,requestOptions]=args,ep=current();
            if(!ep||ep.id!==requested.id||ep.envId!==requested.envId)throw Object.assign(Error('Worker filesystem context no longer exists'),{code:'EACCES'});
            // An allocating response transfers ownership. Canceling its HTTP
            // delivery could lose the handle after the server already sent it.
            // Receive it first, then reclaim it below if the Worker has stopped.
            const allocating=['open','opendir','readFileStart'].includes(operation.method)&&operation.handle===undefined;
            value=await transport.request(ep,{...operation,writable:ep.writable!==false},{...requestOptions,signal:allocating?undefined:abort.signal,
              onResource:value=>{resource=value;resource[referenced?'ref':'unref']();}});
            if(allocating&&value?.handle){
              opened={ep,handle:value.handle,method:operation.method==='opendir'?'closeDir':'close'};handles.set(value.handle,opened);
            }
            if(['close','closeDir'].includes(operation.method))handles.delete(operation.handle);
          }else throw Object.assign(Error('Invalid Worker authorization request'),{code:'EINVAL'});
          if(stopped||abort.signal.aborted){if(opened){handles.delete(opened.handle);await closeHandle(opened);}return;}
          wire.reply(reply,state,{value});
        }catch(error){if(!stopped&&!abort.signal.aborted)wire.reply(reply,state,{error:wire.failure(error)});}
        finally{requests.delete(abort);reply.close();}
      }
      try{
        super(filename,{...options,env,execArgv:['--require',path.join(__dirname,'plugin-worker-bootstrap.cjs'),...(options.execArgv||process.execArgv)],
          workerData:{sugarPluginWorker:1,port:port2,data:options.workerData,home,pluginRoots},transferList:[port2,...(options.transferList||[])]});
      }catch(error){port1.close();port2.close();throw error;}
      // The listener is bound to the creator's ALS scope, so permission changes
      // are resolved at operation time rather than cloned forever at creation.
      port1.on('message',packet=>{
        if(!packet||!(packet.reply instanceof native.MessagePort)||!(packet.state instanceof Int32Array)||!(packet.state.buffer instanceof SharedArrayBuffer)||packet.state.length!==1||!Array.isArray(packet.args)||typeof packet.method!=='string'){
          if(packet?.reply instanceof native.MessagePort)packet.reply.close();return;
        }
        const task=run(()=>dispatch(packet));pending.add(task);task.then(()=>pending.delete(task),()=>pending.delete(task));
      }).unref();
      this.#cleanup=()=>{
        if(cleanupPromise)return cleanupPromise;
        stopped=true;port1.close();for(const req of requests)req.abort();
        const closing=[...handles.values()].map(closeHandle);handles.clear();
        cleanupPromise=Promise.allSettled([...pending,...closing]).then(()=>{live.delete(this);});return cleanupPromise;
      };
      this.once('exit',()=>{void this.#cleanup();});live.add(this);
    }
    async terminate(){const exited=super.terminate();await this.#cleanup();return exited;}
  }
  return {view:{...native,Worker},close:()=>Promise.all([...live].map(worker=>worker.terminate()))};
};
