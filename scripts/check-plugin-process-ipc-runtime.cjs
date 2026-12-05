'use strict';
// Linux/Android integration: use the production pinned DSH launcher, without
// replacing its spawn seam. Package its existing dependencies beside the worker.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {once}=require('node:events');
if(!isMainThread){
  const processes=require(path.join(workerData.assets,'project-process-worker.cjs')).create();
  const server=require('node:http').createServer((req,res)=>{
    if(req.headers.authorization!=='Bearer ipc-fixture'){res.writeHead(403).end();return;}
    processes.handle(req,res,req.url).catch(error=>res.writeHead(500).end(JSON.stringify({error:{message:error.message,code:error.code}})));
  });
  server.listen(0,'127.0.0.1',()=>parentPort.postMessage({url:'http://127.0.0.1:'+server.address().port,token:'ipc-fixture',id:'ipc-runtime',envId:'ipc-runtime',writable:true}));
  parentPort.on('message',message=>{
    if(message==='audit')parentPort.postMessage({active:processes.hasActive()});
    if(message==='close'){server.closeAllConnections();server.close();parentPort.close();}
  });
}else main().catch(error=>{console.error(error.stack);process.exitCode=1;});

async function main(){
  assert.equal(process.platform,'linux','Run this integration inside the Linux guest');
  const assets=process.env.SUGAR_PLUGIN_TEST_ASSETS||path.resolve(__dirname,'../app/src/main/assets/guest');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sugar-ipc-runtime-'));
  const server=new Worker(__filename,{workerData:{assets}}),[endpoint]=await once(server,'message');
  const api=require(path.join(assets,'plugin-process.cjs')).create({current:()=>endpoint});
  const children=new Set(),rows=[],diagnostics=[];
  const keep=child=>{
    children.add(child);const diagnostic={pid:child.pid,stderr:''};diagnostics.push(diagnostic);
    child.stderr?.on('data',bytes=>{diagnostic.stderr=(diagnostic.stderr+bytes).slice(-8192);});
    child.once('close',()=>children.delete(child));return child;
  };
  const file=(name,source)=>{const value=path.join(root,name);fs.writeFileSync(value,source);return value;};
  const send=(child,value)=>new Promise((resolve,reject)=>child.send(value,error=>error?reject(error):resolve()));
  const message=child=>once(child,'message',{signal:AbortSignal.timeout(15000)}).then(([value])=>value);
  const closed=child=>{const promise=once(child,'close',{signal:AbortSignal.timeout(20000)});promise.catch(()=>{});return promise;};
  async function idle(){
    for(let index=0;index<100;index++){
      const reply=once(server,'message');server.postMessage('audit');
      if(!(await reply)[0].active)return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('Production worker retained a live command');
  }
  async function check(name,run){
    try{await run();await idle();rows.push({name,ok:true});console.log('PASS '+name);}
    catch(error){throw new Error('case='+name+'; '+error.message+'; children='+JSON.stringify(diagnostics),{cause:error});}
  }
  const echo=file('echo.cjs',"process.on('message',value=>process.send(value));process.on('disconnect',()=>process.stdout.write('disconnected'));" );
  async function finish(child){const end=closed(child);child.disconnect();assert.equal((await end)[0],0);}
  try{
    await check('json-ack-and-disconnect',async()=>{
      const child=keep(api.fork(echo,[],{silent:true}));let output='';child.stdout.on('data',b=>output+=b);
      const reply=message(child);await send(child,{text:'中文',bytes:Buffer.from([1,2])});
      assert.deepEqual(await reply,{text:'中文',bytes:{type:'Buffer',data:[1,2]}});await finish(child);assert.equal(output,'disconnected');
    });
    await check('advanced-types-and-large-message',async()=>{
      const child=keep(api.fork(echo,[],{silent:true,serialization:'advanced'}));
      const value={big:123n,map:new Map([['key',7]]),bytes:Buffer.alloc(512*1024,173),array:new Uint16Array([65535])};value.self=value;
      const reply=message(child);await send(child,value);const result=await reply;
      assert.equal(result.self,result);assert.equal(result.big,value.big);assert.deepEqual(result.map,value.map);
      assert(Buffer.isBuffer(result.bytes));assert.deepEqual(result.bytes,value.bytes);assert.deepEqual(result.array,value.array);await finish(child);
    });
    await check('concurrent-channels-stay-independent',async()=>{
      const a=keep(api.fork(echo,[],{silent:true})),b=keep(api.fork(echo,[],{silent:true}));
      const ra=message(a),rb=message(b);await Promise.all([send(a,'alpha'),send(b,'beta')]);
      assert.equal(await ra,'alpha');assert.equal(await rb,'beta');await Promise.all([finish(a),finish(b)]);
    });
    await check('child-disconnect-and-send-after-close',async()=>{
      const source=file('disconnect.cjs',"process.send('ready',()=>process.disconnect());");
      const child=keep(api.fork(source,[],{silent:true})),end=closed(child);let count=0;child.on('disconnect',()=>count++);
      assert.equal(await message(child),'ready');assert.equal((await end)[0],0);assert.equal(count,1);assert.equal(child.connected,false);
      await assert.rejects(send(child,'late'),{code:'ERR_IPC_CHANNEL_CLOSED'});
    });
    await check('extra-pipe-and-ipc-coexist',async()=>{
      const source=file('extra.cjs',"require('node:fs').writeSync(3,'extra');process.on('message',v=>process.send(v,()=>process.disconnect()));");
      const child=keep(api.spawn(process.execPath,[source],{stdio:['ignore','pipe','pipe','pipe','ipc']}));
      let output='';child.stdio[3].on('data',b=>output+=b);const reply=message(child),end=closed(child);
      await send(child,'both');assert.equal(await reply,'both');assert.equal((await end)[0],0);assert.equal(output,'extra');
    });
    await check('disconnect-drains-earlier-sends',async()=>{
      const source=file('drain.cjs',"let n=0;process.on('message',()=>n++);process.on('disconnect',()=>process.stdout.write(String(n)));" );
      const child=keep(api.fork(source,[],{silent:true})),end=closed(child);let output='';child.stdout.on('data',b=>output+=b);
      const sent=[send(child,1),send(child,2),send(child,3)];child.disconnect();await Promise.all(sent);assert.equal((await end)[0],0);assert.equal(output,'3');
    });
    await check('abort-cleans-command-and-allows-reuse',async()=>{
      const source=file('wait.cjs',"process.send('ready');setInterval(()=>{},1000);" ),controller=new AbortController();
      const child=keep(api.fork(source,[],{silent:true,signal:controller.signal})),errors=[];
      child.on('error',error=>errors.push(error));
      const end=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Abort close timed out')),20000);child.once('close',()=>{clearTimeout(timer);resolve();});});
      assert.equal(await message(child),'ready');controller.abort();await end;assert.equal(errors.length,1);assert.equal(errors[0].name,'AbortError');await idle();
      const next=keep(api.fork(echo,[],{silent:true})),reply=message(next);await send(next,'reused');assert.equal(await reply,'reused');await finish(next);
    });
    await check('fork-options-and-explicit-boundaries',async()=>{
      const source=file('options.cjs',"process.send({args:process.argv.slice(2),flags:process.execArgv,value:process.env.IPC_VALUE},()=>process.disconnect());" );
      const child=keep(api.fork(source,['argument'],{silent:true,execArgv:['--no-warnings'],env:{IPC_VALUE:'fixture'}})),end=closed(child);
      assert.deepEqual(await message(child),{args:['argument'],flags:['--no-warnings'],value:'fixture'});assert.equal((await end)[0],0);
      const readonly=require(path.join(assets,'plugin-process.cjs')).create({current:()=>({...endpoint,writable:false})});
      assert.throws(()=>readonly.fork(echo),{code:'EACCES'});
      const open=keep(api.fork(echo,[],{silent:true}));assert.throws(()=>open.send({},{}),{code:'ENOTSUP'});await finish(open);
    });
  }finally{
    const pending=[...children].map(child=>new Promise(resolve=>child.once('close',resolve)));
    for(const child of children)child.kill('SIGKILL');
    await Promise.race([Promise.all(pending),new Promise(resolve=>{const t=setTimeout(resolve,10000);t.unref();})]);
    await idle();const exit=once(server,'exit');server.postMessage('close');await exit;
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert(path.basename(root).startsWith('sugar-ipc-runtime-'));fs.rmSync(root,{recursive:true,force:true});
  }
  console.log(JSON.stringify({ok:true,kind:'sugar-plugin-ipc',checks:rows.length,rows,productionLauncher:true}));
}
