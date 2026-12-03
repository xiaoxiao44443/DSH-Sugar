// Exercises the local Web plugin against the service contracts of the bundled DSH.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const script = fs.readFileSync(process.argv[2] ||
  path.resolve(__dirname, '../app/src/main/assets/guest/dsh-sugar-navigation/client.js'), 'utf8');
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

(async () => {
 const f=fixture(); const n=f.window.SugarNavigation;let checks=0;const eq=(a,b)=>{assert.equal(a,b);checks++;};
 eq(n.exportPage().id,'a');
 eq(n.restorePage({id:'b',panel:null,right:false}), 'applied');eq(f.active(),'b');
 eq(n.restorePage({id:'b',workspace:'gone',panel:null,right:false}), 'unavailable');eq(f.active(),'b');
 f.archived.push('a');eq(n.restorePage({id:'a',panel:null}), 'unavailable');eq(f.active(),'b');f.archived.length=0;
 eq(n.restorePage({id:'missing',panel:null}), 'unavailable');eq(f.active(),'b');
 eq(n.restorePage({id:'https://secret',panel:null}), 'unavailable');
 eq(n.restorePage({id:'b',panel:'https://secret'}), 'unavailable');
 const select=f.ctx.layout.selectPanel;f.ctx.layout.selectPanel=id=>{if(id==='unknown')throw Error('not registered');select(id);};
 eq(n.restorePage({id:'b',panel:'settings'}), 'applied');eq(f.panel(),'settings');eq(n.exportPage().panel,'settings');
 eq(n.restorePage({id:'b',panel:'unknown'}), 'unavailable');eq(f.panel(),'settings');
 eq(n.restorePage({id:'a',workspace:'project',panel:null,right:true,tab:'second-file'}), 'applied');eq(f.active(),'a');eq(f.expanded(),true);eq(n.exportPage().tab,'second-file');
 eq(n.restorePage({id:'a',panel:null,right:true,tab:'gone'}), 'unavailable');eq(n.exportPage().tab,'second-file');
 eq(n.restorePage({id:'a',panel:null,right:false}), 'applied');eq(f.expanded(),false);
 f.window.__sugarNotificationSession='b';eq(n.restorePage({id:'a',panel:'settings'}),'cancelled');eq(f.panel(),null);delete f.window.__sugarNotificationSession;
 const old=f.ctx.sessions.list.getSnapshot;f.ctx.sessions.list.getSnapshot=()=>({phase:'loading'});eq(n.restorePage({id:'b',panel:null}),'waiting');f.ctx.sessions.list.getSnapshot=old;
 n.dispose();eq(n.restorePage({id:'a',panel:null}),'cancelled');eq(n.exportPage(),null);
 const result={passed:true,checks,scope:'Actual candidate navigation plugin with existing service-contract fixture.'};console.log(JSON.stringify(result));
})().catch(e=>{console.error(e);process.exitCode=1;});