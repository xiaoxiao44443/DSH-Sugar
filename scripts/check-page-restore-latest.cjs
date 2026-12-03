'use strict';
// Usage: node scripts/check-page-restore-latest.cjs [asset-path]
// Actual Sugar JS with controlled navigation/storage; no Android or network access.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const file=process.argv[2]||path.resolve(__dirname,'../app/src/main/assets/sugar-page-restore.js'),source=fs.readFileSync(file,'utf8');
const id='1'.repeat(32),other='2'.repeat(32),key='sugar.page-restore.latest-route',origin='http://127.0.0.1:32123';
let checks=0;const check=(v,m)=>{assert.ok(v,m);checks++;};
const route=panel=>({id:'session',workspace:'work',home:false,panel,right:false,tab:null});
const saved={version:1,origin:'http://127.0.0.1:12345',selection:{sessionId:'session'},view:'trajectory',page:route('startup-panel')};
function fixture(state=saved,boot=id,entries=new Map()){
  const handlers=new Map();let writes=0,current=route(null),restored=[],ready=true,result='applied';
  const add=(n,f)=>{if(!handlers.has(n))handlers.set(n,new Set());handlers.get(n).add(f);};
  const remove=(n,f)=>handlers.get(n)?.delete(f);
  const emit=(n,value={})=>{for(const f of [...(handlers.get(n)||[])])f(value);};
  const c={location:new URL(origin+'/'),setTimeout:()=>1,clearTimeout:()=>{},addEventListener:add,removeEventListener:remove,
    document:{querySelector:()=>null,addEventListener:add,removeEventListener:remove},getComputedStyle:()=>({display:'block',visibility:'visible'}),
    localStorage:{getItem:k=>entries.get(k)??null,setItem:(k,v)=>{writes++;entries.set(k,v);}}};
  const nav={exportPage:()=>ready?current:null,restorePage(page){restored.push(JSON.parse(JSON.stringify(page)));if(result==='applied'){current={...page};emit('sugar-navigation-state',{detail:{token:'MALICIOUS'}});}return result;}};
  vm.createContext(c);vm.runInContext('globalThis.top=globalThis;globalThis.__ModuleLoader__={}',c);
  vm.runInContext(source.replace('/*SUGAR_RESTORE_STATE*/null',JSON.stringify(state)).replace('/*SUGAR_RESTORE_HOST_BOOT*/null',JSON.stringify(boot)),c);
  return{c,entries,emit,get writes(){return writes;},get restored(){return restored;},get current(){return current;},get stored(){return JSON.parse(entries.get(key)||'null');},
    connect(){c.SugarNavigation=nav;c.__SugarPageRestore.connect(nav);},navigate(page,detail={}){current=page;emit('sugar-navigation-state',{detail});},
    setReady(value){ready=value;},setResult(value){result=value;},setCurrent(value){current=value;}};
}
const first=fixture();
check(!first.entries.has(key),'pending initial import does not save default route');
first.connect();check(first.current.panel==='startup-panel','initial host still restores native snapshot');
check(first.stored.hostBootId===id&&first.stored.page.panel==='startup-panel','actual applied route stored after completion');
first.navigate({...route('new-panel'),token:'SECRET',body:'PRIVATE'}, {page:route('evil-panel'),token:'SECRET'});
check(first.stored.page.panel==='new-panel','authoritative latest route tracked');
check(!JSON.stringify(first.stored).includes('SECRET')&&!JSON.stringify(first.stored).includes('PRIVATE'),'only validated route fields persisted');
check(Object.keys(first.stored.page).join(',')==='id,workspace,home,panel,right,tab','route shape remains narrow');
const reload=fixture(saved,id,first.entries);
check(reload.c.__SugarPageRestore.status.hostReplaySkipped===true,'same host does not reimport startup snapshot');
check(reload.c.__SugarPageRestore.status.pageStatus==='pending','latest route queued before navigation mounts');
reload.navigate(route(null));check(reload.stored.page.panel==='new-panel','default initialization event cannot overwrite pending route');
reload.connect();check(reload.current.panel==='new-panel'&&reload.restored.length===1,'same-host reload restores latest panel');
check(reload.c.__SugarPageRestore.capture().page.panel==='new-panel','native capture sees latest restored route');
const previousWrites=reload.writes;reload.emit('sugar-navigation-state',{detail:{anything:'untrusted'}});
check(reload.writes===previousWrites,'unchanged route does not repeatedly write localStorage');
reload.setCurrent({...route(null),right:true,tab:'existing-tab'});reload.emit('pagehide');
check(reload.stored.page.right&&reload.stored.page.tab==='existing-tab','pagehide captures current existing tab identity');
reload.setCurrent(route('capture-panel'));reload.c.__SugarPageRestore.capture();
check(reload.stored.page.panel==='capture-panel','native periodic/pause capture is a latest-route fallback');
reload.setReady(false);reload.emit('sugar-navigation-state');check(reload.stored.page.panel==='capture-panel','unready or disposed navigation cannot erase last route');
const next=fixture({...saved,page:route('new-host-panel')},other,reload.entries);next.connect();
check(next.current.panel==='new-host-panel'&&next.stored.hostBootId===other,'new backend native snapshot takes precedence over old host route');
const notified=fixture({...saved,page:route('new-host-panel')},other,next.entries);
notified.c.__sugarNotificationSession='notification-session';notified.connect();
check(notified.restored.length===0&&notified.c.__SugarPageRestore.status.pageStatus==='cancelled','notification still cancels queued latest route');
const changedEntries=new Map(next.entries);changedEntries.set('dsh.sessions.current',JSON.stringify({sessionId:'user-new-session'}));
const selection=fixture(saved,other,changedEntries);selection.connect();
check(selection.restored.length===0,'stale latest-route session cannot override newer selection');
for(const bad of ['{','x'.repeat(2049),JSON.stringify({version:1,hostBootId:'old-host',page:route('old')})]){
 const entries=new Map(next.entries);entries.set(key,bad);const invalid=fixture(saved,other,entries);invalid.connect();
 check(invalid.restored.length===0,'invalid latest route does not replay old startup panel');
}
const lifecycle=fixture();lifecycle.setResult('waiting');lifecycle.connect();
check(!lifecycle.entries.has(key),'waiting service does not save placeholder state');
lifecycle.setResult('applied');lifecycle.emit('sugar-navigation-state');
check(lifecycle.stored.page.panel==='startup-panel','completed async recovery saves actual route');
const shared=fixture();shared.connect();shared.navigate(route('survives-reload'));
const partial=fixture(saved,id,shared.entries);partial.setResult('waiting');partial.connect();
check(partial.stored.page.panel==='survives-reload','a not-yet-mounted reload retains last committed route');
const retry=fixture(saved,id,partial.entries);retry.connect();
check(retry.current.panel==='survives-reload','replacement fallback can complete queued latest route');
const fresh=fixture(null);
check(!fresh.entries.has('dsh.sessions.current'),'no native snapshot does not invent a selection');
fresh.connect();fresh.navigate(route('first-install-panel'));
check(fresh.stored.page.panel==='first-install-panel','fresh installation records user navigation');
const freshReload=fixture(null,id,fresh.entries);
check(freshReload.c.__SugarPageRestore.status.pageStatus==='pending','no-snapshot same-host reload queues latest route');
freshReload.connect();check(freshReload.current.panel==='first-install-panel','no-snapshot reload restores latest panel');
check(freshReload.restored.length===1,'fresh-install latest route applies once');
const report={schema:1,passed:true,checks,sha256:crypto.createHash('sha256').update(source).digest('hex'),scope:'Actual single Sugar JS asset with multi-listener navigation/storage VM; not Android/WebView execution.'};
console.log(JSON.stringify(report));
