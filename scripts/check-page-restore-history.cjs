// Exercises the local Web plugin against the service contracts of the bundled DSH.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const script = fs.readFileSync(process.argv[2] ||
  path.resolve(__dirname,'../app/src/main/assets/guest/dsh-sugar-navigation/client.js'), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(host = '127.0.0.1', freshProfile = false) {
  let active = freshProfile ? undefined : 'a', panel = null, drawer = false, cancelOpen = false, dispose, navEvents = 0;
  let hasWorkspace = !freshProfile;
  let held, rightTab = 'file', deferLayout = false;
  const layoutObservers = new Set();
  const openTabs = ['file', 'second-file'];
  const right = new Set(), archived = [], byId = {};
  for (const [id, blank] of [['a', false], ['b', false], ['draft', true]]) {
    byId[id] = {id, blank, retainedBy: {}};
  }
  function use(id) {
    active = id;
    panel = null;
    for (const row of Object.values(byId)) row.retainedBy.mainView = row.id === id ? 1 : 0;
  }
  use(active);
  const subscribers = new Set();
  const source = read => ({getSnapshot:read, subscribe:fn => { subscribers.add(fn); return () => subscribers.delete(fn); }});
  const ctx = {
    locale: {bind: name => { assert.equal(name,'conversation'); return key => key === 'input.stop' ? '停止生成' : key; }},
    sessions: {list: source(() => ({phase: 'ready', byId})), subagentAddress: () => undefined},
    workspaces: {list: source(() => ({phase: 'ready', archivedSessionIds: archived,
      items: hasWorkspace ? [{workspaceId: 'project', sessionIds: Object.keys(byId)}] : []}))},
    layout: {panelInfo: source(() => ({activePanelId: panel})), selectPanel: id => { panel = id; },
      toggleSidebar: () => { drawer = !drawer; paintLayout(); }},
    sidebarRight: {mounted: source(() => panel ? undefined : active), active: () => rightTab ? {id: rightTab} : undefined,
      focus: id => { assert.ok(openTabs.includes(id)); rightTab = id; },
      openTabs: source(() => openTabs.map(tabId => ({sessionId: 'a', tabId}))), isExpanded: () => !panel && right.has(active),
      toggleExpanded: () => { if (right.has(active)) right.delete(active); else right.add(active); paintLayout(); }},
    uiWorkspace: {openSession: use, openWorkspace: async (id, prepare) => {
      assert.equal(id, 'project');
      if (cancelOpen) { await new Promise(resolve => { held = resolve; }); return; }
      prepare('draft');
      use('draft');
    }},
    effect: apply => { dispose = apply(); }
  };
  function surfaceNode(attributes, width) {
    const properties = new Map();
    return {
      attributes, isConnected:true, offsetWidth:width, properties,
      style:{setProperty:(key,value) => properties.set(key,value), removeProperty:key => properties.delete(key)},
      getBoundingClientRect:() => ({width}), hasAttribute:key => key in attributes,
      getAttribute:key => attributes[key], setAttribute:(key,value) => { attributes[key]=value; },
      removeAttribute:key => { delete attributes[key]; }
    };
  }
  const dock = surfaceNode({'data-sidebar-right-session':'a','data-sidebar-right-panel':'fullscreen'},400);
  const center = surfaceNode({},400), rightColumn = surfaceNode({},400);
  rightColumn.previousElementSibling = center;
  dock.closest = () => rightColumn;
  dock.querySelector = query => query.includes('data-dockkit-host') ? {} : null;
  const drawerFrame = surfaceNode({},400);
  drawerFrame.querySelector = () => ({nextElementSibling:{offsetWidth:280}});
  function paintLayout() {
    if (deferLayout) return;
    if (right.has(active)) dock.setAttribute('data-sidebar-right-open',''); else dock.removeAttribute('data-sidebar-right-open');
    if (drawer) drawerFrame.removeAttribute('data-sidebar-collapsed'); else drawerFrame.setAttribute('data-sidebar-collapsed','');
    for (const callback of layoutObservers) queueMicrotask(callback);
  }
  const pointerListeners = new Set();
  const document = {getElementById:() => null,querySelectorAll:() => [dock],
    addEventListener(type, fn) { if (type === 'pointerdown') pointerListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'pointerdown') pointerListeners.delete(fn); },
    createElement:() => ({remove() {}}),head:{appendChild() {}},documentElement: {}, querySelector: query => query === '[data-sidebar-drawer]' ? {} : query.includes('data-sidebar-drawer') ?
    (drawer ? drawerFrame : null) : {getAttribute: () => active}};
  const window = {dispatchEvent: event => {
    assert.equal(event.type, 'sugar-navigation-state');
    navEvents++;
  }, __ModuleLoader__: {load: ({factory}) => factory().apply(ctx)}};
  window.top = window;
  vm.runInNewContext(script, {window, document, location: {protocol: 'http:', hostname: host}, console,
    MutationObserver: class {
      constructor(callback) { this.callback=callback; }
      observe(node) { if (node===dock || node===drawerFrame) layoutObservers.add(this.callback); }
      disconnect() { layoutObservers.delete(this.callback); }
    }, setTimeout,clearTimeout,
    CustomEvent: class {constructor(type, {detail}) {this.type = type; this.detail = detail;}},
    performance, getComputedStyle:() => ({backgroundColor:'rgba(0, 0, 0, 0)'}), matchMedia:() => ({matches:false}),
    requestAnimationFrame: fn => setImmediate(() => fn(performance.now() + 160)), cancelAnimationFrame: clearImmediate});
  function composerPress(label, pointerType, disabled = false) {
    let prevented = false;
    const button = {disabled, getAttribute: () => label};
    const target = {closest: selector => selector === '[data-composer-card] button[aria-label]' ? button : null};
    for (const listener of pointerListeners) listener({target, pointerType, isPrimary:true, button:0, preventDefault() { prevented = true; }});
    return prevented;
  }
  return {composerPress, window, ctx, dock, center, drawerFrame, byId, use, archived, publish:() => subscribers.forEach(fn=>fn()), panel: () => panel, setPanel: id => {panel = id;},
    setRightTab: tab => { rightTab = tab; }, drawer: () => drawer, expand: () => { right.add(active); paintLayout(); }, expanded: () => right.has(active),
    holdLayout:() => { deferLayout=true; }, commitLayout:() => { deferLayout=false; paintLayout(); },
    active: () => active, defaultWorkspaceReady:() => { hasWorkspace = true; },
    cancelNext: () => {cancelOpen = true;}, finishOpen: () => held(),
    dispose: () => dispose(), events: () => navEvents};
}

