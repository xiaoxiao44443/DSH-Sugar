'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {serialize,deserialize}=require('node:v8'),{AsyncLocalStorage}=require('node:async_hooks');
const {Worker}=require('node:worker_threads');
const {once}=require('node:events');
const assets=process.env.SUGAR_PLUGIN_TEST_ASSETS||path.resolve(__dirname,'../app/src/main/assets/guest');
  async function main(){
    const base=path.resolve(os.tmpdir()),root=fs.mkdtempSync(path.join(base,'sugar-plugin-file-io-'));
    const dir=path.join(root,'workspace');fs.mkdirSync(dir);
    const {createBackend,MAX_BYTES}=require(path.join(assets,'plugin-files-worker.cjs'));
    const backend=createBackend({root:dir}),scope=new AsyncLocalStorage(),ep={id:'a',envId:'a',writable:true};
    let after,requests=0,largest=0,server,transport,wire;const history=[];
    const view=require(path.join(assets,'plugin-files.cjs')).create({current:()=>scope.getStore(),request:async(_,input)=>{
      const bytes=serialize(input);largest=Math.max(largest,bytes.length);assert(bytes.length<MAX_BYTES);requests++;history.push(input.method);
      const result=await backend.execute(deserialize(bytes));after?.(input);return result;
    },requestSync:()=>{throw Error('Unexpected synchronous local fixture request');}});
    try{
      await scope.run(ep,async()=>{
        for(const [method,args,expected] of [
          ['writeFile',['/workspace/small.txt','小文件'],'writeFile'],
          ['readFile',['/workspace/small.txt','utf8'],'readFileStart'],
          ['appendFile',['/workspace/small.txt','!'],'appendFile']]){
          history.length=0;await view.promises[method](...args);assert.deepEqual(history,[expected]);assert.equal(backend.handleCount,0);
        }
        console.log('PASS small read/write/append each use exactly one RPC and retain no handle');
        for(const size of [0,1024*1024,1024*1024+1]){
          const expected=Buffer.alloc(size,73);fs.writeFileSync(path.join(dir,'threshold.bin'),expected);history.length=0;
          assert.deepEqual(await view.promises.readFile('/workspace/threshold.bin'),expected);assert.equal(backend.handleCount,0);
          assert.deepEqual(history,size<=1024*1024?['readFileStart']:['readFileStart','read','close']);
        }
        console.log('PASS empty and exact 1 MiB reads stay single-RPC; the next byte continues the original descriptor');
        const data=Buffer.alloc(MAX_BYTES+65537);for(let i=0;i<data.length;i++)data[i]=i%251;
        await view.promises.writeFile('/workspace/large.bin',data);
        history.length=0;
        assert.deepEqual(await view.promises.readFile('/workspace/large.bin'),data);
        assert.equal(history[0],'readFileStart');assert.equal(history.filter(method=>method==='readFileStart').length,1);assert(!history.includes('open'));
        assert(history.slice(1,-1).every(method=>method==='read'));assert.equal(history.at(-1),'close');
        assert(largest<2*1024*1024,'Whole-file API must use bounded wire chunks');
        await new Promise((resolve,reject)=>view.appendFile('/workspace/large.bin','尾巴',error=>error?reject(error):resolve()));
        assert.equal(fs.statSync(path.join(dir,'large.bin')).size,data.length+Buffer.byteLength('尾巴'));
        console.log('PASS read/write/append beyond 32 MiB use bounded requests');

        const aborted=AbortSignal.abort('already stopped'),before=requests;
        await assert.rejects(view.promises.writeFile('/workspace/must-not-exist','bad',{signal:aborted}),{name:'AbortError',code:'ABORT_ERR'});
        await assert.rejects(view.promises.readFile('/workspace/large.bin',{signal:aborted}),{name:'AbortError',code:'ABORT_ERR'});
        assert.equal(requests,before);assert.equal(fs.existsSync(path.join(dir,'must-not-exist')),false);
        for(const method of ['readFile','writeFile']){
          const controller=new AbortController();let chunks=0;
          after=input=>{if(input.method===(method==='readFile'?'read':'write')){chunks++;controller.abort('stop after first chunk');}};
          const task=method==='readFile'?view.promises.readFile('/workspace/large.bin',{signal:controller.signal})
            :view.promises.writeFile('/workspace/partial.bin',data,{signal:controller.signal});
          await assert.rejects(task,{name:'AbortError',code:'ABORT_ERR'});after=undefined;
          assert.equal(chunks,1);assert.equal(backend.handleCount,0);
        }
        assert.equal(fs.statSync(path.join(dir,'partial.bin')).size,1024*1024);
        console.log('PASS pre-abort has no side effects; mid-I/O abort stops chunks and closes owned handles');

        await view.promises.writeFile('/workspace/iterable.txt',(async function*(){yield '甲';yield Buffer.from('乙');})());
        assert.equal(await view.promises.readFile('/workspace/iterable.txt','utf8'),'甲乙');
        const controller=new AbortController();let returned=false;
        const stalled={[Symbol.asyncIterator](){return this;},next(){return new Promise(()=>{});},return(){returned=true;return {done:true};}};
        const pending=view.promises.writeFile('/workspace/stalled.txt',stalled,{signal:controller.signal});
        const timer=setTimeout(()=>controller.abort(),30);
        await assert.rejects(pending,{code:'ABORT_ERR'});clearTimeout(timer);assert(returned);assert.equal(backend.handleCount,0);
        console.log('PASS iterable input and cancellation while waiting for its next chunk');

        const handle=await view.promises.open('/workspace/handle.txt','w+');
        await handle.writeFile(Buffer.from('abcd'));await handle.write(Buffer.from('Z'),0,1,0);
        assert.equal(await handle.readFile('utf8'),''); // writeFile leaves the descriptor at EOF.
        await handle.close();
        const held=await view.promises.open('/workspace/handle.txt','r');
        await scope.run({...ep,id:'b'},()=>assert.rejects(held.readFile(),{code:'EACCES'}));
        await scope.run({...ep,writable:false},()=>assert.rejects(view.promises.writeFile('/workspace/blocked','x'),{code:'EACCES'}));
        assert.equal(await held.readFile('utf8'),'Zbcd');await held.close();
        const leaked=await view.promises.open('/workspace/handle.txt','r');assert(leaked.fd>0);
        await view[Symbol.asyncDispose]();assert.equal(backend.handleCount,0);
        console.log('PASS FileHandle offset, context policy and explicit view disposal');

        server=new Worker(path.join(__dirname,'plugin-file-server-fixture.cjs'),{workerData:{root:dir,assets}});const [url]=await once(server,'message');
        transport=require(path.join(assets,'plugin-file-transport.cjs')).create();
        const syncHistory=[];
        wire=require(path.join(assets,'plugin-files.cjs')).create({current:()=>({...scope.getStore(),url,token:'fixture'}),...transport,
          requestSync:(ep,operation)=>{syncHistory.push(operation.method);return transport.requestSync(ep,operation);}});
        for(const [method,args,expected] of [
          ['writeFileSync',['/workspace/sync-small.txt','同步'],'writeFile'],
          ['readFileSync',['/workspace/sync-small.txt','utf8'],'readFileStart'],
          ['appendFileSync',['/workspace/sync-small.txt','!'],'appendFile']]){
          syncHistory.length=0;wire[method](...args);assert.deepEqual(syncHistory,[expected]);
        }
        wire.writeFileSync('/workspace/sync-large.bin',data);
        assert.deepEqual(wire.readFileSync('/workspace/sync-large.bin'),data);
        const h=await wire.promises.open('/workspace/sync-large.bin','r');
        assert.deepEqual(await h.readFile(),data);await h.close();
        console.log('PASS real HTTP sync and async whole-file transfer beyond 32 MiB');
      });
      for(const method of ['open','readFileStart']){
      let releaseOpen,opened;
      const openReached=new Promise(resolve=>opened=resolve),openGate=new Promise(resolve=>releaseOpen=resolve);
      const racing=require(path.join(assets,'plugin-files.cjs')).create({current:()=>ep,
        request:async(_,operation)=>{
          const result=await backend.execute(operation);
          if(operation.method===method){opened();await openGate;}
          return result;
        },requestSync:()=>{throw Error('Unexpected synchronous race request');}});
      const racingOpen=method==='open'?racing.promises.open('/workspace/handle.txt','r'):racing.promises.readFile('/workspace/large.bin');
      const rejectedOpen=assert.rejects(racingOpen,{code:'EBADF'});
      await openReached;assert.equal(backend.handleCount,1);
      const disposing=racing[Symbol.asyncDispose]();releaseOpen();
      await Promise.all([rejectedOpen,disposing]);assert.equal(backend.handleCount,0);
      }
      console.log('PASS disposing a view reclaims open and first-read results that arrive after disposal starts');
      let releaseCanceledOpen,canceledOpenReached;
      const reached=new Promise(resolve=>canceledOpenReached=resolve),gate=new Promise(resolve=>releaseCanceledOpen=resolve);
      const cancelOpen=new AbortController(),canceledOperations=[];
      const canceling=require(path.join(assets,'plugin-files.cjs')).create({current:()=>ep,
        request:async(_,operation,options)=>{
          canceledOperations.push(operation.method);const result=await backend.execute(operation);
          if(operation.method==='readFileStart'){assert.equal(options?.signal,undefined);assert.equal(typeof result.handle,'string');canceledOpenReached();await gate;}
          return result;
        },requestSync:()=>{throw Error('Unexpected synchronous canceled-open request');}});
      const canceledRead=assert.rejects(canceling.promises.readFile('/workspace/large.bin',{signal:cancelOpen.signal}),{code:'ABORT_ERR'});
      await reached;cancelOpen.abort();releaseCanceledOpen();await canceledRead;
      assert.deepEqual(canceledOperations,['readFileStart','close']);assert.equal(backend.handleCount,0);await canceling[Symbol.asyncDispose]();
      console.log('PASS cancellation during first-read delivery receives ownership and closes without continuing');
      // A default backend owns no idle timer. Its open handle survives an
      // explicit view transition until close/shutdown, instead of expiring.
      const held=await backend.execute({method:'open',args:['/workspace/handle.txt','r']});
      await backend.close();assert.equal(backend.handleCount,0);
      await assert.rejects(backend.execute({method:'read',handle:held.handle,args:[1,null]}),{code:'EBADF'});
      for(const method of ['readFile','writeFile','smallWrite','smallAppend']){
        const controller=new AbortController(),seen=[];
        const cancelMethod=({readFile:'read',writeFile:'write',smallWrite:'writeFile',smallAppend:'appendFile'})[method];
        const httpServer=require('node:http').createServer(async(req,res)=>{
          const chunks=[];for await(const chunk of req)chunks.push(chunk);
          const operation=deserialize(Buffer.concat(chunks));seen.push(operation.method);
          if(operation.method===cancelMethod){controller.abort('in-flight request');return;}
          res.writeHead(200,{'Content-Type':'application/octet-stream'});
          res.end(serialize({result:operation.method==='open'?{handle:'owned-test-handle'}:operation.method==='readFileStart'?{handle:'owned-test-handle',buffer:Buffer.from('prefix')}:undefined}));
        });
        await new Promise(resolve=>httpServer.listen(0,'127.0.0.1',resolve));
        const bridge=require(path.join(assets,'plugin-file-transport.cjs')).create();
        const live=require(path.join(assets,'plugin-files.cjs')).create({current:()=>({...ep,url:'http://127.0.0.1:'+httpServer.address().port,token:'fixture'}),...bridge});
        try{
          const task=method==='readFile'?live.promises.readFile('/workspace/input',{signal:controller.signal})
            :live.promises[method==='smallAppend'?'appendFile':'writeFile']('/workspace/output',Buffer.alloc(method==='writeFile'?1024*1024+1:8),{signal:controller.signal});
          await assert.rejects(task,{name:'AbortError',code:'ABORT_ERR'});
          assert.deepEqual(seen,method==='readFile'?['readFileStart','read','close']:method==='writeFile'?['open','write','close']:[cancelMethod]);
        }finally{await live[Symbol.asyncDispose]();await bridge.close();httpServer.closeAllConnections();await new Promise(resolve=>httpServer.close(resolve));}
      }
      console.log('PASS in-flight HTTP cancellation preserves AbortError, closes handles and never retries a write');
    }finally{
      after=undefined;await wire?.[Symbol.asyncDispose]?.();await transport?.close();
      if(server){server.postMessage('close');await once(server,'exit');}
      await view[Symbol.asyncDispose]();await backend.close();
      assert.equal(path.dirname(path.resolve(root)),base);assert(path.basename(root).startsWith('sugar-plugin-file-io-'));
      fs.rmSync(root,{recursive:true,force:true});
    }
  }
  main().catch(error=>{console.error(error);process.exitCode=1;});
