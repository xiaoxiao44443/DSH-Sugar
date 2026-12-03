'use strict';
const assert=require('node:assert/strict');
const {AsyncLocalStorage}=require('node:async_hooks');
const {createHash}=require('node:crypto');
const fsNative=require('node:fs');
const started=Date.now();
const progress=(phase,index=-1,detail={})=>fsNative.writeSync(1,JSON.stringify({
  kind:'sugar-acceptance-progress',phase,workspaceIndex:index,elapsedMs:Date.now()-started,...detail
})+'\n');
const safeError=error=>({errorType:/^[A-Za-z][A-Za-z0-9]*$/.test(error?.name)?error.name:'Error',
  errorCode:/^[A-Z0-9_]+$/.test(String(error?.code))?String(error.code):'UNCLASSIFIED'});
progress('fixture-entered');
const secret=process.env.SUGAR_ACCEPTANCE_ENDPOINTS;
delete process.env.SUGAR_ACCEPTANCE_ENDPOINTS;
const config=JSON.parse(secret);
assert.equal(config.endpoints.length,2);
assert(/^runtime-acceptance-[a-f0-9]{16,40}$/.test(config.prefix));
const scope=new AsyncLocalStorage();
const transport=require('/opt/sugar/plugin-file-transport.cjs').create();
const current=()=>scope.getStore();
const fs=require('/opt/sugar/plugin-files.cjs').create({current,request:transport.request,requestSync:transport.requestSync});
const proc=require('/opt/sugar/plugin-process.cjs').create({current});
progress('modules-loaded');
const directory='/workspace/'+config.prefix;
let checks=0;
const check=(condition)=>{assert(condition);checks++;};
const endpoints=config.endpoints.map((ep,index)=>({...ep,writable:true,index}));
const created=new Set();
const finishChild=(child,label,index)=>new Promise((resolve,reject)=>{
  let stdout='',stderr='',failure,forced=false;
  child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);
  child.once('spawn',()=>progress(label+'-spawned',index));
  child.once('exit',()=>progress(label+'-exited',index));
  child.on('error',error=>{
    failure??=error;progress(label+'-error',index,safeError(error));
    // A failed signal is an error without an exit. Do not abandon the owned shim
    // or race file cleanup against a child that still has live stdio handles.
    if(!forced&&child.pid&&child.exitCode===null&&child.signalCode===null){
      forced=true;progress(label+'-cleanup-kill',index);child.kill('SIGKILL');
    }
  });
  child.once('close',(code,signal)=>{
    progress(label+'-closed',index,{exitCode:code,signal:signal??null,stdoutBytes:Buffer.byteLength(stdout),stderrBytes:Buffer.byteLength(stderr)});
    if(failure)reject(failure);else resolve({code,signal,stdout,stderr});
  });
});
(async()=>{
  try {
    const outcomes=await Promise.allSettled(endpoints.map(ep=>scope.run(ep,async()=>{
      progress('directory-create',ep.index);
      assert.throws(()=>fs.statSync(directory),{code:'ENOENT'});
      fs.mkdirSync(directory);created.add(ep.id);
      const text='workspace-'+ep.index;
      progress('sync-file-roundtrip',ep.index);
      fs.writeFileSync(directory+'/same-name.txt',text);
      check(fs.readFileSync(directory+'/same-name.txt','utf8')===text);
      const bytes=Buffer.alloc(1048593);for(let n=0;n<bytes.length;n++)bytes[n]=(n*31+ep.index)&255;
      progress('async-large-write',ep.index);
      await fs.promises.writeFile(directory+'/bytes.bin',bytes);
      progress('async-large-read',ep.index);
      const read=await fs.promises.readFile(directory+'/bytes.bin');
      check(createHash('sha256').update(read).digest('hex')===createHash('sha256').update(bytes).digest('hex'));
      progress('metadata-and-sync-fd',ep.index);
      const st=fs.statSync(directory+'/bytes.bin');check(st.isFile()&&st.size===bytes.length&&st.mtime instanceof Date);
      const fd=fs.openSync(directory+'/handle.bin','w+');
      try{check(fs.writeSync(fd,Buffer.from(text),0,text.length,0)===text.length);check(fs.fstatSync(fd).size===text.length);}
      finally{fs.closeSync(fd);}
      assert.throws(()=>fs.fstatSync(fd),{code:'EBADF'});checks++;
      progress('async-fd',ep.index);
      const handle=await fs.promises.open(directory+'/handle.bin','r');
      try{check((await handle.stat()).size===text.length);}finally{await handle.close();}
      progress('opendir-iteration',ep.index);
      const entries=[];for await(const entry of await fs.promises.opendir(directory))entries.push(entry.name);
      check(entries.includes('same-name.txt')&&entries.includes('bytes.bin')&&entries.includes('handle.bin'));
      progress('glob-iteration',ep.index);
      const matches=[];for await(const match of fs.promises.glob(directory+'/*.txt'))matches.push(match);
      check(matches.some(match=>match.endsWith('/same-name.txt')));
      progress('readonly-checks',ep.index);
      await scope.run({...ep,writable:false},async()=>{
        check(fs.readFileSync(directory+'/same-name.txt','utf8')===text);
        assert.throws(()=>fs.writeFileSync(directory+'/forbidden.txt','no'),{code:'EACCES'});checks++;
        await assert.rejects(fs.promises.writeFile(directory+'/forbidden2.txt','no'),{code:'EACCES'});checks++;
        assert.throws(()=>proc.spawn('/usr/bin/node',['-e','process.exit(0)']),{code:'EACCES'});checks++;
      });
      progress('project-child-start',ep.index);
      const child=proc.spawn('/usr/bin/node',['-e',
        "const fs=require('node:fs');const p=process.argv[1];const text=fs.readFileSync(p+'/same-name.txt','utf8');fs.writeFileSync(p+'/child.txt',text);process.stdout.write(text);",
        directory],{cwd:'/workspace'});
      const done=finishChild(child,'project-child',ep.index);child.stdin.end();
      const result=await done;check(result.code===0&&result.signal===null&&result.stderr===''&&result.stdout===text);
      progress('post-child-file-checks',ep.index);
      check(await fs.promises.readFile(directory+'/child.txt','utf8')===text);
      check(fs.readFileSync(directory+'/same-name.txt','utf8')===text);
      progress('workspace-complete',ep.index);
    }).catch(error=>{progress('workspace-failed',ep.index,safeError(error));throw error;})));
    const rejected=outcomes.filter(outcome=>outcome.status==='rejected');
    if(rejected.length)throw new AggregateError(rejected.map(outcome=>outcome.reason),'Workspace checks failed');
    // A facade FD is bound to its creating workspace even when both paths have the same name.
    progress('cross-workspace-fd');
    const a=endpoints[0],b=endpoints[1];
    const fd=scope.run(a,()=>fs.openSync(directory+'/same-name.txt','r'));
    try{scope.run(b,()=>{assert.throws(()=>fs.fstatSync(fd),{code:'EACCES'});checks++;});}
    finally{scope.run(a,()=>fs.closeSync(fd));}
    await scope.run(a,async()=>{
      progress('cancel-child-start',a.index);
      // Plain executePath's direct-child signal API supports SIGKILL; default
      // SIGTERM is a separately recorded baseline limitation, not this test's
      // subject. Confirm the remote program ran before timeout kills its shim.
      const child=proc.spawn('/usr/bin/node',['-e','process.stdout.write("cancel-ready");setInterval(()=>{},1000)'],{timeout:5000,killSignal:'SIGKILL'});
      const finished=finishChild(child,'cancel-child',a.index);child.stdin.end();
      const result=await finished;check(result.code===null&&result.signal==='SIGKILL'&&result.stdout==='cancel-ready');
      progress('reuse-child-start',a.index);
      const retry=proc.spawn('/usr/bin/node',['-e','process.stdout.write("reuse-ok")']);
      const done=finishChild(retry,'reuse-child',a.index);retry.stdin.end();const fresh=await done;
      check(fresh.code===0&&fresh.signal===null&&fresh.stdout==='reuse-ok'&&fresh.stderr==='');
      check(fs.statSync(directory+'/same-name.txt').isFile());
    });
  } finally {
    const failures=[];
    for(const ep of endpoints)if(created.has(ep.id)) {
      progress('workspace-cleanup',ep.index);
      try{await scope.run(ep,async()=>{await fs.promises.rm(directory,{recursive:true,force:true});assert.equal(fs.existsSync(directory),false);});progress('workspace-cleaned',ep.index);}
      catch(error){progress('workspace-cleanup-failed',ep.index,safeError(error));failures.push(error);}
    }
    progress('transport-close');
    await transport.close();
    progress('transport-closed');
    await new Promise(resolve=>setImmediate(resolve));
    const resources=process.getActiveResourcesInfo();
    const count=kind=>resources.filter(value=>value===kind).length;
    progress('resources-after-cleanup',-1,{childProcessHandles:count('ProcessWrap'),pipeHandles:count('PipeWrap'),timeoutHandles:count('Timeout')});
    check(count('ProcessWrap')===0);
    if(failures.length)throw new AggregateError(failures,'Owned fixture cleanup failed');
  }
  console.log(JSON.stringify({kind:'sugar-workspace-runtime-acceptance',ok:true,checks,workspaces:2,fixtureRemoved:true,
    cancelSignal:'SIGKILL',routes:['plugin-fs-sync','plugin-fs-async','project-process','glob','opendir','read-only','workspace-bound-fd','process-cancel-reuse']}));
})().catch(error=>{progress('fixture-failed',-1,safeError(error));process.stderr.write('Owned workspace acceptance failed; inspect safe progress labels\n');process.exitCode=1;});
