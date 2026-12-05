'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Worker}=require('node:worker_threads'),{once}=require('node:events');
async function main(){
  const assets=process.env.SUGAR_PLUGIN_TEST_ASSETS??path.resolve(__dirname,'../app/src/main/assets/guest');
  const server=new Worker(path.join(__dirname,'plugin-process-fixture.cjs'),{workerData:{assets}});
  const [endpoint]=await once(server,'message'),api=require(path.join(assets,'plugin-process.cjs')).create({current:()=>endpoint});
  const results=[],children=new Set();
  function keep(child){children.add(child);child.once('close',()=>children.delete(child));return child;}
  function file(name,source){const filename=path.join(endpoint.root,name);fs.writeFileSync(filename,source);return filename;}
  function message(child){return once(child,'message',{signal:AbortSignal.timeout(5000)}).then(([value])=>value);}
  function closed(child){return once(child,'close',{signal:AbortSignal.timeout(5000)});}
  function send(child,value){return new Promise((resolve,reject)=>child.send(value,error=>error?reject(error):resolve()));}
  async function check(name,fn){try{const value=await fn();results.push({name,ok:true,...value});console.log(value?.skipped?'SKIP':'PASS',name,value?.reason??'');}catch(error){results.push({name,ok:false,error:error.stack});console.log('FAIL',name,error.stack);for(const child of children)child.kill('SIGKILL');}}
  const echo=file('ipc-echo.cjs',`process.on('message',value=>process.send(value));process.on('disconnect',()=>{process.stdout.write('disconnected');});`);
  try{
    await check('fork uses real IPC, round trips JSON and acknowledges send',async()=>{
      const child=keep(api.fork(echo,[],{silent:true}));let out='';child.stdout.on('data',bytes=>out+=bytes);
      const response=message(child);await send(child,{text:'中文',bytes:Buffer.from([1,2])});
      assert.deepEqual(await response,{text:'中文',bytes:{type:'Buffer',data:[1,2]}});
      const end=closed(child),disconnected=once(child,'disconnect');child.disconnect();assert.equal(child.connected,false);
      await disconnected;assert.equal((await end)[0],0);assert.equal(out,'disconnected');
    });
    await check('advanced IPC preserves cycles Map BigInt Buffer and typed arrays',async()=>{
      const child=keep(api.fork(echo,[],{silent:true,serialization:'advanced'}));
      const value={big:123n,map:new Map([['key',7]]),bytes:Buffer.from([0,255]),array:new Uint16Array([65535])};value.self=value;
      const response=message(child);await send(child,value);const result=await response;
      assert.equal(result.self,result);assert.equal(result.big,123n);assert.deepEqual(result.map,value.map);
      assert(Buffer.isBuffer(result.bytes));assert.deepEqual(result.bytes,value.bytes);assert.deepEqual(result.array,value.array);
      const end=closed(child);child.disconnect();assert.equal((await end)[0],0);
    });
    await check('child initiated disconnect reaches the caller once',async()=>{
      const source=file('ipc-close.cjs',`process.send('ready',()=>process.disconnect());`);
      const child=keep(api.fork(source,[],{silent:true})),end=closed(child);let count=0;child.on('disconnect',()=>count++);
      assert.equal(await message(child),'ready');assert.equal((await end)[0],0);assert.equal(count,1);assert.equal(child.connected,false);
      await assert.rejects(send(child,'late'),{code:'ERR_IPC_CHANNEL_CLOSED'});
    });
    await check('spawn can request IPC without fork',async()=>{
      const child=keep(api.spawn(process.execPath,['-e',`process.on('message',v=>process.send(v,()=>process.disconnect()));`],{stdio:['ignore','pipe','pipe','ipc']}));
      const response=message(child),end=closed(child);await send(child,42);assert.equal(await response,42);assert.equal((await end)[0],0);
    });
    await check('additional pipe is duplex and receives parent EOF',async()=>{
      const source=`const s=new(require('node:net').Socket)({fd:3,readable:true,writable:true,allowHalfOpen:true});let text='';s.on('data',b=>text+=b);s.on('end',()=>s.end(text.toUpperCase()));`;
      if(process.platform==='win32'){
        const native=keep(require('node:child_process').spawn(process.execPath,['-e',source],{stdio:['ignore','pipe','pipe','pipe']}));
        const baseline=[];native.stdio[3].on('data',bytes=>baseline.push(bytes));native.stderr.resume();native.stdout.resume();
        const end=closed(native);native.stdio[3].end('duplex 中文');const [code]=await end;
        if(code!==0||Buffer.concat(baseline).toString()!=='DUPLEX 中文')return {skipped:true,reason:'This Windows Node native fd3 duplex baseline fails; validate this case on Linux/Android.'};
      }
      const child=keep(api.spawn(process.execPath,['-e',source],{stdio:['ignore','pipe','pipe','pipe','ignore']}));
      const out=[];child.stdio[3].on('data',bytes=>out.push(bytes));const end=closed(child);child.stdio[3].end('duplex 中文');
      assert.equal((await end)[0],0);assert.equal(Buffer.concat(out).toString(),'DUPLEX 中文');assert.equal(child.stdio[4],null);
    });
    await check('extra pipe and fork IPC coexist at distinct descriptor numbers',async()=>{
      const source=file('ipc-and-pipe.cjs',`const fs=require('node:fs');fs.writeSync(3,'extra');process.on('message',v=>process.send(v,()=>process.disconnect()));`);
      const child=keep(api.fork(source,[],{stdio:['ignore','pipe','pipe','pipe','ipc']}));
      const out=[];child.stdio[3].on('data',bytes=>out.push(bytes));const end=closed(child),response=message(child);
      await send(child,'both');assert.equal(await response,'both');assert.equal((await end)[0],0);assert.equal(Buffer.concat(out).toString(),'extra');
    });
    await check('synchronous additional output pipe is collected',()=>{
      const result=api.spawnSync(process.execPath,['-e',`require('node:fs').writeSync(3,'sync-fd3')`],{stdio:['ignore','pipe','pipe','pipe'],encoding:'utf8',timeout:5000});
      assert.equal(result.error,undefined);assert.equal(result.status,0);assert.equal(result.output[3],'sync-fd3');
    });
    await check('IPC cancellation closes streams and cleans worker state',async()=>{
      const source=file('ipc-wait.cjs',`process.send('ready');setInterval(()=>{},1000);`);
      const controller=new AbortController(),child=keep(api.fork(source,[],{silent:true,signal:controller.signal}));
      let errors=[];child.on('error',error=>errors.push(error));const end=new Promise(resolve=>child.once('close',resolve));
      assert.equal(await message(child),'ready');controller.abort();await end;assert.equal(errors.length,1);assert.equal(errors[0].name,'AbortError');
      await new Promise(resolve=>setTimeout(resolve,100));const audit=once(server,'message');server.postMessage('audit');assert.deepEqual((await audit)[0].live,[]);
    });
    await check('fork options are applied by the actual remote Node process',async()=>{
      const source=file('ipc-options.cjs',`process.send({argv:process.argv.slice(2),flag:process.execArgv,env:process.env.HELLO},()=>process.disconnect());`);
      const child=keep(api.fork(source,['argument'],{silent:true,execArgv:['--no-warnings'],env:{HELLO:'world'}})),end=closed(child);
      assert.deepEqual(await message(child),{argv:['argument'],flag:['--no-warnings'],env:'world'});assert.equal((await end)[0],0);
    });
    await check('unsupported handles, IPC layout and read-only fork fail explicitly',async()=>{
      const child=keep(api.fork(echo,[],{silent:true})),end=closed(child);
      assert.throws(()=>child.send({},{}),{code:'ENOTSUP'});assert.throws(()=>child.send(undefined),{code:'ERR_INVALID_ARG_TYPE'});
      const cyclic={};cyclic.self=cyclic;assert.throws(()=>child.send(cyclic),TypeError);
      assert.throws(()=>api.fork(echo,[],{stdio:'ignore',serialization:'invalid'}),{code:'ERR_INVALID_ARG_VALUE'});
      assert.throws(()=>api.fork(echo,[],{stdio:['pipe','pipe','pipe']}),{code:'ERR_CHILD_PROCESS_IPC_REQUIRED'});
      assert.throws(()=>api.spawn(process.execPath,[],{stdio:['pipe','pipe','pipe','ipc','ipc']}),{code:'ERR_IPC_ONE_PIPE'});
      assert.throws(()=>api.spawn(process.execPath,[],{stdio:['pipe','pipe','pipe','inherit']}),{code:'ENOTSUP'});
      const readonly=require(path.join(assets,'plugin-process.cjs')).create({current:()=>({...endpoint,writable:false})});
      assert.throws(()=>readonly.fork(echo),{code:'EACCES'});child.disconnect();assert.equal((await end)[0],0);
    });
    await check('disconnect drains earlier sends and their callbacks',async()=>{
      const source=file('ipc-disconnect-drain.cjs',`let n=0;process.on('message',()=>n++);process.on('disconnect',()=>process.stdout.write(String(n)));`);
      const child=keep(api.fork(source,[],{silent:true})),end=closed(child);let stdout='';child.stdout.on('data',b=>stdout+=b);
      const sent=[send(child,1),send(child,2),send(child,3)];child.disconnect();assert.equal(child.connected,false);
      await Promise.all(sent);assert.equal((await end)[0],0);assert.equal(stdout,'3');
    });
    await check('failed native IPC capability is cached and rejects before plugin launch',async()=>{
      const marker=path.join(endpoint.root,'probe-count.txt');
      const probe=file('probe-unavailable.cjs',`require('node:fs').appendFileSync(${JSON.stringify(marker)},'x');process.exit(1);`);
      const unavailable=require(path.join(assets,'plugin-process.cjs')).create({current:()=>endpoint,ipcProbe:probe});
      assert.throws(()=>unavailable.fork(echo,[],{silent:true}),error=>error.code==='ENOTSUP'&&error.message.includes('runtime native channel unavailable'));
      assert.throws(()=>unavailable.spawn(process.execPath,[],{stdio:['ignore','pipe','pipe','ipc']}),{code:'ENOTSUP'});
      assert.equal(fs.readFileSync(marker,'utf8'),'x');
      assert.equal(unavailable.spawnSync(process.execPath,['-e','process.stdout.write("plain")'],{encoding:'utf8'}).stdout,'plain');
    });
    await check('remote IPC startup errors close the carrier and preserve the error code',async()=>{
      const child=keep(api.fork(echo,[],{silent:true,execPath:path.join(endpoint.root,'missing-node')}));
      const errors=[];child.on('error',error=>errors.push(error));const end=new Promise(resolve=>child.once('close',resolve));
      await end;assert.equal(errors.length,1);assert.equal(errors[0].code,'ENOENT');
    });
  }finally{
    for(const child of children)child.kill('SIGKILL');
    server.postMessage('close');await once(server,'exit');
  }
  console.log(JSON.stringify({passed:results.filter(x=>x.ok&&!x.skipped).length,total:results.length,skipped:results.filter(x=>x.skipped),failures:results.filter(x=>!x.ok)},null,2));
  if(results.some(x=>!x.ok))process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
