'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {AsyncLocalStorage}=require('node:async_hooks');
const {EventEmitter,getEventListeners}=require('node:events');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {spawnSync}=require('node:child_process');
const assets=process.env.SUGAR_PLUGIN_TEST_ASSETS||path.resolve(__dirname,'../app/src/main/assets/guest');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

if(!isMainThread){
  const {createBackend}=require(path.join(workerData.assets,'plugin-files-worker.cjs'));
  const backends=Object.fromEntries(['a','b'].map(id=>[id,createBackend({root:path.join(workerData.fixture,id)})]));
  let calls=0,passive=0;
  const server=require('node:http').createServer((req,res)=>{
    if(req.url==='/hold'){req.resume();return;}
    const backend=backends[req.headers.authorization?.replace('Bearer ','')];
    if(!backend){res.writeHead(401).end();return;}
    calls++;if(req.headers['x-sugar-watch']==='1')passive++;void backend.handle(req,res);
  });
  server.listen(0,'127.0.0.1',()=>parentPort.postMessage({url:'http://127.0.0.1:'+server.address().port+'/'}));
  parentPort.on('message',async value=>{
    if(value==='counts')parentPort.postMessage({calls,passive,handles:Object.values(backends).map(backend=>backend.handleCount)});
    if(value==='close'){
      server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
      await Promise.all(Object.values(backends).map(backend=>backend.close()));parentPort.postMessage({closed:true});parentPort.close();
    }
  });
}else void main().catch(error=>{console.error(error);process.exitCode=1;});

