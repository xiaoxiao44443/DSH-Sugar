/* Sugar-owned narrow UI restoration. Does not modify DSH modules or move credentials/drafts. */
((saved, hostBootId) => {
  'use strict';
  const selectionKey = 'dsh.sessions.current';
  const importKey = 'sugar.page-restore.imported-host';
  const completeKey = 'sugar.page-restore.completed-host';
  const latestRouteKey = 'sugar.page-restore.latest-route';
  const validBoot = typeof hostBootId === 'string' && /^[0-9a-f]{32}$/.test(hostBootId);
  const isId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
  const pageOf = page => {
    if (!page || typeof page !== 'object' || Array.isArray(page)) return null;
    const panel = typeof page.panel === 'string' && /^[A-Za-z0-9_@./:-]{1,192}$/.test(page.panel) && !page.panel.includes('://') ? page.panel : null;
    return {id:isId(page.id)?page.id:null,workspace:isId(page.workspace)?page.workspace:null,
      home:page.home===true,panel,right:!panel&&page.right===true,tab:isId(page.tab)?page.tab:null};
  };
  const normalize = value => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 || !value.selection || typeof value.selection !== 'object' || Array.isArray(value.selection)) return null;
    const selection = {};
    if (isId(value.selection.sessionId)) selection.sessionId = value.selection.sessionId;
    const sub = value.selection.subagentAddress;
    if (sub && isId(sub.parentSessionId) && isId(sub.childSessionId) && ['one-shot','continuable','unknown'].includes(sub.mode))
      selection.subagentAddress = {parentSessionId:sub.parentSessionId,childSessionId:sub.childSessionId,mode:sub.mode};
    return {version:1,selection,view:['chat','trajectory'].includes(value.view)?value.view:null,page:pageOf(value.page)};
  };
  const allowed = () => globalThis === globalThis.top && location.protocol === 'http:' && location.hostname === '127.0.0.1' && location.pathname === '/';
  const status = {attempted:false,restored:false,selectionRestored:false,viewRestored:false,pageStatus:'none'};
  let pending, navigation, retry, attempts=0, applying=false;
  function completeHost() {
    if (validBoot && allowed()) try { localStorage.setItem(completeKey, hostBootId); } catch {}
  }
  // Only the navigation service is authoritative. Event detail is never persisted.
  function rememberRoute() {
    if (!validBoot || !allowed() || pending || !globalThis.__ModuleLoader__) return;
    try {
      const page = pageOf((navigation || globalThis.SugarNavigation)?.exportPage?.());
      if (!page) return;
      const value = JSON.stringify({version:1,hostBootId,page});
      if (localStorage.getItem(latestRouteKey) !== value) localStorage.setItem(latestRouteKey,value);
    } catch { /* A storage failure must not affect navigation. */ }
  }
  function latestRoute() {
    try {
      const raw = localStorage.getItem(latestRouteKey);
      if (!raw || raw.length > 2048) return null;
      const value = JSON.parse(raw);
      if (value?.version !== 1 || value.hostBootId !== hostBootId) return null;
      const page = pageOf(value.page);
      const selectedRaw = localStorage.getItem(selectionKey);
      if (selectedRaw && selectedRaw.length > 2048) return null;
      const selected = JSON.parse(selectedRaw || '{}');
      const id = selected.subagentAddress?.childSessionId || selected.sessionId;
      return page?.id && id && page.id !== id ? null : page;
    } catch { return null; }
  }
  function awaitPage() {
    if (!pending) return;
    status.pageStatus='pending';
    globalThis.addEventListener?.('sugar-navigation-state',attemptPage);
    document.addEventListener?.('pointerdown',cancelPage,true);
    document.addEventListener?.('keydown',cancelPage,true);
    if(globalThis.SugarNavigation)connect(globalThis.SugarNavigation);
  }
  function finishPage(result) {
    completeHost();
    pending=null;status.pageStatus=result;
    if(retry)clearTimeout(retry);retry=null;
    globalThis.removeEventListener?.('sugar-navigation-state',attemptPage);
    document.removeEventListener?.('pointerdown',cancelPage,true);
    document.removeEventListener?.('keydown',cancelPage,true);
    rememberRoute();
  }
  function cancelPage(event) { if(event.isTrusted)finishPage('cancelled'); }
  function attemptPage() {
    if(!pending||!navigation||applying)return;
    if(globalThis.__sugarNotificationSession){finishPage('cancelled');return;}
    if(retry)clearTimeout(retry);retry=null;
    if(++attempts>30){finishPage('unavailable');return;}
    applying=true;
    let result;
    try { result=navigation.restorePage(pending); } catch { result='unavailable'; }
    applying=false;
    if(result==='waiting'){retry=setTimeout(attemptPage,100);return;}
    finishPage(result==='applied'?'applied':result==='cancelled'?'cancelled':'unavailable');
  }
  function connect(value) { navigation=value;attemptPage();rememberRoute(); }
  function capture() {
    if (!allowed() || !globalThis.__ModuleLoader__ || pending) return null;
    const boot = document.querySelector('[data-dsh-boot]');
    if (boot && getComputedStyle(boot).display !== 'none' && getComputedStyle(boot).visibility !== 'hidden') return null;
    rememberRoute();
    try {
      const raw = localStorage.getItem(selectionKey);
      if (raw === null || raw.length > 2048) return null;
      const selection = JSON.parse(raw);
      let view = null;
      if (isId(selection?.sessionId)) {
        const item = localStorage.getItem('dsh.conversation.' + selection.sessionId);
        if (item !== null && item.length <= 1024 * 1024) view = JSON.parse(item)?.view;
      }
      return normalize({version:1,selection,view,page:globalThis.SugarNavigation?.exportPage?.()});
    } catch { return null; }
  }
  if (!globalThis.__SugarPageRestore) {
    Object.defineProperty(globalThis,'__SugarPageRestore',{value:{capture,status,connect},configurable:true});
    if (validBoot && allowed()) {
      globalThis.addEventListener?.('sugar-navigation-state',rememberRoute);
      globalThis.addEventListener?.('pagehide',rememberRoute);
    }
    const state = normalize(saved);
    if ((state || validBoot) && allowed()) {
      status.attempted = Boolean(state);
      try {
        // Selection and route completion are separate: a failed early document may
        // have imported storage without ever mounting the pending panel.
        const imported = validBoot && localStorage.getItem(importKey) === hostBootId;
        if (imported && localStorage.getItem(completeKey) === hostBootId) {
          // Skip the startup snapshot, but retain the most recent route from this backend.
          status.hostReplaySkipped = true;
          pending = latestRoute();
          if (pending) { status.latestRouteRestored = true; awaitPage(); }
          return;
        }
        // A fresh installation may have no native snapshot yet. Still establish this
        // backend identity so its later in-document navigation survives reload.
        if (!state) {
          localStorage.setItem(importKey,hostBootId);
          completeHost();
          return;
        }
        // Existing storage at the same live origin is newer than a periodic snapshot.
        if (!imported && (validBoot || saved.origin !== location.origin || localStorage.getItem(selectionKey) === null)) {
          localStorage.setItem(selectionKey,JSON.stringify(state.selection));status.selectionRestored = true;
          if (isId(state.selection.sessionId)) {
            const key = 'dsh.conversation.' + state.selection.sessionId;
            let local = {draft:'',view:null,viewRequest:null};
            try { const previous = JSON.parse(localStorage.getItem(key)); if(previous && typeof previous === 'object' && !Array.isArray(previous)) local = previous; } catch {}
            // Preserve any draft already belonging to this origin; never transport a draft.
            local.view = state.view; local.viewRequest = null;
            localStorage.setItem(key,JSON.stringify(local));status.viewRestored = true;
          }
          status.restored = true;
        }
        // A route is replayed only through Sugar's existing navigation service. It never
        // transfers a resource body, creates a session, or reopens a missing tab.
        const selected=JSON.parse(localStorage.getItem(selectionKey)||'{}');
        const targetId=selected.subagentAddress?.childSessionId||selected.sessionId;
        pending=state.page;
        if(pending?.id&&targetId&&pending.id!==targetId)pending=null;
        if(!pending&&isId(targetId))pending={id:targetId,workspace:null,home:false,panel:null,right:false,tab:null};
        if (validBoot) localStorage.setItem(importKey, hostBootId);
        if(pending) awaitPage(); else completeHost();
      } catch { /* Storage unavailable: leave DSH's ordinary boot path intact. */ }
    }
  }
})(/*SUGAR_RESTORE_STATE*/null, /*SUGAR_RESTORE_HOST_BOOT*/null);
