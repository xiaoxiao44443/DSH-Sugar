'use strict';
const assert=require('node:assert/strict'),{Worker}=require('node:worker_threads'),{once}=require('node:events');
const {promisify}=require('node:util'),path=require('node:path'),fs=require('node:fs');
require('./check-plugin-file-transport.cjs');
async function main(){
 const assets=process.env.SUGAR_PLUGIN_TEST_ASSETS??path.resolve(__dirname,'../app/src/main/assets/guest');
 const server=new Worker(path.join(__dirname,'plugin-process-fixture.cjs'),{workerData:{assets}});
 const [endpoint]=await once(server,'message');let current=endpoint;
 const proc=require(path.join(assets,'plugin-process.cjs')).create({current:()=>current});
 const transport=require(path.join(assets,'plugin-file-transport.cjs')).create();
 const results=[];
 async function check(name,fn){try{await fn();results.push({name,ok:true});console.log('PASS',name);}catch(e){results.push({name,ok:false,error:e.stack});console.log('FAIL',name,e.stack);}}
 const globalProc=require(path.join(assets,'plugin-process.cjs')).create({current:()=>undefined,globalEndpoint:()=>({...endpoint,global:true})});
 const marketOptions={cwd:'/home/sugar/.dsh',detached:true,stdio:['ignore','pipe','pipe']};
 async function audit(){const reply=once(server,'message');server.postMessage('audit');return (await reply)[0];}
 async function output(child){
  const out=[],err=[];child.stdout?.on('data',b=>out.push(b));child.stderr?.on('data',b=>err.push(b));
  const [code,signal]=await once(child,'close',{signal:AbortSignal.timeout(6000)});
  return {code,signal,stdout:Buffer.concat(out).toString(),stderr:Buffer.concat(err).toString()};
 }
 async function noLiveProcesses(){
  const deadline=Date.now()+3000;
  do{if((await audit()).live.length===0)return;await new Promise(resolve=>setTimeout(resolve,25));}while(Date.now()<deadline);
  assert.deepEqual((await audit()).live,[],'closing the carrier must terminate its remote process');
 }
 try{
  await check('transport async raw image bytes',async()=>{const b=Buffer.from([137,80,78,71,0,255]);await transport.request(endpoint,{method:'writeFile',args:['/workspace/image.png',b],writable:true});assert.deepEqual(await transport.request(endpoint,{method:'readFile',args:['/workspace/image.png']}),b);});
  await check('transport sync Worker returns bytes and errors',()=>{assert.deepEqual(transport.requestSync(endpoint,{method:'readFile',args:['/workspace/image.png']}),Buffer.from([137,80,78,71,0,255]));assert.throws(()=>transport.requestSync(endpoint,{method:'writeFile',args:['/workspace/no','no'],writable:false}),{code:'EACCES'});});
  await check('spawn bootstrap and stdin separation',async()=>{const c=proc.spawn(process.execPath,['-e','let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{process.stdout.write(s.toUpperCase());process.stderr.write("err");});']);const out=[],err=[];c.stdout.on('data',x=>out.push(x));c.stderr.on('data',x=>err.push(x));c.stdin.end('hello');assert.equal((await once(c,'close'))[0],0);assert.equal(Buffer.concat(out).toString(),'HELLO');assert.equal(Buffer.concat(err).toString(),'err');});
  await check('execFile promisify preserves stdout stderr',async()=>{const result=await promisify(proc.execFile)(process.execPath,['-e','process.stdout.write("out");process.stderr.write("err")']);assert.deepEqual(result,{stdout:'out',stderr:'err'});});
  await check('execFileSync output and exit status',()=>{assert.equal(proc.execFileSync(process.execPath,['-e','process.stdout.write("sync")'],{encoding:'utf8'}),'sync');assert.throws(()=>proc.execFileSync(process.execPath,['-e','process.exit(7)']),e=>e.status===7);});
  await check('exec and execSync shell mode',async()=>{assert.equal((await promisify(proc.exec)('echo shell-ok')).stdout.trim(),'shell-ok');assert.equal(proc.execSync('echo sync-shell',{encoding:'utf8'}).trim(),'sync-shell');});
  await check('spawnSync combines input after bootstrap',()=>{const result=proc.spawnSync(process.execPath,['-e','process.stdin.pipe(process.stdout)'],{input:'hello-sync',encoding:'utf8'});assert.equal(result.status,0);assert.equal(result.stdout,'hello-sync');});
  await check('async timeout terminates shim',async()=>{const t=Date.now();const c=proc.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{timeout:400});c.stdin.end();await once(c,'close');assert(Date.now()-t<3500);});
  await check('spawnSync timeout returns',()=>{const t=Date.now();const result=proc.spawnSync(process.execPath,['-e','setInterval(()=>{},1000)'],{timeout:400});assert.equal(result.error?.code,'ETIMEDOUT');assert(Date.now()-t<3500);});
  await check('AbortSignal settles once and closes process',async()=>{const controller=new AbortController();let count=0;const result=new Promise(resolve=>{proc.execFile(process.execPath,['-e','setInterval(()=>{},1000)'],{signal:controller.signal},error=>{count++;resolve(error);});});setTimeout(()=>controller.abort(),250);const error=await result;assert.equal(error.name,'AbortError');await new Promise(r=>setTimeout(r,100));assert.equal(count,1);});
  await check('maxBuffer reports bounded output error',async()=>{const result=new Promise(resolve=>proc.execFile(process.execPath,['-e','process.stdout.write("a".repeat(200000));setInterval(()=>{},1000)'],{maxBuffer:1024},(error,stdout)=>resolve({error,stdout})));const value=await result;assert.equal(value.error.code,'ERR_CHILD_PROCESS_STDIO_MAXBUFFER');assert(value.stdout.length<=1024);});
  await check('bad file endpoint rejects then sync worker remains usable',async()=>{await assert.rejects(transport.request({...endpoint,url:'https://example.com'},{method:'readFile',args:['/workspace/image.png']}),/Invalid/);assert.throws(()=>transport.requestSync({...endpoint,url:'https://example.com'},{method:'readFile',args:['/workspace/image.png']}),/Invalid/);assert.equal(transport.requestSync(endpoint,{method:'readFile',args:['/workspace/image.png']}).length,6);});
  await check('missing and read-only workspace rejected',()=>{current=undefined;assert.throws(()=>proc.spawn(process.execPath,[]),{code:'EACCES'});current={...endpoint,writable:false};assert.throws(()=>proc.spawn(process.execPath,[]),{code:'EACCES'});current=endpoint;});
  await check('global programs retain a background execution channel',async()=>{const value=await promisify(globalProc.execFile)(process.execPath,['-e','process.stdout.write("global")']);assert.equal(value.stdout,'global');assert.throws(()=>globalProc.spawn(process.execPath,[],{cwd:'/workspace'}),{code:'EACCES'});});
  await check('market global detached spawn writes through the worker and captures output',async()=>{
    const child=globalProc.spawn(process.execPath,['-e',
      'require("node:fs").writeFileSync("market-install.txt","installed");process.stdout.write("install-ok");process.stderr.write("install-note");'],
      {...marketOptions,env:{SUGAR_TEST_SECRET:'hidden',SUCRUNE_TEST_SECRET:'hidden',DSH_TEST_SECRET:'hidden',NODE_OPTIONS:'--invalid-host-option',MARKET_TEST:'visible'}});
    assert.equal(child.stdin,null);assert.equal(child.stdio[0],null);
    assert.deepEqual(await output(child),{code:0,signal:null,stdout:'install-ok',stderr:'install-note'});
    const file=path.join(endpoint.root,'market-install.txt');
    try{assert.equal(fs.readFileSync(file,'utf8'),'installed');}finally{fs.rmSync(file,{force:true});}
    const request=(await audit()).audit.filter(entry=>entry.kind==='start').at(-1).spec;
    assert.equal(request.cwd,'/home/sugar/.dsh');assert.equal(request.stdio.stdin,'ignore');
    assert.equal(request.env.PWD,'/home/sugar/.dsh');assert.equal(request.env.MARKET_TEST,'visible');
    for(const key of ['SUGAR_TEST_SECRET','SUCRUNE_TEST_SECRET','DSH_TEST_SECRET','NODE_OPTIONS'])assert.equal(request.env[key],undefined);
  });
  await check('detached spawnSync retains ignored stdin and nonzero exit output',()=>{
    const script='let n=0;process.stdin.on("data",b=>n+=b.length);process.stdin.on("end",()=>{process.stdout.write("bytes="+n);process.stderr.write("sync-note");process.exit(7);});';
    const result=globalProc.spawnSync(process.execPath,['-e',script],{...marketOptions,input:Buffer.alloc(4096,1),encoding:'utf8'});
    assert.equal(result.error,undefined);assert.equal(result.status,7);assert.equal(result.stdout,'bytes=0');assert.equal(result.stderr,'sync-note');
  });
  await check('detached timeout stops the remote program and leaves the global channel reusable',async()=>{
    const child=globalProc.spawn(process.execPath,['-e','process.stdout.write("timeout-ready");setInterval(()=>{},1000)'],{...marketOptions,timeout:1500});
    const result=await output(child);assert.equal(result.stdout,'timeout-ready');assert(result.code!==0||result.signal);
    await noLiveProcesses();
    assert.equal((await promisify(globalProc.execFile)(process.execPath,['-e','process.stdout.write("reuse-after-timeout")'],{detached:true})).stdout,'reuse-after-timeout');
  });
  await check('detached carrier supports market cancellation and remote cleanup',async()=>{
    const child=globalProc.spawn(process.execPath,['-e','process.stdout.write("kill-ready");setInterval(()=>{},1000)'],marketOptions);
    const done=output(child);let result;
    try{
      const [ready]=await once(child.stdout,'data',{signal:AbortSignal.timeout(3000)});assert.equal(ready.toString(),'kill-ready');
      if(process.platform==='win32')assert(child.kill('SIGTERM'));
      else process.kill(-child.pid,'SIGTERM');
      result=await done;
    }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await done.catch(()=>{});}
    assert(result.code!==0||result.signal);await noLiveProcesses();
    assert.equal((await promisify(globalProc.execFile)(process.execPath,['-e','process.stdout.write("reuse-after-kill")'],{detached:true})).stdout,'reuse-after-kill');
  });
  await check('detached processes preserve workspace choice and read-only restrictions',async()=>{
    let globalCalls=0;let selected=endpoint;
    const scoped=require(path.join(assets,'plugin-process.cjs')).create({current:()=>selected,globalEndpoint:()=>{globalCalls++;return {...endpoint,global:true};}});
    const child=scoped.spawn(process.execPath,['-e','process.stdout.write("workspace")'],{detached:true,stdio:['ignore','pipe','pipe']});
    assert.equal((await output(child)).stdout,'workspace');assert.equal(globalCalls,0);
    assert.equal((await audit()).audit.filter(entry=>entry.kind==='start').at(-1).spec.cwd,'/workspace');
    selected={...endpoint,writable:false};
    for(const spawn of [scoped.spawn,scoped.spawnSync])assert.throws(()=>spawn(process.execPath,[],marketOptions),{code:'EACCES'});
    assert.equal(globalCalls,0,'read-only workspace cannot fall back to a writable global worker');
    for(const cwd of ['/workspace','/workspace/sub','/home/sugar/../../workspace']){
      assert.throws(()=>globalProc.spawn(process.execPath,[],{...marketOptions,cwd}),{code:'EACCES'});
      assert.throws(()=>globalProc.spawnSync(process.execPath,[],{...marketOptions,cwd}),{code:'EACCES'});
    }
    const absent=require(path.join(assets,'plugin-process.cjs')).create({current:()=>undefined});
    assert.throws(()=>absent.spawn(process.execPath,[],marketOptions),{code:'EACCES'});
  });
  await check('ignored stdin keeps the public Node interface',async()=>{const child=proc.spawn(process.execPath,['-e',''],{stdio:'ignore'});assert.equal(child.stdin,null);assert.equal((await once(child,'close'))[0],0);});
  await check('ignored stdin reaches native null device and EOF',async()=>{
    const script='const fs=require("node:fs");const kind=fs.fstatSync(0).isCharacterDevice();let n=0;process.stdin.on("data",b=>n+=b.length);process.stdin.on("end",()=>process.stdout.write(JSON.stringify({kind,n})));';
    const options={stdio:['ignore','pipe','pipe'],encoding:'utf8'};
    const expected=require('node:child_process').spawnSync(process.execPath,['-e',script],options);
    const child=proc.spawn(process.execPath,['-e',script],options);const output=[];child.stdout.on('data',b=>output.push(b));
    assert.equal(child.stdin,null);assert.equal(child.stdio[0],null);assert.equal((await once(child,'close'))[0],0);
    assert.equal(Buffer.concat(output).toString(),expected.stdout);
  });
  await check('ignored sync stdin discards one MiB input without carrier EOF error',()=>{
    const args=['-e','let n=0;process.stdin.on("data",b=>n+=b.length);process.stdin.on("end",()=>process.stdout.write(String(n)))'];
    const options={stdio:['ignore','pipe','pipe'],input:Buffer.alloc(1048576,173),encoding:'utf8'};
    const expected=require('node:child_process').spawnSync(process.execPath,args,options),actual=proc.spawnSync(process.execPath,args,options);
    assert.equal(actual.error,undefined);assert.equal(actual.status,expected.status);assert.equal(actual.stdout,expected.stdout);assert.equal(actual.stdout,'0');
    assert.equal(proc.execFileSync(process.execPath,args,options),expected.stdout);
  });
  await check('ignored sync stdin keeps invalid input validation',()=>{
    for(const api of [proc,require('node:child_process')]){
      assert.throws(()=>api.spawnSync(process.execPath,['-e',''],{stdio:'ignore',input:123}),TypeError);
      assert.throws(()=>api.execFileSync(process.execPath,['-e',''],{stdio:'ignore',input:123}),TypeError);
    }
  });
  await check('execFile continues capturing output when stdio option is ignored',async()=>{
    const args=['-e','process.stdout.write("out");process.stderr.write("err")'],options={stdio:'ignore'};
    assert.deepEqual(await promisify(proc.execFile)(process.execPath,args,options),await promisify(require('node:child_process').execFile)(process.execPath,args,options));
  });
  await check('ordinary one MiB pipe input remains lossless',()=>{
    const input=Buffer.alloc(1048576,173),result=proc.spawnSync(process.execPath,['-e','process.stdin.pipe(process.stdout)'],{input,maxBuffer:2097152});
    assert.equal(result.error,undefined);assert.equal(result.status,0);assert.deepEqual(result.stdout,input);
  });
  await check('ignored stdin retains native spawn exit close order',async()=>{
    async function events(api){const child=api.spawn(process.execPath,['-e','setTimeout(()=>{},20)'],{stdio:'ignore'});const values=[];
      for(const type of ['spawn','exit','close'])child.on(type,()=>values.push(type));await once(child,'close');return values;}
    assert.deepEqual(await events(proc),await events(require('node:child_process')));
  });
  await check('ignored stdin abort emits one error and closes',async()=>{
    const controller=new AbortController(),child=proc.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',signal:controller.signal});let count=0;
    assert.equal(child.stdin,null);const closed=new Promise(resolve=>child.once('close',resolve));child.on('error',error=>{assert.equal(error.name,'AbortError');count++;});
    setTimeout(()=>controller.abort(),250);await closed;assert.equal(count,1);
  });
  await check('unsupported options and APIs fail closed with specific diagnostics',()=>{
    const rejected=(fn,name)=>assert.throws(fn,error=>error.code==='ENOTSUP'&&error.message.includes(name)&&!error.message.includes('requires a workspace'));
    for(const [name,value]of [['uid',0],['gid',0],['windowsVerbatimArguments',true]]){
      for(const api of [proc.spawn,proc.spawnSync])rejected(()=>api(process.execPath,[],{[name]:value}),name);
    }
    for(const stdio of [['pipe','pipe',9],['overlapped','pipe','pipe'],['pipe','pipe','pipe',7]]){
      for(const api of [proc.spawn,proc.spawnSync])rejected(()=>api(process.execPath,[],{stdio}),'stdio');
    }
    rejected(()=>new proc.ChildProcess(),'ChildProcess');rejected(()=>proc.spawnSync(process.execPath,[],{stdio:['pipe','pipe','pipe','ipc']}),'IPC');
  });
 }finally{await transport.close();server.postMessage('close');await once(server,'exit');}
 console.log(JSON.stringify({passed:results.filter(r=>r.ok).length,total:results.length,failures:results.filter(r=>!r.ok)},null,2));
 if(results.some(r=>!r.ok))process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1;});
