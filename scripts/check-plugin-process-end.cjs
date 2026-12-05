'use strict';
// Production worker lifecycle with real local children, using the same launcher
// seam as plugin-process-fixture.cjs. Android process containment is tested there.
const assert=require('node:assert/strict'),http=require('node:http'),cp=require('node:child_process');
const path=require('node:path'),{randomUUID}=require('node:crypto'),{once}=require('node:events');
const assets=process.env.SUGAR_PLUGIN_TEST_ASSETS??path.resolve(__dirname,'../app/src/main/assets/guest');
const owned=new Set();let activeChild;
const processes=require(path.join(assets,'project-process-worker.cjs')).create({launch(spec,internals){
  const child=(internals?.spawn??cp.spawn)(spec.argv[0],spec.argv.slice(1),{
    stdio:['ignore','pipe','pipe'],windowsHide:true
  });
  owned.add(child);activeChild=child;
  const closed=new Promise(resolve=>child.once('close',()=>{owned.delete(child);resolve();}));
  const done=new Promise((resolve,reject)=>{
    child.once('error',reject);child.once('exit',(exitCode,signal)=>resolve({exitCode,signal}));
  });
  const stop=()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');};
  return {pid:child.pid,stdout:child.stdout,stderr:child.stderr,stdin:child.stdin,done,
    terminate:stop,terminateForHostExit:stop,waitForExit:()=>closed};
}});
const server=http.createServer((req,res)=>{
  if(req.headers.authorization!=='Bearer end-fixture'){res.writeHead(403).end();return;}
  processes.handle(req,res,req.url).catch(error=>{
    res.writeHead(500,{'Content-Type':'application/json'}).end(JSON.stringify({error:{message:error.message}}));
  });
});
async function main(){
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const post=(route,body,authorized=true)=>fetch(base+route,{method:'POST',
    headers:{'Content-Type':'application/json',Authorization:authorized?'Bearer end-fixture':'Bearer invalid'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
  async function op(id,kind,name,status=200,authorized=true){
    const response=await post('/process/op',{id,op:kind,name,data:Buffer.from('late').toString('base64')},authorized);
    const body=await response.text();assert.equal(response.status,status,kind+' '+name+': '+body);
    return body;
  }
  async function start(source,{id=randomUUID(),extra='pipe'}={}){
    const response=await post('/process/start',{id,terminal:false,spec:{
      argv:[process.execPath,'-e',source],cwd:'/',env:{},graceMs:1000,
      stdio:{stdin:'ignore',stdout:'pipe',stderr:'pipe'},
      bridge:{stdio:['ignore','pipe','pipe',extra],serialization:'json'}
    }});
    assert.equal(response.status,200);
    const frames=response.text().then(text=>text.trim().split('\n').map(JSON.parse));
    return {id,child:activeChild,async finish(exitCode=0){
      const events=await frames;assert.equal(events.find(e=>e.type==='exit').outcome.exitCode,exitCode);
      assert.equal(processes.hasActive(),false);return events;
    }};
  }
  try{
    const eof=await start("const fs=require('node:fs');fs.writeSync(3,'extra');fs.closeSync(3);setTimeout(()=>process.exit(0),700);");
    const stream=eof.child.stdio[3];
    if(!stream.readableEnded)await once(stream,'end',{signal:AbortSignal.timeout(3000)});
    assert.equal(eof.child.exitCode,null);
    await op(eof.id,'end','fd:3');await op(eof.id,'end','fd:3');
    await op(eof.id,'data','fd:3',500);await op(eof.id,'end','fd:4',500);await op(eof.id,'end','stdin',500);
    const frames=await eof.finish();
    assert.equal(Buffer.concat(frames.filter(f=>f.type==='data'&&f.name==='fd:3').map(f=>Buffer.from(f.data,'base64'))).toString(),'extra');
    console.log('PASS normal remote EOF and repeated END retain success; DATA/unknown/ignored pipes reject');

    const duplicate=await start("setTimeout(()=>process.exit(0),700);");
    await op(duplicate.id,'end','fd:3');await op(duplicate.id,'end','fd:3');await op(duplicate.id,'data','fd:3',500);
    await duplicate.finish();
    await op(duplicate.id,'end','fd:3');await op(duplicate.id,'end','fd:3');
    await op(duplicate.id,'data','fd:3',500);await op(duplicate.id,'end','fd:4',500);await op(duplicate.id,'end','stdin',500);
    await op(randomUUID(),'end','fd:3',500);await op(duplicate.id,'end','fd:3',403,false);
    console.log('PASS late END after range is limited to owned pipe names and still requires endpoint authorization');

    const reused=await start("setTimeout(()=>process.exit(0),200);",{id:duplicate.id,extra:'ignore'});
    await op(reused.id,'end','fd:3',500);await reused.finish();await op(reused.id,'end','fd:3',500);
    console.log('PASS reused command ID cannot inherit prior pipe ownership, during or after execution');

    const stopped=await start("setInterval(()=>{},1000);");
    await op(stopped.id,'kill');await stopped.finish(null);await op(stopped.id,'end','fd:3',500);
    console.log('PASS cancelled commands do not receive normal-completion EOF grace');
  }finally{
    const pending=[...owned].map(child=>once(child,'close'));
    for(const child of owned)child.kill('SIGKILL');await Promise.all(pending);
    server.closeAllConnections();server.close();await once(server,'close');
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
