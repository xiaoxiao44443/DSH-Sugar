'use strict';
// Usage: node scripts/check-page-restore.cjs [repository-root]
// Actual Sugar asset + host source with controlled storage, DOM and fs/service doubles.
// Preserves both per-host snapshot coverage and older no-host-id sanitization behavior.
// This is not a WebView, model, network, or Android runtime test.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const repo=path.resolve(process.argv[2] || path.join(__dirname,'..'));
const base=path.join(repo,'app/src/main'),asset=fs.readFileSync(path.join(base,'assets/sugar-page-restore.js'),'utf8');
const plugin=fs.readFileSync(path.join(base,'assets/guest/dsh-sugar-navigation/index.js'),'utf8');
let checks=0;const check=(test,message)=>{assert.ok(test,message);checks++;};
const origin='http://127.0.0.1:45678',one='1'.repeat(32),two='2'.repeat(32),key='sugar.page-restore.imported-host';
const completeKey='sugar.page-restore.completed-host';
const snapshot={version:1,origin:'http://127.0.0.1:12345',selection:{sessionId:'old',token:'SECRET'},view:'trajectory',page:{id:'old',workspace:'work',panel:'settings',right:false,tab:null}};
function script(saved,boot){return asset.replace('/*SUGAR_RESTORE_STATE*/null',JSON.stringify(saved)).replace('/*SUGAR_RESTORE_HOST_BOOT*/null',JSON.stringify(boot));}
function launch(saved,boot,entries=new Map(),url=origin){
  const listeners=new Map();let writes=0,routes=0;
  const context={location:new URL(url+'/'),setTimeout:()=>1,clearTimeout:()=>{},addEventListener:(n,f)=>listeners.set(n,f),removeEventListener:n=>listeners.delete(n),
    document:{querySelector:()=>null,addEventListener:(n,f)=>listeners.set(n,f),removeEventListener:n=>listeners.delete(n)},
    getComputedStyle:()=>({display:'block',visibility:'visible'}),localStorage:{getItem:k=>entries.get(k)??null,setItem:(k,v)=>{writes++;entries.set(k,v);}}};
  vm.createContext(context);vm.runInContext('globalThis.top=globalThis;globalThis.__ModuleLoader__={}',context);
  vm.runInContext(script(saved,boot),context);
  return {context,entries,listeners,get writes(){return writes;},get routes(){return routes;},connect(){context.__SugarPageRestore.connect({restorePage:()=>{routes++;return'applied';}});}};
}
async function host(content,options={}){
  let reads=0,handler;const peer={};
  // Execute the actual host body with its sole fs import supplied by this fixture.
  // This keeps the check dependency-free and avoids experimental VM module flags.
  const importLine="import { readFileSync } from 'node:fs';";
  assert.equal(plugin.split(importLine).length,2,'Expected exactly the reviewed fs import');
  const body=plugin.replace(importLine,'').replace('export const inject =','const inject =').replace('export function apply(', 'function apply(');
  const hostModule=vm.runInNewContext('(()=>{'+body+'\nreturn {apply,inject};})()',{
    readFileSync(p){check(p==='/opt/sugar/page-restore.js','fixed Sugar-owned path');reads++;if(options.missing)throw Error('missing');return Buffer.from(content);}
  });
  assert.deepEqual(Array.from(hostModule.inject),['webServer'],'Host plugin waits for its actual server dependency');
  hostModule.apply({on(name,callback){check(name==='webserver/index-inject','structured official event');handler=callback;},get(name){check(name==='connection','same browser peer');return options.noConnection?null:{browserPeer:peer};}});
  return {peer,get reads(){return reads;},inject(rows=[],target=peer){handler?.(rows,target);return rows;},registered:!!handler};
}
function checkLegacyContract() {
  const source=asset;
let checks=0;
const check=value=>{assert.ok(value);checks++;};
function launch(saved,values={},origin='http://127.0.0.1:12345',complete=true){
  const entries=new Map(Object.entries(values));let boot=false;
  const events=new Map();const c={setTimeout:()=>1,clearTimeout:()=>{},addEventListener:(k,v)=>events.set(k,v),removeEventListener:k=>events.delete(k),location:new URL(origin+'/'),document:{querySelector:()=>boot?{}:null},getComputedStyle:()=>({display:'block',visibility:'visible'}),localStorage:{getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v)}};
  vm.createContext(c);vm.runInContext('globalThis.top=globalThis;globalThis.__ModuleLoader__={};',c);vm.runInContext(source.replace('/*SUGAR_RESTORE_STATE*/null',JSON.stringify(saved)),c);
  if(complete)c.__SugarPageRestore.connect({restorePage:()=> 'applied'});
  return{c,events,entries,setBoot:value=>{boot=value;},capture:()=>JSON.parse(JSON.stringify(c.__SugarPageRestore.capture()))};
}
const saved={version:1,origin:'http://127.0.0.1:9999',selection:{sessionId:'s_123',subagentAddress:{parentSessionId:'p1',childSessionId:'s_123',mode:'continuable',token:'SECRET'},cookie:'SECRET'},view:'trajectory',draft:'SECRET',token:'SECRET'};
const a=launch(saved,{'login-token':'UNCHANGED'});check(a.c.__SugarPageRestore.status.restored);check(a.entries.get('login-token')==='UNCHANGED');
check(JSON.parse(a.entries.get('dsh.sessions.current')).sessionId==='s_123');check(JSON.parse(a.entries.get('dsh.sessions.current')).subagentAddress.mode==='continuable');check(!a.entries.get('dsh.sessions.current').includes('SECRET'));
const conversation=JSON.parse(a.entries.get('dsh.conversation.s_123'));check(conversation.view==='trajectory');check(conversation.draft==='');check(conversation.viewRequest===null);
const captured=a.capture();check(captured.selection.sessionId==='s_123');check(!JSON.stringify(captured).includes('origin'));check(!JSON.stringify(captured).includes('SECRET'));
a.setBoot(true);check(a.capture()===null);a.setBoot(false);
const b=launch({...saved,origin:'http://127.0.0.1:12345'},{'dsh.sessions.current':JSON.stringify({sessionId:'newer'})});check(!b.c.__SugarPageRestore.status.restored);check(JSON.parse(b.entries.get('dsh.sessions.current')).sessionId==='newer');
const c=launch(saved,{'dsh.conversation.s_123':JSON.stringify({draft:'LOCAL_DRAFT',view:'chat',viewRequest:{focus:'pending'}})});const item=JSON.parse(c.entries.get('dsh.conversation.s_123'));check(item.draft==='LOCAL_DRAFT');check(item.view==='trajectory');check(item.viewRequest===null);check(!JSON.stringify(c.capture()).includes('LOCAL_DRAFT'));
const d=launch(saved,{},'http://example.test');check(d.entries.size===0);check(d.capture()===null);
const e=launch({...saved,selection:{sessionId:'https://token',subagentAddress:{parentSessionId:'p',childSessionId:'c',mode:'invalid'}},view:'https://token'});check(e.entries.get('dsh.sessions.current')==='{}');check(e.entries.size===1);
const f=launch({version:2,selection:{sessionId:'other'}});check(!f.c.__SugarPageRestore.status.attempted);check(f.entries.size===0);
const g=launch(null,{'dsh.sessions.current':JSON.stringify({sessionId:'keep'}),'dsh.conversation.keep':JSON.stringify({draft:'SECRET',view:'chat',viewRequest:{view:'x',focus:'SECRET'},token:'SECRET'})});const x=g.capture();check(x.view==='chat');check(!JSON.stringify(x).includes('SECRET'));check(g.entries.size===2);
const h=launch(saved);h.c.localStorage.setItem=()=>{throw Error('storage unavailable');};vm.runInContext(source.replace('/*SUGAR_RESTORE_STATE*/null','null'),h.c);check(h.c.__SugarPageRestore.capture().selection.sessionId==='s_123');
const route={id:'s_123',workspace:'project',home:false,panel:'settings',right:false,tab:null,token:'SECRET'};
const r=launch({...saved,page:route});check(r.c.__SugarPageRestore.status.pageStatus==='applied');
r.c.SugarNavigation={exportPage:()=>route};const routestate=r.capture();check(routestate.page.panel==='settings');check(!JSON.stringify(routestate).includes('SECRET'));
const wait=launch({...saved,page:route},{},'http://127.0.0.1:12345',false);check(wait.capture()===null);let called=0;
wait.c.__sugarNotificationSession='notification';wait.c.__SugarPageRestore.connect({restorePage:()=>{called++;return'applied';}});check(called===0);check(wait.c.__SugarPageRestore.status.pageStatus==='cancelled');
const missing=launch({...saved,page:route},{},'http://127.0.0.1:12345',false);missing.c.__SugarPageRestore.connect({restorePage:()=> 'unavailable'});check(missing.c.__SugarPageRestore.status.pageStatus==='unavailable');check(missing.capture()!==null);
const gated=launch({...saved,page:route},{},'http://127.0.0.1:12345',false);let attempt=0;gated.c.__SugarPageRestore.connect({restorePage:()=>++attempt===1?'waiting':'applied'});check(gated.capture()===null);gated.events.get('sugar-navigation-state')();check(gated.c.__SugarPageRestore.status.pageStatus==='applied');check(gated.events.size===0);

  return checks;
}

