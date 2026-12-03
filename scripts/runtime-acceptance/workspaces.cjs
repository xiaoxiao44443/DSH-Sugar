'use strict';
// Companion for the normal Sugar WebView. ADB is only launch/forward; all workspace
// mutations use the authenticated UI's existing workspaces service, never a model.
const fs=require('node:fs');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {setTimeout:sleep}=require('node:timers/promises');
const execute=promisify(execFile);
const argv=process.argv.slice(2);
const action=argv[0];
const option=(key,def)=>argv.find(value=>value.startsWith('--'+key+'='))?.slice(key.length+3)??def;
const top=__dirname;
const adb=option('adb','adb');
const serial=option('serial');
const pkg='app.dsh.sugar';
const timeout=Number(option('timeout','180000'));
const receiptFile=option('receipt');
const out=option('out');
const prefixArg=option('prefix');
let forwarding,ws,nextId=1;
const pending=new Map();
let deadline=performance.now()+timeout;
const launchedAt=performance.now();
const progress=(phase,details={})=>console.log(JSON.stringify({kind:'progress',action,phase,elapsedMs:Math.round(performance.now()-launchedAt),...details}));
function safeException(response){
  const detail=response.result?.exceptionDetails;
  const raw=String(detail?.exception?.description??detail?.text??response.error?.message??'Unknown CDP failure').split('\n')[0];
  const message=raw.replace(/https?:\/\/[^\s"']+/g,'[endpoint]').replace(/Bearer\s+\S+/gi,'Bearer [redacted]')
    .replace(/(?:token|secret|password)\s*[:=]\s*[^\s,;]+/gi,'credential=[redacted]').replace(/[A-Za-z0-9_-]{40,}/g,'[long value]').slice(0,240);
  return {className:detail?.exception?.className??'CDPError',message};
}
const check=()=>{if(performance.now()>=deadline)throw Error('Sugar readiness/operation deadline exceeded');};
function validatePrefix(prefix){if(!/^runtime-acceptance-[a-f0-9]{16,40}$/.test(prefix))throw Error('Expected a unique runtime-acceptance-<16..40 hex> prefix');}
function validateItems(prefix,items){
  validatePrefix(prefix);
  if(!Array.isArray(items)||items.length>2)throw Error('Invalid owned workspace receipt');
  const ids=new Set(),roots=new Set();
  for(const item of items){
    if(!/^[a-f0-9-]{36}$/.test(item.id)||!['/workspace/'+prefix+'-a','/workspace/'+prefix+'-b'].includes(item.root)||ids.has(item.id)||roots.has(item.root))throw Error('Refusing unrelated/duplicate workspace receipt');
    ids.add(item.id);roots.add(item.root);
  }
}
function save(file,value){
  fs.mkdirSync(path.dirname(path.resolve(file)),{recursive:true});
  const temporary=file+'.writing-'+process.pid;
  fs.writeFileSync(temporary,JSON.stringify(value,null,2)+'\n');fs.renameSync(temporary,file);
}
async function device(args){
  check();
  const result=await execute(adb,['-s',serial,...args],{windowsHide:true,encoding:'utf8',maxBuffer:2*1024*1024,timeout:Math.min(45000,Math.max(1000,deadline-performance.now()))});
  return result.stdout.trim();
}
async function command(method,params={}){
  check();const id=nextId++;
  const result=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP command deadline exceeded'));},Math.max(1,deadline-performance.now()));
    pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});
  });
  ws.send(JSON.stringify({id,method,params}));
  return result;
}
async function evaluate(expression,awaitPromise=true){
  const response=await command('Runtime.evaluate',{expression,awaitPromise,returnByValue:true});
  if(response.error||response.result?.exceptionDetails){progress('evaluation-error',safeException(response));throw Error('WebView evaluation failed');}
  return response.result?.result?.value;
}
async function connect(url){
  ws=new WebSocket(url);
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('CDP connection deadline exceeded')),Math.min(10000,Math.max(1,deadline-performance.now())));
    ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});
    ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('CDP connection failed'));},{once:true});
  });
  ws.addEventListener('message',event=>{
    let message;try{message=JSON.parse(event.data);}catch{return;}
    const request=pending.get(message.id);if(request){pending.delete(message.id);request.resolve(message);}
  });
  ws.addEventListener('close',()=>{for(const request of pending.values())request.reject(Error('Sugar WebView connection closed'));pending.clear();});
}
async function openPage(){
  progress('launch');
  const launch=await device(['shell','am','start','-W','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-n',pkg+'/app.dsh.sugar.MainActivity']);
  if(!launch.includes('Status: ok')&&!launch.includes('Warning: Activity not started'))throw Error('Sugar launch failed');
  let pid;
  progress('wait-app-webview');
  for(;;){
    check();let value='';try{value=await device(['shell','pidof',pkg]);}catch{}
    if(/^\d+$/.test(value)){pid=value;const sockets=await device(['shell','cat','/proc/net/unix']);if(sockets.includes('@webview_devtools_remote_'+pid))break;}
    await sleep(150);
  }
  forwarding=await device(['forward','tcp:0','localabstract:webview_devtools_remote_'+pid]);
  if(!/^\d+$/.test(forwarding)||Number(forwarding)<1||Number(forwarding)>65535)throw Error('Invalid allocated ADB forwarding port');
  let page;
  progress('wait-local-page',{pid:Number(pid)});
  let nextPageReport=0;
  for(;;){
    check();let pages=[];
    try{pages=await(await fetch('http://127.0.0.1:'+forwarding+'/json/list',{signal:AbortSignal.timeout(Math.min(5000,Math.max(1,deadline-performance.now())))})).json();}catch{}
    const candidates=pages.filter(item=>{
      try{const url=new URL(item.url);return item.type==='page'&&url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port&&item.webSocketDebuggerUrl;}catch{return false;}
    });
    if(performance.now()>nextPageReport){progress('page-counts',{pages:pages.length,localPages:candidates.length});nextPageReport=performance.now()+10000;}
    if(candidates.length>1)throw Error('Multiple local Sugar pages; close recovery/preview pages before acceptance');
    if(candidates.length===1){page=candidates[0];break;}
    await sleep(120);
  }
  await connect(page.webSocketDebuggerUrl);
  progress('page-connected',{pid:Number(pid),origin:new URL(page.url).origin,title:String(page.title??'').slice(0,120)});
  let nextDomReport=0;
  for(;;){
    check();const state=await evaluate(`({state:document.readyState,hasBody:!!document.body,elements:document.getElementsByTagName('*').length,hasLoader:typeof window.__ModuleLoader__?.load==='function',hasWorkspaceServiceHook:typeof window.__dshSugarRegisterLocal==='function',composerCount:document.querySelectorAll('[data-composer-input]').length,bootSpinners:document.querySelectorAll('[data-dsh-boot-spinner]').length,hidden:document.hidden})`,false);
    if(performance.now()>nextDomReport){progress('wait-workspace-services',state);nextDomReport=performance.now()+10000;}
    if(state?.hasLoader&&state?.hasWorkspaceServiceHook)break;await sleep(200);
  }
  // These are the only page descriptors retained. In particular no login query is recorded.
  return {pid:Number(pid),origin:new URL(page.url).origin,title:String(page.title??'').slice(0,120)};
}
async function attachExistingServices(){
  progress('attach-existing-workspace-services');
  const functionResult=await command('Runtime.evaluate',{expression:'window.__dshSugarRegisterLocal',returnByValue:false,objectGroup:'sugar-runtime-acceptance'});
  const objectId=functionResult.result?.result?.objectId;
  if(!objectId)throw Error('Existing Sugar workspace service hook missing');
  const functionProperties=await command('Runtime.getProperties',{objectId,ownProperties:true,generatePreview:false});
  const scopesId=functionProperties.result?.internalProperties?.find(item=>item.name==='[[Scopes]]')?.value?.objectId;
  if(!scopesId)throw Error('DevTools cannot inspect existing Sugar workspace service scope');
  const scopes=await command('Runtime.getProperties',{objectId:scopesId,ownProperties:true,generatePreview:false});
  let workspaces,uiWorkspace,inspected=0;
  for(const scope of scopes.result?.result??[]){
    if(!/^\d+$/.test(scope.name)||!scope.value?.objectId)continue;
    if(++inspected>12)break;
    const props=await command('Runtime.getProperties',{objectId:scope.value.objectId,ownProperties:true,generatePreview:false});
    workspaces??=props.result?.result?.find(item=>item.name==='workspaces')?.value?.objectId;
    uiWorkspace??=props.result?.result?.find(item=>item.name==='uiWorkspace')?.value?.objectId;
    if(workspaces&&uiWorkspace)break;
  }
  progress('service-scope-observed',{inspected,workspaces:!!workspaces,uiWorkspace:!!uiWorkspace});
  if(!workspaces||!uiWorkspace)throw Error('Existing service references unavailable; no synthetic registry fallback');
  const result=await command('Runtime.callFunctionOn',{objectId:workspaces,functionDeclaration:'function(uiWorkspace){return window.__sugarRuntimeAcceptance.attach(this,uiWorkspace);}',arguments:[{objectId:uiWorkspace}],returnByValue:true});
  if(result.error||result.result?.exceptionDetails||result.result?.result?.value!==true){
    progress('service-attach-error',result.error||result.result?.exceptionDetails?safeException(result):{className:'UnexpectedReturn',type:result.result?.result?.type});
    throw Error('Could not attach the existing workspace services');
  }
  const ready=await evaluate('window.__sugarRuntimeAcceptance.ready()');
  if(!ready?.servicesReady||!ready?.directoryReachable)throw Error('Authenticated workspace directory service unavailable');
  progress('workspace-services-ready',ready);
}
async function main(){
  if(!['create','cleanup','readiness'].includes(action)||!Number.isInteger(timeout)||timeout<1000||timeout>600000)throw Error('Usage: node workspaces.cjs create|cleanup|readiness --serial=DEVICE [--adb=adb] [--prefix=...] [--receipt=...] [--out=...]');
  if(typeof serial!=='string'||!serial.trim()||/\s/.test(serial))throw Error('An explicit --serial=DEVICE is required');
  let existing;
  if(action==='create'){
    validatePrefix(prefixArg);if(!receiptFile||fs.existsSync(receiptFile))throw Error('Create requires a new receipt path');
  }else if(action==='cleanup'){
    if(!receiptFile)throw Error('Cleanup requires the original owned receipt');existing=JSON.parse(fs.readFileSync(receiptFile,'utf8'));
    validateItems(existing.prefix,existing.items);if(prefixArg&&prefixArg!==existing.prefix)throw Error('Prefix differs from owned receipt');
  }
  const started=performance.now(),page=await openPage();
  const module=fs.readFileSync(path.join(top,'frontend-module.js'),'utf8');
  await evaluate(module,false);await attachExistingServices();
  let result;
  if(action==='create'){
    progress('create-owned-workspaces',{prefix:prefixArg});
    save(receiptFile,{schema:1,prefix:prefixArg,items:[],state:'creating',page});
    try{result=await evaluate('window.__sugarRuntimeAcceptance.create('+JSON.stringify(prefixArg)+')');}
    catch(error){
      let partial;try{partial=await evaluate('window.__sugarRuntimeAcceptance.created',false);}catch{}
      const items=partial?.prefix===prefixArg?partial.items:[];validateItems(prefixArg,items);
      save(receiptFile,{schema:1,prefix:prefixArg,items,state:'incomplete',page});throw error;
    }
    validateItems(prefixArg,result.items);if(!result.ok||result.items.length!==2)throw Error('Two owned workspaces were not created');
    save(receiptFile,{schema:1,...result,state:'created',page});
  }else if(action==='cleanup'){
    progress('delete-owned-workspaces',{prefix:existing.prefix,count:existing.items.length});
    result=await evaluate('window.__sugarRuntimeAcceptance.cleanup('+JSON.stringify(existing.prefix)+','+JSON.stringify(existing.items)+')');
    if(!result.ok)throw Error('Owned workspace cleanup failed');
    save(out??receiptFile+'.cleanup.json',{schema:1,...result,prefix:existing.prefix,page});
  }else{
    result=await evaluate(`({ok:true,workspaceServicesReady:true,directoryReachable:true,composerPresent:!!document.querySelector('[data-composer-input]'),moduleLoader:true,hidden:document.hidden})`,false);
    if(out)save(out,{schema:1,...result,page});
  }
  console.log(JSON.stringify({action,ok:true,elapsedMs:performance.now()-started,page,...(action==='create'?{prefix:prefixArg,items:result.items}:{}),...(action==='cleanup'?{removedWorkspaceIds:result.removedWorkspaceIds}:{}),...(action==='readiness'?result:{})}));
}
main().catch(error=>{console.error(JSON.stringify({ok:false,error:String(error.message).replace(/https?:\/\/[^\s"']+/g,'[local endpoint]')}));process.exitCode=1;}).finally(async()=>{
  if(ws)ws.close();
  if(forwarding&&/^\d+$/.test(forwarding)){
    try{await execute(adb,['-s',serial,'forward','--remove','tcp:'+forwarding],{windowsHide:true,timeout:10000});}catch{console.error(JSON.stringify({cleanupForwardFailed:true,port:Number(forwarding)}));process.exitCode=1;}
  }
});