(async()=>{
 let checks=0;const eq=(a,b,message)=>{assert.equal(a,b,message);checks++;};
 const f=fixture(),n=f.window.SugarNavigation;
 eq(n.restorationBackBookmarks().length,0,'no synthetic history before restore');
 eq(n.restorePage({id:'b',workspace:'project',home:false,panel:null,right:false}),'applied');
 const marks=n.restorationBackBookmarks();eq(marks.length,1,'conversation seeds one home');eq(marks[0].reachable(),true);
 eq(marks[0].key.includes('home'),true);eq(marks[0].canStage(),true,'existing blank can be staged without create');
 eq(f.active(),'b','taking base bookmark does not navigate');eq(n.previewTarget('back').key,marks[0].key,'gesture target and normal back agree');
 eq(n.action('back'),true);await settle();await settle();eq(f.active(),'draft','normal back goes same workspace blank');
 eq(n.state().isHome,true);eq(n.restorationBackBookmarks().length,0,'seed no longer offered after leaving initial target');
 eq(n.action('forward'),true);await settle();await settle();eq(f.active(),'b');
 eq(n.restorationBackBookmarks().length,0,'returning later does not recreate initial restoration history');f.dispose();
 const p=fixture(),pn=p.window.SugarNavigation;eq(pn.restorePage({id:'b',workspace:'project',panel:'settings'}),'applied');
 const bases=pn.restorationBackBookmarks();eq(bases.length,2,'panel seeds home and conversation');eq(bases[0].key.includes('home'),true);eq(bases[1].key.includes('session'),true);
 eq(p.active(),'b');eq(p.panel(),'settings','no hidden intermediate home visit');
 eq(pn.action('back'),true);await settle();await settle();eq(p.panel(),null,'panel back first returns conversation');eq(p.active(),'b');
 eq(pn.action('back'),true);await settle();await settle();eq(p.active(),'draft','second back returns home');p.dispose();
 const r=fixture(),rn=r.window.SugarNavigation;eq(rn.restorePage({id:'a',panel:null,right:true,tab:'second-file'}),'applied');
 eq(rn.restorationBackBookmarks().length,2,'right pane seeds same back chain');
 eq(rn.action('back'),true);await settle();await settle();eq(r.expanded(),false);eq(r.active(),'a');
 eq(rn.action('back'),true);await settle();await settle();eq(r.active(),'draft');r.dispose();
 const fresh=fixture();delete fresh.byId.draft;const fn=fresh.window.SugarNavigation;eq(fn.restorePage({id:'b',panel:null}),'applied');
 const empty=fn.restorationBackBookmarks();eq(empty.length,1);eq(empty[0].canStage(),false,'missing blank cannot be created during preview');eq(fresh.active(),'b');
 eq(empty[0].reachable(),true,'home can be reached after committed action');fresh.dispose();
 const h=fixture(),hn=h.window.SugarNavigation;eq(hn.restorePage({id:'draft',home:true,panel:null}),'applied');eq(hn.restorationBackBookmarks().length,0,'restored home adds no artificial back history');h.dispose();
 const missing=fixture(),mn=missing.window.SugarNavigation;eq(mn.restorePage({id:'gone',panel:null}),'unavailable');eq(mn.restorationBackBookmarks().length,0,'invalid restore cannot seed history');missing.dispose();
 const m=fixture(),bn=m.window.SugarNavigation;bn.restorePage({id:'b',panel:'settings'});const back=bn.restorationBackBookmarks();
 eq(await back[1].restore(),true,'shell base bookmark uses original show path');eq(m.panel(),null);eq(m.active(),'b');
 eq(await back[0].restore(),true,'shell home bookmark restores reusable blank');eq(m.active(),'draft');m.dispose();
 console.log(JSON.stringify({passed:true,checks,scope:'Actual navigation source; home/base bookmarks and normal/gesture return targets, no reveal gate.'}));
})().catch(e=>{console.error(e);process.exitCode=1;});