async function main(){
  const base=path.resolve(os.tmpdir()),fixture=fs.mkdtempSync(path.join(base,'sugar-plugin-watch-'));
  const roots=Object.fromEntries(['a','b','outside'].map(id=>[id,path.join(fixture,id)]));
  for(const dir of Object.values(roots))fs.mkdirSync(dir);
  for(const id of ['a','b']){fs.mkdirSync(path.join(roots[id],'nested'));fs.writeFileSync(path.join(roots[id],'file.txt'),id);}
  fs.writeFileSync(path.join(roots.outside,'private.txt'),'private');
  const worker=new Worker(__filename,{workerData:{fixture,assets}});
  const message=()=>new Promise((resolve,reject)=>{worker.once('message',resolve);worker.once('error',reject);});
  const ready=await message(),context=new AsyncLocalStorage();
  const A={id:'a',envId:'env-a',url:ready.url,token:'a'},B={id:'b',envId:'env-b',url:ready.url,token:'b'};
  const transport=require(path.join(assets,'plugin-file-transport.cjs')).create();
  const {create}=require(path.join(assets,'plugin-files.cjs'));
  const view=create({current:()=>context.getStore(),request:transport.request,requestSync:transport.requestSync});
  const counts=async()=>{const reply=message();worker.postMessage('counts');return reply;};
  const views=[view];
  const wait=(emitter,type,predicate=()=>true)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{emitter.removeListener(type,listener);reject(Error('Watch event timed out: '+type));},8000);
    const listener=(...args)=>{if(predicate(...args)){clearTimeout(timer);emitter.removeListener(type,listener);resolve(args);}};
    emitter.on(type,listener);
  });
  try{
    assert.equal((await counts()).calls,0,'constructing a file view starts no watch I/O');
    assert.throws(()=>view.watch('/workspace'),{code:'ENOENT'});
    await assert.rejects(view.promises.watch('/workspace').next(),{code:'ENOENT'});
    assert.throws(()=>view.watch('/'),{code:'ENOTSUP'});
    assert.equal((await counts()).calls,0);
    const aEvents=[],bEvents=[];let readOnlyCallback=false;
    const wa=context.run(A,()=>view.watch('/workspace',{recursive:true,encoding:'buffer'},(type,name)=>{
      assert.equal(context.getStore().id,'a');aEvents.push([type,name.toString()]);
    }));
    context.run({...A,writable:false},()=>wa.on('change',()=>{
      assert.equal(context.getStore().writable,false);assert.throws(()=>view.writeFileSync('/workspace/forbidden.txt','x'),{code:'EACCES'});readOnlyCallback=true;
    }));
    const wb=context.run(B,()=>view.watch('/workspace',{},(type,name)=>{assert.equal(context.getStore().id,'b');bEvents.push([type,name]);}));
    await context.run(A,async()=>{
      const changed=wait(wa,'change',(_,name)=>name.toString()==='nested/fresh.txt');
      fs.writeFileSync(path.join(roots.a,'nested/fresh.txt'),'one');
      assert.equal((await changed)[0],'rename');assert(readOnlyCallback);assert.equal(bEvents.length,0);
      assert.throws(()=>context.run(B,()=>wa.close()),{code:'EACCES'});
      const modified=wait(wa,'change',(type,name)=>type==='change'&&name.toString()==='nested/fresh.txt');
      fs.appendFileSync(path.join(roots.a,'nested/fresh.txt'),'two');await modified;
    });
    await context.run(B,async()=>{
      const changed=wait(wb,'change',(_,name)=>name==='file.txt');fs.appendFileSync(path.join(roots.b,'file.txt'),'two');await changed;wb.close();
    });
    context.run(A,()=>wa.close());
    assert((await counts()).passive>0,'periodic snapshots use the passive channel');
    assert(!fs.existsSync(path.join(roots.a,'forbidden.txt')));

    await context.run(A,async()=>{
      const values=[];const first=(curr,prev)=>{assert(curr instanceof fs.Stats);assert.equal(typeof curr.size,'bigint');values.push([curr,prev]);};
      const fw=view.watchFile('/workspace/file.txt',{interval:30,bigint:true,persistent:false},first);
      assert.equal(fw.hasRef(),false);assert.equal(fw.ref(),fw);assert.equal(fw.hasRef(),true);fw.unref();
      const second=()=>{};assert.equal(view.watchFile('/workspace/file.txt',{interval:40},second),fw);
      const changed=wait(fw,'change');fs.appendFileSync(path.join(roots.a,'file.txt'),'more');await changed;
      assert(values.length);assert.equal(values[0][0].size,5n);assert.equal(values[0][1].size,1n);
      view.unwatchFile('/workspace/file.txt',first);assert(fw.listenerCount('change')>0);
      view.unwatchFile('/workspace/file.txt',second);assert.equal(fw.hasRef(),false);
      let initial;const missing=view.watchFile('/workspace/missing.txt',{interval:30},(curr,prev)=>{initial??=[curr,prev];});
      await delay(10);assert(initial);assert.equal(initial[0].size,0);assert.equal(initial[0].mtimeMs,0);
      const appeared=wait(missing,'change',(curr)=>curr.size>0);fs.writeFileSync(path.join(roots.a,'missing.txt'),'new');await appeared;
      const removed=wait(missing,'change',(curr)=>curr.nlink===0);fs.unlinkSync(path.join(roots.a,'missing.txt'));await removed;
      view.unwatchFile('/workspace/missing.txt');assert.equal(missing.hasRef(),false);
    });

    await context.run(A,async()=>{
      const controller=new AbortController(),iterator=view.promises.watch('/workspace',{signal:controller.signal});
      const pending=iterator.next();context.run(B,()=>controller.abort('test'));await assert.rejects(pending,{name:'AbortError',code:'ABORT_ERR'});
      await iterator.return();
      const closing=view.promises.watch('/workspace'),pendingClose=closing.next();
      assert.deepEqual(await closing.return(),{value:undefined,done:true});assert.deepEqual(await pendingClose,{value:undefined,done:true});
      const scoped=view.promises.watch('/workspace'),waiting=scoped.next();
      await context.run(B,()=>assert.rejects(scoped.next(),{code:'EACCES'}));
      await scoped.return();assert.equal((await waiting).done,true);
      const overflow=view.promises.watch('/workspace',{maxQueue:1,overflow:'throw'}),first=overflow.next();
      for(let i=0;i<4;i++)fs.writeFileSync(path.join(roots.a,'queue-'+i),'x');
      assert.equal((await first).done,false);await assert.rejects(overflow.next(),{code:'ERR_FS_WATCH_QUEUE_OVERFLOW'});await overflow.return();
      const preAborted=new AbortController();preAborted.abort();await assert.rejects(view.promises.watch('/workspace',{signal:preAborted.signal}).next(),{code:'ABORT_ERR'});
    });

    const lifetime=create({current:()=>context.getStore(),...transport});views.push(lifetime);
    const longLived=new AbortController();
    const detached=context.run(A,()=>{
      const iterator=lifetime.promises.watch('/workspace',{signal:longLived.signal}),next=iterator.next();
      assert.equal(getEventListeners(longLived.signal,'abort').length,2);return {iterator,next};
    });
    await lifetime[Symbol.asyncDispose]();assert.equal((await detached.next).done,true);
    assert.equal(getEventListeners(longLived.signal,'abort').length,0,'view disposal removes both watcher and iterator listeners from a long-lived signal');
    await context.run(A,()=>detached.iterator.return());
    const underlying=new EventEmitter();let underlyingClosed=false;
    underlying.close=()=>{if(!underlyingClosed){underlyingClosed=true;queueMicrotask(()=>underlying.emit('close'));}};
    const nativeLifetime=create({current:()=>undefined,...transport,hostFs:{...fs,watch:()=>underlying}});views.push(nativeLifetime);
    const nativeSignal=new AbortController(),nativeIterator=nativeLifetime.promises.watch(roots.outside,{signal:nativeSignal.signal}),nativeNext=nativeIterator.next();
    assert.equal(getEventListeners(nativeSignal.signal,'abort').length,1);
    underlying.close();assert.equal((await nativeNext).done,true);
    assert.equal(getEventListeners(nativeSignal.signal,'abort').length,0,'underlying close releases the iterator signal listener without requiring return');
    await nativeLifetime[Symbol.asyncDispose]();

    const broken=create({current:()=>context.getStore(),requestSync:transport.requestSync,
      request:async(ep,operation,options)=>{if(operation.method==='watchSnapshot')throw Object.assign(Error('Deliberate scan failure'),{code:'EACCES'});return transport.request(ep,operation,options);}});views.push(broken);
    await context.run(A,async()=>{
      const failureWatch=broken.watch('/workspace'),changes=[];failureWatch.on('change',(...args)=>changes.push(args));
      const failed=wait(failureWatch,'error');assert.equal((await failed)[0].code,'EACCES');assert.equal(changes.length,0);
    });

    const linkType=process.platform==='win32'?'junction':'dir';fs.symlinkSync(roots.outside,path.join(roots.a,'outside-link'),linkType);
    await context.run(A,async()=>{
      assert.throws(()=>view.watch('/workspace/outside-link'),{code:'EACCES'});
      const snapshot=await transport.request(A,{method:'watchSnapshot',args:['/workspace',{recursive:true}],writable:false});
      assert(snapshot.entries.some(entry=>entry.name==='outside-link'&&entry.kind==='symlink'));
      assert(!snapshot.entries.some(entry=>entry.name.includes('private.txt')));
      const priorLink=snapshot.entries.find(entry=>entry.name==='outside-link').fingerprint;
      await delay(20);fs.unlinkSync(path.join(roots.a,'outside-link'));fs.symlinkSync(roots.b,path.join(roots.a,'outside-link'),linkType);
      const replaced=await transport.request(A,{method:'watchSnapshot',args:['/workspace',{recursive:true}],writable:false});
      assert.notEqual(replaced.entries.find(entry=>entry.name==='outside-link').fingerprint,priorLink,'same-name symlink replacement is observable without following its target');
      assert(!replaced.entries.some(entry=>entry.name.startsWith('outside-link/')));
    });
    const host=view.watch(roots.outside);host.close();

    // Some guest runtimes expose Node's API but no inotify syscall. Only this
    // explicit capability error falls back to the same bounded snapshot scan.
    const unsupported=()=>{throw Object.assign(Error('Fixture native watch is unavailable'),{code:'ENOSYS'});};
    const fallback=create({current:()=>context.getStore(),...transport,hostFs:{...fs,watch:unsupported,watchFile:unsupported}});views.push(fallback);
    const hostCalls=(await counts()).calls,hostEvents=[];
    const local=context.run(A,()=>fallback.watch(roots.outside,{recursive:true,encoding:'buffer'},(type,name)=>{
      assert.equal(context.getStore().id,'a');hostEvents.push([type,name.toString()]);
    }));
    context.run({...A,writable:false},()=>local.on('change',()=>{
      assert.equal(context.getStore().writable,false);assert.throws(()=>fallback.writeFileSync('/workspace/host-watch-write','x'),{code:'EACCES'});
    }));
    const localChanged=context.run(A,()=>wait(local,'change',(_,name)=>name.toString()==='nested/new.txt'));
    fs.mkdirSync(path.join(roots.outside,'nested'));fs.writeFileSync(path.join(roots.outside,'nested/new.txt'),'one');await localChanged;
    context.run(B,()=>local.close());assert(hostEvents.length,'host fallback is observable and does not bind its close to one workspace');
    const localStat=fallback.watchFile(path.join(roots.outside,'private.txt'),{interval:30,bigint:true,persistent:false},()=>{});
    const statChanged=wait(localStat,'change',curr=>curr.size>7n);fs.appendFileSync(path.join(roots.outside,'private.txt'),'more');
    assert.equal((await statChanged)[0].size,11n);fallback.unwatchFile(path.join(roots.outside,'private.txt'));assert.equal(localStat.hasRef(),false);
    const localIterator=fallback.promises.watch(roots.outside),localNext=localIterator.next();
    fs.writeFileSync(path.join(roots.outside,'iterator.txt'),'one');assert.equal((await localNext).value.filename,'iterator.txt');await localIterator.return();
    const localAbort=new AbortController(),abortedIterator=fallback.promises.watch(roots.outside,{signal:localAbort.signal});
    const abortedNext=abortedIterator.next();context.run(B,()=>localAbort.abort(null));await assert.rejects(abortedNext,{name:'AbortError',code:'ABORT_ERR'});await abortedIterator.return();
    const pendingIterator=fallback.promises.watch(roots.outside),pendingNext=pendingIterator.next();
    await fallback[Symbol.asyncDispose]();assert.equal((await pendingNext).done,true);
    assert.throws(()=>fallback.watch(roots.outside),{code:'EBADF'});
    assert.equal((await counts()).calls,hostCalls,'host fallback does not start or contact a project worker');
    const denied=create({current:()=>undefined,...transport,hostFs:{...fs,watch:()=>{throw Object.assign(Error('Denied'),{code:'EACCES'});}}});views.push(denied);
    assert.throws(()=>denied.watch(roots.outside),{code:'EACCES'},'permission errors are never converted into a polling fallback');
    let nativeStops=0;
    const nativeOwned=create({current:()=>context.getStore(),...transport,hostFs:{...fs,watchFile:()=>({}),unwatchFile:()=>{nativeStops++;}}});views.push(nativeOwned);
    const nativeListener=()=>{};nativeOwned.watchFile(path.join(roots.outside,'private.txt'),{persistent:false},nativeListener);
    nativeOwned.unwatchFile(path.join(roots.outside,'private.txt'),nativeListener);assert.equal(nativeStops,1);
    nativeOwned.watchFile(path.join(roots.outside,'private.txt'),{persistent:false},nativeListener);
    await nativeOwned[Symbol.asyncDispose]();assert.equal(nativeStops,2,'view disposal removes its own native stat subscription');

    const {create:watchFactory}=require(path.join(assets,'plugin-watch-worker.cjs'));
    const dirInfo=fs.statSync(roots.a,{bigint:true}),fileInfo=fs.statSync(path.join(roots.a,'file.txt'),{bigint:true});
    const many=watchFactory({fs,fsp:{stat:async()=>dirInfo,readdir:async()=>Array.from({length:16385},(_,i)=>({name:String(i),isSymbolicLink:()=>false})),lstat:async()=>fileInfo},
      locate:async value=>value,virtual:value=>value,contained:async()=>{},MAX_BYTES:32*1024*1024});
    await assert.rejects(many.snapshot('/workspace'),{code:'EFBIG'});
    const deep=watchFactory({fs,fsp:{stat:async()=>dirInfo,readdir:async()=>[{name:'d',isSymbolicLink:()=>false}],lstat:async()=>dirInfo},
      locate:async value=>value,virtual:value=>value,contained:async()=>{},MAX_BYTES:32*1024*1024});
    await assert.rejects(deep.snapshot('/workspace',{recursive:true}),{code:'EFBIG'});

    const ep={id:'test',envId:'test'};
    const unrefScript=`const fs=require('node:fs');const ep=${JSON.stringify(ep)};const api=require(${JSON.stringify(path.join(assets,'plugin-watch.cjs'))}).create({fs,current:()=>ep,filename:x=>x,inWorkspace:()=>true,endpoint:()=>ep,sameEndpoint:(a,b)=>a===b,remoteSync:()=>({kind:'file',fingerprint:'one',entries:[]}),restore:x=>x});const watcher=api.watch('/workspace/file',{persistent:false});console.log(watcher.hasRef());`;
    const unref=spawnSync(process.execPath,['-e',unrefScript],{encoding:'utf8',timeout:2500});assert.equal(unref.error,undefined);assert.equal(unref.status,0);assert.equal(unref.stdout.trim(),'false');
    const hostUnrefScript=`const fs=require('node:fs');const api=require(${JSON.stringify(path.join(assets,'plugin-files.cjs'))}).create({current:()=>undefined,hostFs:{...fs,watch:()=>{throw Object.assign(Error('unsupported'),{code:'ENOSYS'})}}});const watcher=api.watch(${JSON.stringify(roots.outside)},{persistent:false});console.log(watcher.hasRef());`;
    const hostUnref=spawnSync(process.execPath,['-e',hostUnrefScript],{encoding:'utf8',timeout:2500});assert.equal(hostUnref.error,undefined);assert.equal(hostUnref.status,0);assert.equal(hostUnref.stdout.trim(),'false');
    const inflightScript=`require(${JSON.stringify(path.join(assets,'plugin-watch-transport.cjs'))}).request({url:${JSON.stringify(ready.url+'hold')},headers:{},body:Buffer.alloc(0),limit:1024,ref:true,onResource:r=>setTimeout(()=>{r.unref();console.log('unref')},30)}).catch(()=>{process.exitCode=1});`;
    const inflight=spawnSync(process.execPath,['-e',inflightScript],{encoding:'utf8',timeout:2500});assert.equal(inflight.error,undefined);assert.equal(inflight.status,0);assert.equal(inflight.stdout.trim(),'unref');

    const disposing=context.run(A,()=>view.watch('/workspace'));const close=context.run(A,()=>wait(disposing,'close'));
    await view[Symbol.asyncDispose]();await close;assert.equal(disposing.hasRef(),false);assert.deepEqual((await counts()).handles,[0,0]);
    console.log('PASS plugin watches: passive snapshots, recursive changes, context/read-only binding, stat/bigint/missing, close/abort/iterator return, overflow/errors, symlink isolation, limits, unref and disposal');
  }finally{
    await Promise.all(views.map(value=>value[Symbol.asyncDispose]()));await transport.close();
    const closing=message();worker.postMessage('close');await closing;await worker.terminate();
    assert.equal(path.dirname(path.resolve(fixture)),base);assert(path.basename(fixture).startsWith('sugar-plugin-watch-'));fs.rmSync(fixture,{recursive:true,force:true});
  }
}