(async()=>{
  const first=launch(snapshot,one);check(first.entries.get(key)===one,'first import records host identity');
  check(JSON.parse(first.entries.get('dsh.sessions.current')).sessionId==='old','first selection imported');
  check(!first.entries.get('dsh.sessions.current').includes('SECRET'),'private extra fields not imported');
  first.connect();check(first.routes===1&&first.context.__SugarPageRestore.status.pageStatus==='applied','first route restored');
  const originalApi=first.context.__SugarPageRestore,writes=first.writes;
  vm.runInContext(script(snapshot,one),first.context);
  check(first.context.__SugarPageRestore===originalApi&&first.writes===writes,'same document head plus rows is idempotent');
  first.entries.set('dsh.sessions.current',JSON.stringify({sessionId:'newer'}));
  first.entries.set('dsh.conversation.newer',JSON.stringify({view:'chat',draft:'LOCAL'}));
  const reload=launch(snapshot,one,first.entries);reload.connect();
  check(reload.context.__SugarPageRestore.status.hostReplaySkipped===true,'same backend reload recognized');
  check(reload.writes===0&&reload.routes===0,'reload does not replay old selection/view/panel');
  check(JSON.parse(reload.entries.get('dsh.sessions.current')).sessionId==='newer','reload preserves user choice');
  check(reload.context.__SugarPageRestore.capture().selection.sessionId==='newer','reload retains capture interface');
  const restart=launch({...snapshot,origin,selection:{sessionId:'latest-native'}},two,first.entries);restart.connect();
  check(JSON.parse(restart.entries.get('dsh.sessions.current')).sessionId==='latest-native','new host imports even when port/origin reused');
  check(restart.entries.get(key)===two,'new host marker replaces old marker');
  check(restart.context.__SugarPageRestore.capture().selection.sessionId==='latest-native','new snapshot can be captured');
  const pending=launch(snapshot,one);
  check(pending.entries.get(key)===one&&!pending.entries.has(completeKey),'unmounted page records import but not route completion');
  pending.entries.set('dsh.conversation.old',JSON.stringify({view:'chat',draft:'LOCAL'}));
  const fallback=launch(snapshot,one,pending.entries);
  check(fallback.context.__SugarPageRestore.status.pageStatus==='pending','normal fallback retains unfinished panel recovery');
  check(JSON.parse(fallback.entries.get('dsh.conversation.old')).view==='chat','fallback does not reimport snapshot view');
  check(JSON.parse(fallback.entries.get('dsh.conversation.old')).draft==='LOCAL','fallback preserves current draft');
  fallback.connect();check(fallback.routes===1&&fallback.entries.get(completeKey)===one,'route completion consumes pending restore');
  const afterFallback=launch(snapshot,one,fallback.entries);afterFallback.connect();
  check(afterFallback.routes===0&&afterFallback.context.__SugarPageRestore.status.hostReplaySkipped,'following reload does not reopen completed panel');
  const cancelled=launch(snapshot,one);cancelled.listeners.get('pointerdown')({isTrusted:true});
  check(cancelled.entries.get(completeKey)===one,'trusted user navigation consumes pending route');
  const cancelledReload=launch(snapshot,one,cancelled.entries);cancelledReload.connect();
  check(cancelledReload.routes===0,'cancelled route stays cancelled on reload');
  const defaultViewEntries=new Map([['dsh.sessions.current',JSON.stringify({sessionId:'old'})],
    ['dsh.conversation.old',JSON.stringify({view:'trajectory',draft:'LOCAL_DRAFT',viewRequest:{view:'trajectory',focus:'stale'}})]]);
  const defaultView=launch({...snapshot,origin,view:null},two,defaultViewEntries);defaultView.connect();
  const storedDefault=JSON.parse(defaultView.entries.get('dsh.conversation.old'));
  check(storedDefault.view===null,'new host null view resets stale origin view to upstream default');
  check(storedDefault.viewRequest===null&&storedDefault.draft==='LOCAL_DRAFT','default view reset preserves local draft and clears stale request');
  defaultView.entries.set('dsh.conversation.old',JSON.stringify({view:'trajectory',draft:'LOCAL_DRAFT',viewRequest:null}));
  const defaultReload=launch({...snapshot,origin,view:null},two,defaultView.entries);defaultReload.connect();
  check(JSON.parse(defaultReload.entries.get('dsh.conversation.old')).view==='trajectory','same host reload preserves later user view');
  check(defaultReload.routes===0,'default-view reload does not reopen snapshot route');
  const foreign=launch(snapshot,one,new Map(),'https://example.invalid');
  check(foreign.entries.size===0&&foreign.context.__SugarPageRestore.capture()===null,'non-loopback documents unaffected');
  const legacy=launch(snapshot,null);check(!legacy.entries.has(key)&&legacy.context.__SugarPageRestore.status.restored,'legacy opt-out remains explicit');

  const safe=script(snapshot,one),valid=await host(safe),before={kind:'global',name:'existing',value:1};
  const rows=valid.inject([before]);check(rows.length===2&&rows[0]===before,'does not reorder existing injection rows');
  check(rows[1].kind==='script'&&rows[1].placement==='head'&&rows[1].text===safe,'exact prepared script uses head row');
  check(valid.inject([],{}).length===0,'other peers cannot receive private preference snapshot');
  check(valid.inject().length===1&&valid.reads===1,'repeated document uses same host snapshot');
  check((await host(safe,{noConnection:true})).inject().length===0,'missing browser connection keeps ordinary page');
  for(const [text,options] of [['',{}],['x'.repeat(65537),{}],['not Sugar',{}],['/* Sugar-owned narrow UI restoration. */ </SCRIPT>',{}],['',{missing:true}]]){
    const rejected=await host(text,options);check(!rejected.registered&&rejected.inject().length===0,'missing/malformed snapshot fails open to ordinary HTML');
  }
  const runtime=fs.readFileSync(path.join(base,'kotlin/app/dsh/sugar/runtime/SugarRuntime.kt'),'utf8');
  check(runtime.indexOf('PageRestore.prepareHostSnapshot(app)')<runtime.indexOf('val argv = webCommand'),'snapshot written before Node launch');
  check(!runtime.includes('SUGAR_EARLY_')&&!runtime.includes('onPreload'),'restore-only Runtime does not include preload');
  const activity=fs.readFileSync(path.join(base,'kotlin/app/dsh/sugar/WorkspaceActivity.kt'),'utf8');
  check(!activity.includes('earlyBoot')&&!activity.includes('SugarEarlyPage'),'restore-only Activity has no preload or timing changes');
  check(activity.includes('pageRestore.captureNow()\n        pageRestore.close()'),'pause captures before close');
  const page=fs.readFileSync(path.join(base,'kotlin/app/dsh/sugar/PageRestore.kt'),'utf8');
  check(page.includes('fun initialScript(): String = hostScript ?: renderScript(null)'),'all initialScript callsites reuse same prepared bytes');
  check(page.includes('java.util.UUID.randomUUID()'),'fresh boot identity per runtime preparation');
  const legacyChecks=checkLegacyContract();
  const receipt={schema:1,passed:true,checks:checks+legacyChecks,groups:{hostSnapshot:checks,legacyAndSanitization:legacyChecks},scope:'Actual Sugar restore and host plugin source in VM; no Android/WebView execution.',
    files:{asset:crypto.createHash('sha256').update(asset).digest('hex'),plugin:crypto.createHash('sha256').update(plugin).digest('hex')}};
  console.log(JSON.stringify(receipt));
})().catch(e=>{console.error(e);process.exitCode=1;});
