/* Evaluate this complete file in the existing Sugar WebView. No persistent plugin installation. */
(() => {
  if (window.__sugarRuntimeAcceptance?.schemaVersion===2) return 'already-installed';
  if (!window.__ModuleLoader__?.load) throw Error('Sugar module loader is not ready');
  let ready;
  const context = new Promise(resolve => { ready=resolve; });
  const prefixOk = prefix => {
    if (!/^runtime-acceptance-[a-f0-9]{16,40}$/.test(prefix)) throw Error('Invalid unique test prefix');
  };
  const api = {
    schemaVersion:2,
    attach(workspaces,uiWorkspace) {
      if(typeof workspaces?.create!=='function'||typeof workspaces?.delete!=='function'||
          typeof workspaces?.list?.getSnapshot!=='function'||typeof uiWorkspace?.createDirectory!=='function'||
          typeof uiWorkspace?.listDirectory!=='function')throw Error('Unexpected existing Sugar service shape');
      ready({workspaces,uiWorkspace});return true;
    },
    async create(prefix) {
      prefixOk(prefix);
      const {workspaces,uiWorkspace}=await context;
      const before=workspaces.list.getSnapshot().items.map(row=>row.workspaceId);
      const created=[];
      // This is the same DSH API used by the ordinary Add workspace control.
      for(const suffix of ['-a','-b']) {
        const slug=prefix+suffix,path='/workspace/'+slug;
        if(workspaces.list.getSnapshot().items.some(row=>row.path===path))throw Error('Owned path already registered; choose a new prefix');
        await uiWorkspace.createDirectory('/workspace',slug);
        const row=await workspaces.create({path});
        if(row.path!==path||!/^[a-f0-9-]{36}$/.test(row.workspaceId))throw Error('Invalid new workspace identity');
        created.push({id:row.workspaceId,root:row.path});
        // Keep a receipt even if creation of the second workspace fails.
        api.created={prefix,items:created.slice()};
      }
      const after=new Set(workspaces.list.getSnapshot().items.map(row=>row.workspaceId));
      if(before.some(id=>!after.has(id)))throw Error('An unrelated workspace disappeared');
      return {ok:true,prefix,items:created,unrelatedRegistryPreserved:true};
    },
    async cleanup(prefix,items) {
      prefixOk(prefix);
      if(!Array.isArray(items)||items.length>2)throw Error('Expected only this run\'s workspace receipt');
      const {workspaces}=await context;
      const owned=new Set(items.map(item=>item.id));
      const before=workspaces.list.getSnapshot().items.filter(row=>!owned.has(row.workspaceId)).map(row=>row.workspaceId);
      for(const item of items) {
        if(!/^[a-f0-9-]{36}$/.test(item.id)||!['/workspace/'+prefix+'-a','/workspace/'+prefix+'-b'].includes(item.root))throw Error('Refusing unrelated workspace');
        const row=workspaces.list.getSnapshot().items.find(row=>row.workspaceId===item.id);
        if(!row)continue;
        if(row.path!==item.root)throw Error('Workspace identity changed');
        await workspaces.delete(item.id);
      }
      const after=new Set(workspaces.list.getSnapshot().items.map(row=>row.workspaceId));
      if(items.some(item=>after.has(item.id))||before.some(id=>!after.has(id)))throw Error('Workspace cleanup mismatch');
      return {ok:true,removedWorkspaceIds:items.map(item=>item.id),unrelatedRegistryPreserved:true,
        note:'Normal workspace deletion used; any retained empty directories follow normal Sugar policy.'};
    },
    async ready() {
      const {uiWorkspace}=await context;
      // A real authenticated, read-only round trip; no dependence on the current UI tab.
      await uiWorkspace.listDirectory('/workspace');
      return {servicesReady:true,directoryReachable:true};
    }
  };
  window.__sugarRuntimeAcceptance=api;
  // The CDP companion attaches the already-running services held by Sugar's own
  // __dshSugarRegisterLocal closure. Merely registering a new loader factory does
  // not activate it in an existing Cordis context.
  return 'installed';
})()
