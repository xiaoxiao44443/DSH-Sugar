'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const v8=require('node:v8');
const assets=process.env.SUGAR_PLUGIN_TEST_ASSETS || path.resolve(__dirname,'../app/src/main/assets/guest');
const filename=path.join(assets,'plugin-file-transport.cjs');
const source=fs.readFileSync(filename,'utf8');
const endpoint={url:'http://127.0.0.1:12345',token:'test'};
const operation={method:'writeFile',args:['/workspace/file',Buffer.from('data')],writable:true};

// Drive publication order explicitly: no real sleeps or wall-clock thresholds.
// The production source runs unchanged; only its worker, clock and wait primitive are controlled.
function fixture(plans){
  const counts={workers:0,posts:0,waits:0,backoffs:0,closed:0,terminated:0};
  let now=0,active;
  const publish=()=>active.port.peer.queue.push({message:v8.serialize(active.plan.envelope)});
  class Worker {
    constructor(){counts.workers++;}
    on(){return this;}
    unref(){}
    postMessage(request){
      const plan=plans[counts.posts++];assert(plan,'A request must never be retried');
      active={...request,plan};
      if(plan.phase==='initial')publish();
    }
    terminate(){counts.terminated++;return 0;}
  }
  class MessageChannel {
    constructor(){
      this.port1={queue:[],close(){counts.closed++;}};
      this.port2={peer:this.port1};
    }
  }
  const workerThreads={Worker,isMainThread:true,MessageChannel,receiveMessageOnPort:port=>port.queue.shift()};
  const atomics={load:Atomics.load,wait(state,index,value,timeout){
    if(state===active.state){
      counts.waits++;
      if(active.plan.phase==='timeout'){now+=timeout;return 'timed-out';}
      if(state[0]!==value)return 'not-equal';
      state[0]=1;
      if(active.plan.phase==='notify')publish();
      return 'ok';
    }
    counts.backoffs++;
    assert.equal(timeout,1,'Only the existing bounded backoff is allowed');
    if(active.plan.phase==='delayed')publish();
    now+=timeout;return 'timed-out';
  }};
  const exports={};
  vm.compileFunction(source,['require','exports','__filename','Atomics','Date'],{filename})(
    name=>name==='node:worker_threads'?workerThreads:require(name),exports,filename,atomics,{now:()=>now});
  return {bridge:exports.create(),counts,get now(){return now;}};
}
const bytes=Buffer.from([0,128,255,1]);
let passed=0;
function check(name,fn){fn();passed++;console.log('PASS',name);}
check('sync transport consumes an already queued packet without waiting',()=>{
  const f=fixture([{phase:'initial',envelope:{result:bytes}}]);
  assert.deepEqual(f.bridge.requestSync(endpoint,operation),bytes);
  assert.equal(f.counts.waits,0);assert.equal(f.counts.backoffs,0);assert.equal(f.counts.closed,1);
  f.bridge.close();assert.equal(f.counts.terminated,1);
});
check('sync transport consumes a notified packet without the 1 ms backoff',()=>{
  const f=fixture([{phase:'notify',envelope:{result:bytes}}]);
  assert.deepEqual(f.bridge.requestSync(endpoint,operation),bytes);
  assert.equal(f.counts.waits,1);assert.equal(f.counts.backoffs,0);assert.equal(f.counts.closed,1);
  f.bridge.close();
});
check('sync transport retains backoff when notification precedes the packet',()=>{
  const f=fixture([{phase:'delayed',envelope:{result:bytes}}]);
  assert.deepEqual(f.bridge.requestSync(endpoint,operation),bytes);
  assert.equal(f.counts.backoffs,1);assert.equal(f.counts.posts,1);assert.equal(f.counts.closed,1);
  f.bridge.close();
});
check('sync transport preserves remote errors and reuses its worker after failure',()=>{
  const detail={message:'denied',code:'EACCES',syscall:'write',path:'/workspace/file'};
  const f=fixture([{phase:'notify',envelope:{error:detail}},{phase:'delayed',envelope:{result:bytes}}]);
  assert.throws(()=>f.bridge.requestSync(endpoint,operation),detail);
  assert.equal(f.counts.backoffs,0);assert.equal(f.counts.closed,1);
  assert.deepEqual(f.bridge.requestSync(endpoint,operation),bytes);
  assert.equal(f.counts.workers,1);assert.equal(f.counts.backoffs,1);assert.equal(f.counts.closed,2);
  f.bridge.close();
});
check('sync transport keeps its 35 s deadline and never retries an ambiguous write',()=>{
  const f=fixture([{phase:'timeout'}]);
  assert.throws(()=>f.bridge.requestSync(endpoint,operation),error=>error.code==='ETIMEDOUT'&&error.message.includes('result is unknown'));
  assert.equal(f.now,35000);assert.equal(f.counts.posts,1);assert.equal(f.counts.backoffs,0);assert.equal(f.counts.closed,1);
  f.bridge.close();
});
console.log('plugin file transport: '+passed+' deterministic publication, error and deadline checks passed');
