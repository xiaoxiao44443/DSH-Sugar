'use strict';
const native=require('node:child_process');
const path=require('node:path');
const {promisify}=require('node:util');
const {fileURLToPath}=require('node:url');
const wire=require('./plugin-process-wire.cjs');
exports.create=({current,globalEndpoint,shim=path.join(__dirname,'plugin-child.cjs'),runtime=process.execPath,
  ipcProbe=path.join(__dirname,'plugin-ipc-probe.cjs')})=>{
  const {unsupported}=wire;
  function prepare(file,args,options={},nodeFork,sync=false){
    const ep=current()??globalEndpoint?.();if(!ep)throw Object.assign(Error('Plugin process has no associated workspace'),{code:'EACCES'});
    if(ep.writable===false)throw Object.assign(Error('Plugin processes are disabled in a read-only session'),{code:'EACCES'});
    for(const name of ['uid','gid'])if(options[name]!==undefined)throw unsupported(name);
    if(options.windowsVerbatimArguments)throw unsupported('windowsVerbatimArguments');
    const serialization=options.serialization??'json';
    if(!['json','advanced'].includes(serialization))throw wire.error('ERR_INVALID_ARG_VALUE','serialization must be json or advanced');
    const {values:descriptors,ipc}=wire.descriptors(options.stdio);
    const base=ep.global?'/home/sugar':'/workspace';
    let cwd=options.cwd instanceof URL?fileURLToPath(options.cwd):options.cwd??base;
    cwd=path.posix.resolve(base,cwd);
    if(ep.global&&(cwd==='/workspace'||cwd.startsWith('/workspace/')))throw Object.assign(Error('Global plugin processes have no workspace'),{code:'EACCES'});
    if(typeof file!=='string'||!Array.isArray(args)||!args.every(a=>typeof a==='string'))throw new TypeError('Invalid plugin process arguments');
    if(ipc!==-1){if(sync)throw unsupported('spawnSync IPC');wire.requireIPC(runtime,ipcProbe);}
    // The worker owns PATH/HOME and the device grant. Never forward host secrets.
    const env={};
    for(const [key,value]of Object.entries(options.env??{})){
      if(/^(SUGAR_|SUCRUNE_|NODE_OPTIONS|DSH_)/.test(key))continue;
      if(value!==undefined)env[key]=String(value);
    }
    env.PWD=cwd;
    let argv=[file,...args];
    if(options.shell){const shell=typeof options.shell==='string'?options.shell:'/bin/sh';argv=[shell,'-c',[file,...args].join(' ')];}
    const spec={argv,cwd,env,graceMs:1000,stdio:{stdin:descriptors[0]==='ignore'?'ignore':'pipe',stdout:'pipe',stderr:'pipe'}};
    if(descriptors.length>3)spec.bridge={stdio:descriptors.map((d,i)=>i<3?(i===0?spec.stdio.stdin:'pipe'):d),serialization,nodeFork,sync};
    const data=Buffer.from(JSON.stringify({endpoint:{url:ep.url,token:ep.token},spec}));
    const length=Buffer.alloc(4);length.writeUInt32BE(data.length);
    return {input:Buffer.concat([length,data]),descriptors,ipc,serialization};
  }
  function normal(args,options){return Array.isArray(args)?[args,options??{}]:[[],args??{}];}
  function spawnPrepared(spec,options){
    // Installers use detached to signal the returned PID's process group. Give
    // the carrier its own group too; the command still runs in the selected
    // worker, whose process group is terminated when the carrier disconnects.
    let child=native.spawn(runtime,[shim],{stdio:['pipe',...spec.descriptors.slice(1)],
      detached:options.detached,signal:options.signal,timeout:options.timeout,killSignal:options.killSignal,windowsHide:true});
    if(spec.ipc!==-1)child=wire.attachParent(child,spec.serialization);
    child.spawn=()=>{throw unsupported('ChildProcess.spawn');};
    const stdin=child.stdin;stdin.on('error',()=>{});stdin.write(spec.input);
    if(spec.descriptors[0]==='ignore'){stdin.end();child.stdin=null;child.stdio[0]=null;}
    else if(spec.descriptors[0]==='inherit'||spec.descriptors[0]===0){process.stdin.pipe(stdin);child.stdin=null;child.stdio[0]=null;}
    return child;
  }
  function spawn(file,args,options){
    [args,options]=normal(args,options);return spawnPrepared(prepare(file,args,options),options);
  }
  function fork(modulePath,args,options){
    [args,options]=normal(args,options);
    if(modulePath instanceof URL)modulePath=fileURLToPath(modulePath);
    if(typeof modulePath!=='string')throw new TypeError('Invalid fork modulePath');
    const execPath=options.execPath??runtime;let execArgv=options.execArgv??process.execArgv;
    if(options.execArgv===undefined&&process._eval!=null){
      execArgv=[...execArgv];const index=execArgv.lastIndexOf(process._eval);if(index>0)execArgv.splice(index-1,2);
    }
    if(typeof execPath!=='string'||!Array.isArray(execArgv)||!execArgv.every(x=>typeof x==='string'))throw new TypeError('Invalid fork execPath/execArgv');
    // The remote worker invokes real Node fork(), including its native IPC endpoint.
    const stdio=options.stdio??(options.silent?'pipe':'inherit');
    const descriptors=Array.isArray(stdio)?[...stdio]:[stdio,stdio,stdio,'ipc'];
    if(!descriptors.includes('ipc'))throw wire.error('ERR_CHILD_PROCESS_IPC_REQUIRED','fork requires an IPC channel');
    const configured={...options,stdio:descriptors,shell:false};
    const nodeFork={modulePath,args,execPath,execArgv};
    return spawnPrepared(prepare(execPath,[...execArgv,modulePath,...args],configured,nodeFork),configured);
  }
  function spawnSync(file,args,options){
    [args,options]=normal(args,options);const spec=prepare(file,args,options,undefined,true);
    if(spec.descriptors[0]==='inherit'||spec.descriptors[0]===0)throw unsupported('spawnSync inherited stdin');
    const input=options.input===undefined?Buffer.alloc(0):Buffer.from(options.input,options.encoding==='buffer'?undefined:options.encoding);
    return native.spawnSync(runtime,[shim],{input:spec.descriptors[0]==='ignore'?spec.input:Buffer.concat([spec.input,input]),encoding:options.encoding,
      stdio:['pipe',...spec.descriptors.slice(1)],timeout:options.timeout,
      detached:options.detached,maxBuffer:options.maxBuffer,killSignal:options.killSignal,windowsHide:true});
  }
  function execFile(file,args,options,callback){
    if(typeof args==='function'){callback=args;args=[];options={};}
    else if(typeof options==='function'){callback=options;options={};}
    [args,options]=normal(args,options);
    const child=spawn(file,args,{...options,stdio:'pipe'});child.stdin.end();
    const chunks=[[],[]],sizes=[0,0];let error;const limit=options.maxBuffer??1024*1024;
    [child.stdout,child.stderr].forEach((stream,i)=>stream.on('data',data=>{sizes[i]+=data.length;if(sizes[i]>limit){error=Object.assign(Error('Plugin process maxBuffer exceeded'),{code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'});child.kill();}else chunks[i].push(data);}));
    child.once('error',e=>{error=e;});
    child.once('close',(code,signal)=>{
      const decode=i=>{const value=Buffer.concat(chunks[i]);return options.encoding==='buffer'?value:value.toString(options.encoding??'utf8');};
      if(code!==0&&!error)error=Object.assign(Error('Plugin process failed ('+file+')'),{code,signal});
      callback?.(error??null,decode(0),decode(1));
    });return child;
  }
  function exec(command,options,callback){if(typeof options==='function'){callback=options;options={};}return execFile(command,[],{...options,shell:options?.shell??true},callback);}
  function execFileSync(file,args,options){[args,options]=normal(args,options);const result=spawnSync(file,args,options);if(result.error||result.status!==0)throw Object.assign(result.error??Error('Plugin process failed ('+file+')'),result);return result.stdout;}
  function execSync(command,options){return execFileSync(command,[],{...options,shell:options?.shell??true});}
  for(const fn of [execFile,exec])Object.defineProperty(fn,promisify.custom,{value:(...args)=>{let child;const promise=new Promise((resolve,reject)=>{child=fn(...args,(error,stdout,stderr)=>error?reject(Object.assign(error,{stdout,stderr})):resolve({stdout,stderr}));});promise.child=child;return promise;}});
  function ChildProcess(){throw unsupported('ChildProcess constructor');}
  ChildProcess.prototype=native.ChildProcess.prototype;
  return {...native,ChildProcess,spawn,spawnSync,execFile,exec,execFileSync,execSync,fork};
};
