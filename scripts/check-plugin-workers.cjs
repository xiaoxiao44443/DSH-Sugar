'use strict';
const native=require('node:worker_threads'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events'),assert=require('node:assert/strict');
const assets=path.resolve(process.argv[2]||path.join(__dirname,'../app/src/main/assets/guest'));
if(!native.isMainThread){
  const backend=require(path.join(native.workerData.assets,'plugin-files-worker.cjs')).createBackend({root:native.workerData.root});
  const server=require('node:http').createServer((req,res)=>backend.handle(req,res));
  server.listen(0,'127.0.0.1',()=>native.parentPort.postMessage('http://127.0.0.1:'+server.address().port));
  native.parentPort.on('message',async op=>{if(op==='count')native.parentPort.postMessage(backend.handleCount);else {server.closeAllConnections();server.close();await backend.close();native.parentPort.close();}});
}else (async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sugar-plugin-workers-'));
  const server=new native.Worker(__filename,{workerData:{assets,root}}),[url]=await once(server,'message');
  const transport=require(path.join(assets,'plugin-file-transport.cjs')).create();
  let openGate,openedNotice,gateMethod='open';
  const transportMethods=[];
  const brokerTransport={...transport,request:async(...args)=>{
    transportMethods.push(args[1].method);
    if(['open','opendir','readFileStart'].includes(args[1].method)&&args[1].handle===undefined)
      assert.equal(args[2]?.signal,undefined,'allocating responses must transfer handle ownership before honoring cancellation');
    const value=await transport.request(...args);
    if(openGate&&args[1].method===gateMethod){openedNotice(value);await openGate;}
    return value;
  }};
  const active=new (require('node:async_hooks').AsyncLocalStorage)();
  let writable=true;
  const modules=require(path.join(assets,'plugin-module-view.cjs')).create({current:()=>active.getStore()?{...active.getStore(),writable}:undefined,transport:brokerTransport});
  const {Worker}=modules.views.worker_threads;
  const context={id:'a',envId:'a',url,token:'test'};
  const workers=new Set();
  const spawn=(code,options={})=>{const worker=new Worker(code,{eval:true,...options});workers.add(worker);worker.once('exit',()=>workers.delete(worker));return worker;};
  const run=async(code,options)=>{const worker=spawn(code,options);const result=once(worker,'message'),exit=once(worker,'exit');const [value]=await result;await exit;return value;};
  try{
    const shared=new SharedArrayBuffer(4),channel=new native.MessageChannel();
    const message=once(channel.port1,'message');
    const result=await run(`const {workerData:d,parentPort}=require('node:worker_threads');Atomics.store(new Int32Array(d.shared),0,7);d.port.postMessage('native-port');d.port.close();parentPort.postMessage(Object.keys(d));`,{workerData:{shared,port:channel.port2},transferList:[channel.port2]});
    assert.deepEqual(result,['shared','port']);assert.equal(new Int32Array(shared)[0],7);assert.deepEqual(await message,['native-port']);channel.port1.close();
    assert.deepEqual(await run(`require('node:worker_threads').parentPort.postMessage([process.env.SUGAR_TEST_SECRET,process.env.PUBLIC_TEST_VALUE])`,{env:{SUGAR_TEST_SECRET:'must-not-leak',PUBLIC_TEST_VALUE:'ok'}}),[undefined,'ok']);
    assert.throws(()=>new Worker('0',{eval:true,env:native.SHARE_ENV}),{code:'ENOTSUP'});
    const noScope=await run(`const fs=require('node:fs'),{parentPort}=require('node:worker_threads');let code;try{fs.writeFileSync('/workspace/no','x');}catch(e){code=e.code;}parentPort.postMessage([fs.existsSync('/workspace'),code]);`);
    assert.deepEqual(noScope,[false,'EACCES']);
    await active.run(context,async()=>{
      const value=await run(`const fs=require('node:fs'),{parentPort}=require('node:worker_threads');fs.writeFileSync('/workspace/worker.txt','real worker');fs.promises.readFile('/workspace/worker.txt','utf8').then(x=>parentPort.postMessage(x));`);
      assert.equal(value,'real worker');assert.equal(fs.readFileSync(path.join(root,'worker.txt'),'utf8'),value);
      const worker=spawn(`const {parentPort}=require('node:worker_threads'),fs=require('node:fs');parentPort.on('message',()=>{try{fs.writeFileSync('/workspace/denied','x');parentPort.postMessage('wrong');}catch(e){parentPort.postMessage(e.code);}parentPort.close();});parentPort.postMessage('ready');`);
      await once(worker,'message');writable=false;const reply=once(worker,'message'),exit=once(worker,'exit');worker.postMessage('write');assert.deepEqual(await reply,['EACCES']);await exit;writable=true;
      const code=`const {Worker,parentPort}=require('node:worker_threads');new Worker("require('node:worker_threads').parentPort.postMessage(require('node:fs').readFileSync('/workspace/worker.txt','utf8'))",{eval:true}).once('message',x=>parentPort.postMessage(x));`;
      assert.equal(await run(code),'real worker');
      const held=spawn(`const fs=require('node:fs'),{parentPort}=require('node:worker_threads');fs.openSync('/workspace/worker.txt','r');fs.opendirSync('/workspace');parentPort.on('message',()=>{});parentPort.postMessage('held');`);
      await once(held,'message');server.postMessage('count');assert.deepEqual(await once(server,'message'),[2]);await held.terminate();
      server.postMessage('count');assert.deepEqual(await once(server,'message'),[0]);
      let releaseOpen;openGate=new Promise(resolve=>{releaseOpen=resolve;});
      const beganOpen=new Promise(resolve=>{openedNotice=resolve;});
      const opening=spawn(`require('node:fs').openSync('/workspace/worker.txt','r');`);
      await beganOpen;const terminating=opening.terminate();releaseOpen();await terminating;openGate=undefined;
      server.postMessage('count');assert.deepEqual(await once(server,'message'),[0],'terminate waits for cleanup of a late open response');
      fs.writeFileSync(path.join(root,'large.bin'),Buffer.alloc(2*1024*1024+32,9));
      assert.equal(await run(`require('node:fs').promises.readFile('/workspace/large.bin').then(value=>require('node:worker_threads').parentPort.postMessage(value.length));`),2*1024*1024+32);
      server.postMessage('count');assert.deepEqual(await once(server,'message'),[0],'completed chunked reads close their transferred descriptor');
      gateMethod='readFileStart';
      for(const [name,hasHandle] of [['large.bin',true],['worker.txt',false]]){
        openGate=new Promise(resolve=>{releaseOpen=resolve;});const began=new Promise(resolve=>{openedNotice=resolve;});
        const methodOffset=transportMethods.length;
        const reading=spawn(`require('node:fs').promises.readFile(${JSON.stringify('/workspace/')}+${JSON.stringify(name)});`);
        const transferred=await began;assert.equal(typeof transferred.handle==='string',hasHandle);
        server.postMessage('count');assert.deepEqual(await once(server,'message'),[hasHandle?1:0]);
        const stopping=reading.terminate();releaseOpen();await stopping;openGate=undefined;
        server.postMessage('count');assert.deepEqual(await once(server,'message'),[0],'terminate reclaims a late readFileStart response');
        assert.deepEqual(transportMethods.slice(methodOffset),hasHandle?['readFileStart','close']:['readFileStart'],'small completed reads never acquire or close a remote descriptor');
      }
    });
    const esm=path.join(root,'entry.mjs');fs.writeFileSync(esm,`import {workerData,parentPort} from 'node:worker_threads';import fs from 'node:fs';parentPort.postMessage([workerData,fs.existsSync('/workspace')]);`);
    const fileWorker=new Worker(require('node:url').pathToFileURL(esm),{workerData:'original'}),fileExit=once(fileWorker,'exit');
    assert.deepEqual(await once(fileWorker,'message'),[['original',false]]);await fileExit;
    assert.throws(()=>new Worker('/workspace/entry.js'),{code:'ENOTSUP'});
    assert.throws(()=>new Worker('/opt/plugin/../../workspace/entry.js'),{code:'ENOTSUP'});
    const resolvedWorkspace=require(path.join(assets,'plugin-worker.cjs')).create({current:()=>undefined,transport,resolveEntry:()=>'/workspace/entry.mjs'});
    assert.throws(()=>new resolvedWorkspace.view.Worker(esm),{code:'ENOTSUP'});await resolvedWorkspace.close();
    const {create:channelFactory}=require(path.join(assets,'plugin-worker-channel.cjs'));
    for(const reason of [null,0,'']){
      const pair=new native.MessageChannel(),api=channelFactory(pair.port1),controller=new AbortController();
      pair.port2.once('message',packet=>packet.reply.close());
      const operation=api.asyncCall('request',[],{signal:controller.signal});controller.abort(reason);
      await assert.rejects(operation,{name:'AbortError',code:'ABORT_ERR'});pair.port1.close();pair.port2.close();
    }
    {
      const pair=new native.MessageChannel(),api=channelFactory(pair.port1);pair.port2.once('message',packet=>packet.reply.close());
      await assert.rejects(api.asyncCall('request',[]),{code:'ERR_WORKER_NOT_RUNNING'});pair.port1.close();pair.port2.close();
    }
    {
      const pair=new native.MessageChannel(),api=channelFactory(pair.port1),wire=require(path.join(assets,'plugin-worker-channel.cjs'));
      pair.port2.once('message',packet=>packet.reply.once('message',control=>{assert.deepEqual(control,{type:'ref',value:false});wire.reply(packet.reply,packet.state,{value:'updated-ref'});packet.reply.close();}));
      const value=await api.asyncCall('request',[],{onResource:resource=>setImmediate(()=>resource.unref())});
      assert.equal(value,'updated-ref');pair.port1.close();pair.port2.close();
    }
    const unrefCode=`const {MessageChannel}=require('node:worker_threads');const pair=new MessageChannel();pair.port1.unref();pair.port2.unref();require(${JSON.stringify(path.join(assets,'plugin-worker-channel.cjs'))}).create(pair.port1).asyncCall('request',[],{ref:false});console.log('unref');`;
    const unref=require('node:child_process').spawnSync(process.execPath,['-e',unrefCode],{encoding:'utf8',timeout:2500});assert.equal(unref.error,undefined);assert.equal(unref.status,0);assert.equal(unref.stdout.trim(),'unref');
    console.log('Plugin Workers passed: native transfer/SAB, private workerData, eval/ESM, scoped sync/async files, live read-only, nested Worker, termination cleanup, no global workspace.');
  }finally{
    await Promise.all([...workers].map(w=>w.terminate()));await modules.close();server.postMessage('close');await once(server,'exit');
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'sugar-plugin-workers-'));fs.rmSync(root,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
