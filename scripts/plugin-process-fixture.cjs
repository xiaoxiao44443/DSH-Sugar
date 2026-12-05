'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const http=require('node:http'), cp=require('node:child_process'), fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {serialize,deserialize}=require('node:v8');
const {Readable}=require('node:stream');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'sugar-plugin-proc-review-'));
const backend=require(path.join(workerData.assets,'plugin-files-worker.cjs')).createBackend({root});
const live=new Map(),audit=[];
// Exercise the production worker's framing/IPC/stdio code with real local children.
// Only the launcher is replaced: Android ownership and its filesystem mapping are
// covered on-device, not implied by this portable HTTP regression fixture.
const processes=require(path.join(workerData.assets,'project-process-worker.cjs')).create({launch(spec,internals){
 const argv=[...spec.argv];let command=argv.shift();
 if(command==='/bin/sh'&&process.platform==='win32'){command='powershell.exe';argv.splice(0,1,'-NoProfile','-Command');}
 const c=(internals?.spawn??cp.spawn)(command,argv,{cwd:root,env:{...process.env,...spec.env},stdio:[spec.stdio.stdin,'pipe','pipe'],windowsHide:true});
 const key=Symbol();live.set(key,c);
 const closed=new Promise(resolve=>c.once('close',()=>{live.delete(key);audit.push({kind:'child-close',pid:c.pid});resolve();}));
 const done=new Promise((resolve,reject)=>{c.once('error',reject);c.once('exit',(exitCode,signal)=>{live.delete(key);audit.push({kind:'child-exit',pid:c.pid,exitCode,signal});resolve({exitCode,signal});});});
 const stop=()=>{if(c.exitCode===null&&c.signalCode===null)c.kill();};
 return {pid:c.pid,stdin:c.stdin,stdout:c.stdout,stderr:c.stderr,done,terminate:stop,terminateForHostExit:stop,waitForExit:()=>closed};
}});
const server=http.createServer(async(req,res)=>{
 try {
  if(req.headers.authorization!=='Bearer review-only'){res.writeHead(403).end();return;}
  const chunks=[];for await(const c of req)chunks.push(c);const bytes=Buffer.concat(chunks);
  if(req.url==='/plugin-fs'){
   let out;try{out={result:await backend.execute(deserialize(bytes))};}catch(e){out={error:{message:e.message,code:e.code,path:e.path}};}
   res.writeHead(200).end(serialize(out));return;
  }
  const input=JSON.parse(bytes);
  if(req.url==='/process/start')audit.push({kind:'start',spec:input.spec});
  else if(req.url==='/process/op')audit.push({kind:'op',op:input.op});
  await processes.handle(Object.assign(Readable.from([bytes]),{method:req.method}),res,req.url);
 }catch(e){res.writeHead(500).end(JSON.stringify({error:{message:e.message}}));}
});
server.listen(0,'127.0.0.1',()=>parentPort.postMessage({url:'http://127.0.0.1:'+server.address().port,token:'review-only',root}));
parentPort.on('message',async m=>{
 if(m==='audit')parentPort.postMessage({audit,live:[...live.values()].map(child=>child.pid)});
 if(m==='close'){for(const c of live.values())c.kill();server.close();server.closeAllConnections();await backend.close();if(!path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep+'sugar-plugin-proc-review-'))throw Error('unsafe cleanup');fs.rmSync(root,{recursive:true,force:true});parentPort.close();}
});
