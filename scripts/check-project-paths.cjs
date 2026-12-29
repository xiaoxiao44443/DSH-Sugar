'use strict';
// Node 24+. Supply the pinned distribution's node_modules/@deepseek-ai directory.
// Add --read-image to exercise the official attachment store with sharp for the current platform.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createRequire, registerHooks} = require('node:module');
const {pathToFileURL} = require('node:url');
const {posix} = path;
const imageTest = process.argv.includes('--read-image');
const args = process.argv.slice(2).filter(arg => arg !== '--read-image');
const packages = path.resolve(args[0]);
const assets = path.resolve(args[1] || path.join(__dirname, '../app/src/main/assets/guest'));
const fromAssets = createRequire(path.join(assets, 'project-routing.cjs'));
const base = pathToFileURL(packages + path.sep).href;
const guest = 'file:///opt/dsh/node_modules/@deepseek-ai/';
const mockFiles = new Map();
const projects = [
  {id:'one', path:'/workspace/aaa'},
  {id:'two', path:'/home/sugar/older-layout'},
];
const trees = new Map(projects.map(p => [p.id,new Map()]));
const sharedProfile = new Map();
const profileFile = '/home/sugar/.dsh/shared-profile-fixture.txt';
let load;

function adapterRequire(name) {
  if (name === 'node:module') return {registerHooks: hooks => { load = hooks.load; }};
  if (name === 'node:url') return {fileURLToPath: url => new URL(url).pathname};
  if (name === './picker-folders.cjs') return {start: async () => {}};
  if (name === 'node:fs') return {
    readFileSync(file) {
      if (file === '/opt/sugar/workspace-bridge.json') return JSON.stringify({url:'http://127.0.0.1:9000'});
      if (mockFiles.has(file)) return mockFiles.get(file);
      throw Object.assign(Error('absent'),{code:'ENOENT'});
    },
    unlinkSync() {}, mkdirSync() {},
    writeFileSync(file,value) { mockFiles.set(file,value); },
    renameSync(file,to) { mockFiles.set(to,mockFiles.get(file)); mockFiles.delete(file); },
    promises:{readdir:async () => []},
  };
  return fromAssets(name);
}
let adbTransport;
const retainedId = 'd939a94c-ac25-4e26-b669-71acf75b021c';
const activity = [];
async function transport(url,opts) {
  if (new URL(url).pathname === '/activity') {
    const id = opts.headers.Authorization.slice('Bearer '.length);
    assert.equal(new URL(url).port, id === 'one' ? '9001' : '9002');
    activity.push(id);
    return new Response(null, {status:204});
  }
  const body = JSON.parse(opts.body);
  if (url === 'http://127.0.0.1:9000') {
    if (body.op === 'retainedWorkspace') return Response.json({ok:true,result:{id:retainedId}});
    if (adbTransport && (body.op === 'adbShell' || body.op === 'adbStatus')) return adbTransport(body, opts);
    const port = body.id === 'one' ? 9001 : 9002;
    return Response.json({ok:true,result:{id:body.id,root:body.root,url:'http://127.0.0.1:' + port,token:body.id,envId:'env-' + body.id}});
  }
  const project = opts.headers.Authorization.slice('Bearer '.length);
  assert.ok(trees.has(project));
  const [arg, options] = body;
  const resolved = typeof arg === 'string' ? posix.resolve(options?.cwd ?? '/workspace',arg) : arg.targetKey;
  const tree = resolved === profileFile ? sharedProfile : trees.get(project);
  const info = () => resolved === '/workspace/aaa' ? {type:'directory',version:project} :
    tree.has(resolved) ? {type:'file',version:'v1',size:Buffer.byteLength(tree.get(resolved))} : undefined;
  switch (new URL(url).pathname) {
    case '/fs/resolve': return Response.json({result:{displayPath:resolved,targetKey:resolved}});
    case '/fs/lstat':
    case '/fs/stat': return Response.json({result:info()});
    case '/fs/listDir': return Response.json({result:[...tree.keys()].filter(file=>posix.dirname(file)===resolved)
      .map(file=>({name:posix.basename(file),type:'file',version:project,target:{displayPath:file,targetKey:file}}))});
    case '/fs/writeText': tree.set(resolved,options); return Response.json({result:{version:'v1',kind:'created'}});
    case '/fs/readText': return Response.json({result:tree.get(resolved)});
    case '/fs/readBytes': return new Response(tree.get(resolved));
    default: throw Error('Unexpected worker operation ' + url);
  }
}
async function main(imageHome) {
  const code = fs.readFileSync(path.join(assets,'project-routing.cjs'),'utf8');
  new Function('require','process','fetch',code)(adapterRequire,{
    argv:['node','/opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'],
    env:{SUGAR_MANAGEMENT_TOKEN:'test'},
  },transport);
  const router = globalThis[Symbol.for('dsh.sugar.projects')];
  const same = projects.map(({id}) => ({id,title:'Same',defaultEnvironmentId:'env-' + id}));
  await router.setRegistry({list:()=>same, enqueueOperation:async run=>run(),
    environments:{mainDirectory:()=>projects[0].path},
    resolveBySession:id=>same.find(item=>'member-' + item.id === id)});
  const probe = (id, cwd = projects[0].path) => router.adbStatus({id,session:{header:{cwd}}});
  assert.equal((await probe('member-two')).id,'two');
  assert.equal((await probe('member-one')).id,'one');
  assert.throws(()=>probe('unassigned'), /ambiguous/);
  assert.throws(()=>probe('member-one', projects[1].path), /unavailable/);
  assert.throws(()=>router.checkNewProject({list:()=>projects},projects[0].path + '/child'), /overlap/);
  const resources = [{kind:'dir',path:projects[0].path}];
  router.checkResources({resources},resources);
  assert.throws(()=>router.checkResources({resources},[...resources,{kind:'dir',path:'/opt/dsh'}]));
  assert.throws(()=>router.checkResources({resources},[{kind:'dir',path:projects[1].path}]));
  // On restart with an empty registry, the v3 header index starts empty.
  // Only pin-matched, unowned conversations may return to a restored folder.
  const retained = {id:retainedId,path:'/workspace/retained'};
  for (const id of ['orphan','reassigned','other-dir']) router.pin(id,retained);
  const headers = new Map();
  const restored = await router.retainedWorkspace(retained.path,{
    headers, entities:new Map(),
    listStoredHeaders:async()=>['orphan','reassigned','other-dir','unrelated'].map(id=>({
      id, cwd:id === 'other-dir' ? projects[0].path : retained.path
    })),
    indexHeaders:rows=>rows.forEach(row=>headers.set(row.id,row)),
    indexLiveSessions() {},
    resolveBySession:id=>id === 'reassigned' ? projects[1] : undefined
  });
  assert.deepEqual(restored,{id:retainedId,sessionIds:['orphan']});
  await router.setRegistry({list:()=>projects});
  await require('./check-project-turns.cjs')(packages, assets, router, projects, activity);
  const knownRoot = projects[0].path;
  // Exercise the same router calls the model tool makes, outside AsyncLocalStorage.
  const caller = {id:'device-test', session:{header:{cwd:knownRoot}}};
  assert.equal(router.current(), undefined);
  assert.equal((await router.adbStatus(caller)).id, projects[0].id);
  assert.equal((await router.adbShell(caller,'id')).root, knownRoot);
  assert.throws(() => router.adbStatus({id:caller.id,session:{header:{cwd:projects[1].path}}}), /original project/);
  assert.throws(() => router.adbStatus(), /Missing original workspace/);
  let attempts = 0;
  adbTransport = () => { attempts++; throw TypeError('fetch failed'); };
  await assert.rejects(router.adbShell(caller,'input keyevent BACK'), /本次命令执行结果未知/);
  assert.equal(attempts, 1, 'a lost response must never replay a phone action');
  await assert.rejects(router.adbStatus(caller), /当前无线调试状态未知/);
  adbTransport = () => Response.json({ok:false,error:{code:'adb_shell_error',message:'ADB shell 未返回退出状态'}});
  await assert.rejects(router.adbShell(caller,'id'), {message:'ADB shell 未返回退出状态'});
  const canceled = new AbortController();
  adbTransport = (_body, opts) => new Promise((_,reject) => {
    opts.signal.addEventListener('abort', () => reject(opts.signal.reason), {once:true});
  });
  const pending = router.adbShell(caller,'id',canceled.signal);
  canceled.abort();
  await assert.rejects(pending, {name:'AbortError'});
  adbTransport = undefined;
  const pluginFs=globalThis[Symbol.for('dsh.sugar.pluginBuiltins')].fs;
  let pluginMode='workspace-write';
  const pluginContext={get(name){assert.equal(name,'sandboxPolicy');return {resolve({session}){assert.equal(session,caller.session);return {mode:pluginMode};}};}};
  await router.executeTools(caller,pluginContext,async()=>{
    pluginMode='read-only';
    assert.throws(()=>pluginFs.writeFileSync('/workspace/read-only.png','x'),e=>e.code==='EACCES'&&/read-only/.test(e.message));
    await new Promise(resolve=>setTimeout(resolve,1));
    assert.throws(()=>pluginFs.mkdirSync('/workspace/new'),e=>e.code==='EACCES'&&/read-only/.test(e.message));
  });
  assert.throws(()=>pluginFs.mkdirSync('/workspace/new'),e=>e.code==='EACCES'&&!/read-only/.test(e.message));
  const write = {mode:'workspace-write',workspaceRoot:'/workspace'};
  assert.equal(router.projectPolicy(knownRoot,write),write);
  assert.throws(()=>router.projectPolicy(knownRoot,{...write,workspaceRoot:'/workspace/sub'}),/two filesystems/);
  assert.throws(()=>router.projectPolicy(knownRoot,{...write,additionalWritableRoots:['/extra']}),/two filesystems/);
  // Apply every recipe through the actual loaders, including rarely imported modules.
  const recipes = {...fromAssets('./project-hooks.json'), ...fromAssets('./project-creator-hooks.json')};
  const clients = new Map();
  for (const [name, recipe] of Object.entries(recipes)) {
    const source = fs.readFileSync(path.join(packages,name));
    if (name.endsWith('/lib/client.js')) {
      const id = '@deepseek-ai/' + recipe.name;
      assert.notEqual(router.clientRevision(id,'000000000000'),'000000000000');
      const code = router.clientBundle(id,source).toString();
      new (require('node:vm').Script)(code,{filename:name});
      clients.set(recipe.name,code);
    } else {
      const patched = load(guest+name,{},()=>({source}));
      assert.notEqual(patched.source,source,name);
      require('node:child_process').execFileSync(process.execPath,['--check','--input-type=module'],{input:patched.source,windowsHide:true});
    }
  }
  registerHooks({load(url,ctx,next) {
    const result = next(url,ctx);
    return url.startsWith(base) ? load(guest+url.slice(base.length),ctx,()=>result) : result;
  }});
  await require('./check-project-subagents.cjs')(packages, router, projects);
  await require('./check-project-model-outputs.cjs')(packages, projects);
  const pkg = name => require(path.join(packages,name,'lib/index.js'));
  const {WorkingDirectoryService} = pkg('dsh-working-directory');
  const {WorkspaceFiles} = pkg('dsh-api-workspace-files');
  class ProjectFs {}
  router.routeFs(ProjectFs,Error);
  const fileSystem = new ProjectFs();
  const registration = new Map();
  const working = Object.create(WorkingDirectoryService.prototype);
  // Exercise actual DSH projection init, history replay, wire view and current directory.
  let projection, origin;
  Object.defineProperty(working,'ctx',{value:{
    sessionProjections:{register(value) {
      if (value.key === 'sugarWorkspaceRoot') { origin=value; return {}; }
      if (value.key === 'workingDirectory') projection=value;
      return {stateOf:s=>registration.get(s) ?? value.init(s.header)};
    }},
    systemPrompt:{context(){},getContextOrder(){}},on(){},effect(){},
  }});
  const {Service,Context} = require(path.join(packages,'cordis'));
  await working[Service.init]();
  let liveSession, storedSession;
  const preview = Object.create(WorkspaceFiles.prototype);
  Object.defineProperties(preview,{
    ctx:{value:{
      fs:fileSystem,
      // Guest cwd and policy roots are shared across projects. Only the header identifies the worker.
      sandboxPolicy:{resolve:()=>({workspaceRoot:'/workspace'})},
      get:name=>({
        sessions:{get:()=>liveSession},
        sessionPersistence:{stat:async()=>storedSession},
        workingDirectory:{host:session=>session.host ?? null},
        sessionProjections:{getProjectionsFromCache:()=>({asOfSeq:1,meta:{},
          values:{workingDirectory:'/workspace/aaa',workingDirectoryHost:null}})},
      })[name],
    }}, config:{value:{maxFileBytes:1024,maxEntries:32}},
  });
  const registeredTools = new Map();
  const attachments = imageTest && new (pkg('dsh-attachment-local').LocalAttachmentStore)(
    new (require(path.join(packages,'cordis')).Context)(), {dshHome:imageHome});
  const llm = {resolveModelInfo: async () => ({inputModalities:['image']})};
  const sharp = imageTest && require(path.join(packages,'../sharp'));
  let committed;
  const ctx = {
    fs:fileSystem,tools:{register(tool){registeredTools.set(tool.name,tool);}},
    inject(names, activate) { if (!names.includes('execHosts')) activate(this); },
    get: name => ({attachments, llm})[name],
    agents:{turnBoundaryOf:()=>({openTurnStartSeq:1,lastTurn:1})},
    workingDirectory:{ensure:async agent=>working.get(agent.session)},
    on(name,fn){assert.equal(name,'tools/result');committed=fn;},
    systemPrompt:{section(){},getSectionOrder(){}}, emit(){}, waterfall:async()=>undefined,
  };
  pkg('dsh-tool-present').apply(ctx,{maxFiles:8});
  pkg('dsh-tool-fs').apply(ctx,{read:true,readImage:imageTest,write:true,readLimit:10,readMaxLineLength:100,readMaxBytes:1024,readStreamMinSize:1024});
  const present=registeredTools.get('present');
  const profileTools = new Map();
  let profileMode;
  const sandboxPolicy = {resolve: () => ({mode:profileMode, workspaceRoot:'/workspace'})};
  const sandboxFs = Object.create(pkg('dsh-fs-sandbox').SandboxedFileSystem.prototype);
  Object.defineProperties(sandboxFs,{ctx:{value:{sandboxPolicy}},defaultMode:{value:'workspace-write'}});
  const sandboxCtx = {...ctx, fs:sandboxFs,
    tools:{register:tool=>profileTools.set(tool.name,tool)},
    get:name=>name === 'sandboxPolicy' ? sandboxPolicy : ctx.get(name)};
  pkg('dsh-tool-fs').apply(sandboxCtx,{read:true,write:true,readLimit:10,readMaxLineLength:100,readMaxBytes:1024,readStreamMinSize:1024});
  // Exercise the actual browser tap/open callbacks with a session that has since changed cwd.
  const chat=clients.get('dsh-client-ui-chat'), cards=clients.get('dsh-client-ui-deliverables');
  // The upstream tree now passes absolute locations for both listing and watching.
  const tree=clients.get('dsh-client-ui-sidebar-files');
  const treeRoot=new Function(tree.match(/function resolveWorkingDirectory\([^{]*\{[^}]*\}/)[0]+'\nreturn resolveWorkingDirectory;')();
  const locationOf=new Function(tree.match(/const locationOf=.+?;/)[0]+'\nreturn locationOf;')();
  assert.deepEqual(locationOf('/workspace/aaa'),{path:'/workspace/aaa'});
  assert.deepEqual(locationOf('/remote','other'),{path:'/remote',hostId:'other'});
  const openBody=chat.match(/openFile:(async\(path,options\)=>\{[\s\S]*?await Promise.resolve\(\)\}),/)[1];
  const tapBody=cards.match(/onPreview:\(0,react\.useCallback\)\((\(\)=>\{openFile\(file\.path[^;]*;\}),/)[1];
  let opened;
  const addressBody=chat.match(/function fileAddressFor\([\s\S]*?(?=function fileMediaUrl\()/)[0];
  const address=new Function('sessionFileAddress','resolveWorkspacePath',addressBody+'\nreturn fileAddressFor;')((_id,p)=>p,(cwd,p)=>posix.resolve(cwd,p));
  const open = new Function('ctx','session','sessionId','sessionExecutionHost','fileAddressFor','return '+openBody)(
    {sidebarRight:{openResource:address=>{opened=address;}}},
    {workingDirectory:()=>'/workspace/moved',projections:{faceOf:key=>({getSnapshot:()=>key === 'sugarWorkspaceRoot' ? '/workspace' : null})}},'session-one',
    ()=>undefined,address,
  );
  const tap=new Function('file','openFile','return '+tapBody);
  const menuRoot=cards.match(/const projectedCwd = .*?(?=const states=usePresentedOpen)/)[0];
  const menuPath=cards.match(/contextMenuProps:getTriggerProps\(\{kind:.+?value:\{sessionId,path:(.+?),\.\.\.hostId/)[1];
  const menu=new Function('file','useProjection','useSession','resolveWorkingDirectory','resolveWorkspacePath',menuRoot+'return '+menuPath);
  const signal = AbortSignal.timeout(10000);
  let firstTarget;
  for (const project of projects) {
    let delivery;
    const session = {header:{cwd:project.path},requestHeader:()=>({config:{provider:'fixture',model:'vision'}}),
      append(event,data) {assert.equal(event,'deliverables/presented');delivery=data;}};
    const agent = {session,id:'session-'+project.id};
    const exec = {agent,signal,callId:'deliver'};
    liveSession = session;
    const scope = await preview.scopeOf(agent.id, signal);
    assert.deepEqual(scope, {workspaceRoot:project.path,sessionId:agent.id,roots:[{host:{kind:'local'},rootDir:'/workspace'}]});
    await assert.rejects(preview.list(scope,locationOf('/workspace-sibling'),signal),/outside the workspace/);
    await assert.rejects(preview.stat(scope,locationOf('relative'),signal),/absolute path/);
    await assert.rejects(preview.stat(scope,locationOf('/workspace/index.html','other'),signal),/not authorized/);
    liveSession = {...session,host:{id:'remote',cwd:'/remote'}};
    const remote = await preview.scopeOf(agent.id,signal);
    assert.deepEqual(remote.roots,[{host:{kind:'exec-host',id:'remote'},rootDir:'/remote'}]);
    assert.equal(remote.workspaceRoot,undefined);
    await assert.rejects(preview.stat(remote,locationOf('/workspace/index.html'),signal),/not authorized/);
    storedSession = {header:session.header,eventCount:2};
    liveSession = undefined;
    assert.deepEqual(await preview.scopeOf(agent.id, signal), scope);
    storedSession.eventCount++;
    await assert.rejects(preview.scopeOf(agent.id, signal),/could not be verified/);
    storedSession = undefined;
    assert.equal(await preview.scopeOf(agent.id, signal), undefined);
    assert.equal(working.get(session),'/workspace');
    assert.equal(origin.wire.view(origin.init(session.header)),'/workspace');
    assert.equal(projection.wire.view(projection.init(session.header)),'/workspace');
    const historical = projection.apply(projection.init(session.header),{type:'workspace-root/change',data:{cwd:'/workspace/aaa'}});
    assert.equal(projection.wire.view(historical),'/workspace/aaa');
    assert.equal(treeRoot(undefined,project.path),undefined,'do not fall back to the coordinator path before projection');
    assert.equal(treeRoot(projection.wire.view(projection.init(session.header)),project.path),'/workspace');
    assert.equal(router.sessionRoot(project.path+'/aaa'),'/workspace/aaa');
    assert.throws(()=>router.childDirectory(project.path+'/aaa','/workspace'),/parent workspace/);
    const names=['index.html','/workspace/aaa/index.html'];
    const expected=['/workspace/index.html','/workspace/aaa/index.html'];
    await router.within(project.path,async () => {
      const attachment = '/home/sugar/.dsh/attachments/v1/objects/aa/' + 'a'.repeat(64);
      assert.equal(fileSystem.processPathFromHostPath(attachment),attachment);
      assert.equal(fileSystem.processPathFromHostPath('/home/sugar/.dsh/unrelated.txt'),undefined);
      const writeProfile = text => profileTools.get('write').execute({file_path:profileFile, content:text},exec);
      const readProfile = () => profileTools.get('read').execute({file_path:profileFile},exec);
      if (project === projects[0]) {
        profileMode = 'danger-full-access';
        assert.equal((await writeProfile('shared')).path,profileFile);
      }
      for (profileMode of ['workspace-write','read-only']) {
        assert.equal((await readProfile()).lines[0].text,'shared');
        await assert.rejects(writeProfile('denied'),/file access denied/);
      }
      profileMode = 'danger-full-access';
      if (project === projects[1]) {
        assert.equal((await writeProfile('updated')).path,profileFile);
        assert.equal(sharedProfile.get(profileFile),'updated');
      }
      if (imageTest) {
        const width = project.id === 'one' ? 2 : 4;
        const bytes = await sharp({create:{width,height:3,channels:4,background:'#29c'}}).png().toBuffer();
        const tree = trees.get(project.id);
        tree.set('/workspace/q1.png', bytes);
        if (project.id === 'one') tree.set('/workspace/only-in-one.png', bytes);
        const tool = registeredTools.get('read_image');
        for (const file_path of ['q1.png', '/workspace/q1.png']) {
          const result = await tool.execute({file_path},exec);
          assert.equal(result.path,'/workspace/q1.png');
          const [text, picture] = tool.output.render({file_path},result);
          assert.match(text.text,/image\/png/);
          assert.equal(picture.type,'image');
          const stored = await attachments.readImage(picture.attachment);
          const metadata = await sharp(stored.data).metadata();
          assert.deepEqual([metadata.width,metadata.height], [width,3]);
        }
        if (project.id === 'two') await assert.rejects(
          tool.execute({file_path:'only-in-one.png'},exec),/not found/);
      }
      for (const [i,name] of names.entries()) {
        const target=await fileSystem.resolve(name,{cwd:working.get(session)});
        assert.equal(fileSystem.processPath(target),expected[i]);
        const written=await registeredTools.get('write').execute({file_path:name,content:project.id+'-'+i},exec);
        assert.equal(written.path,expected[i]);
        const read=await registeredTools.get('read').execute({file_path:name},exec);
        assert.equal(read.path,expected[i]);
        assert.equal(read.lines[0].text,project.id+'-'+i);
        if (i === 0 && !firstTarget) firstTarget=target;
      }
      const nested = await registeredTools.get('read').execute({file_path:'aaa/index.html'},exec);
      assert.equal(nested.path,expected[1]);
      assert.equal(nested.lines[0].text,project.id+'-1');
      if (project.id === 'two') assert.throws(()=>fileSystem.processPath(firstTarget),/another workspace/);
      const result=await present.execute({files:names.map(path=>({path}))},exec);
      assert.deepEqual(result.files.map(f=>f.path),expected);
      committed(exec,{isError:false});
    },agent.id);
    assert.deepEqual(delivery.files.map(f=>f.path),['index.html','aaa/index.html']);
    for (const [i,file] of delivery.files.entries()) {
      const reply=await preview.readBytes(scope,locationOf(expected[i]),{},signal);
      assert.equal(reply.absolutePath,expected[i]);
      assert.equal(reply.data.toString(),project.id+'-'+i);
      for (const saved of [file.path,expected[i]]) {
        tap({path:saved},open)();
        assert.equal(opened,expected[i]);
        assert.equal(menu({path:saved},key=>key==='sugarWorkspaceRoot'?'/workspace':key==='workingDirectory'?'/workspace/moved':null,
          ()=>project.path,(cwd,fallback)=>cwd??fallback,(cwd,p)=>posix.resolve(cwd,p)),opened,'file menu and preview use the same location');
        assert.equal((await preview.readBytes(scope,locationOf(opened),{},signal)).data.toString(),project.id+'-'+i);
      }
    }
    registration.set(session,historical);
    const location = locationOf(treeRoot(projection.wire.view(historical),project.path));
    assert.deepEqual(location,{path:'/workspace/aaa'});
    const listing = await preview.list(scope,location,signal);
    assert.equal(listing.path,'aaa');
    assert.deepEqual(listing.entries.map(e=>e.name),['index.html']);
    // A change stream must retain its original worker even across async iterator turns.
    const watchContext = new Context();
    watchContext.provide('fs',fileSystem);
    const watcher = new WorkspaceFiles(watchContext,{nativeOpen:false});
    const changes = watcher.changes(scope,location,signal);
    try {
      assert.deepEqual((await changes.next()).value,{kind:'ready'});
      const observed = await router.within(project.path,()=>fileSystem.resolve(location.path),agent.id);
      watchContext.emit('fs/observed',observed,{});
      assert.deepEqual((await changes.next()).value,{kind:'change',change:{absolutePath:location.path,version:project.id}});
    } finally {
      await changes.return();
      await watchContext.fiber.dispose();
    }
    await router.within(project.path,async()=>{
      assert.equal(working.get(session),'/workspace/aaa');
      const currentFile = await registeredTools.get('read').execute({file_path:'index.html'},exec);
      assert.equal(currentFile.path,expected[1]);
      assert.equal(currentFile.lines[0].text,project.id+'-1');
      assert.equal((await present.execute({files:[{path:'index.html'}]},exec)).files[0].path,expected[1]);
    },agent.id);
  }
  await assert.rejects(router.within(projects[1].path,async()=>{},'session-one'),/original project/);
  console.log('Project paths passed: %d adapters, working-directory replay, directory listing and watching, relative and absolute I/O, same-name directories, persisted deliverables, preview bytes and cross-project isolation.',Object.keys(recipes).length);
  if (imageTest) console.log('read_image passed: per-project PNG bytes, relative and absolute paths, native sharp normalization, durable model attachment and cross-project denial.');
}
const imageHome = imageTest && fs.mkdtempSync(path.join(require('node:os').tmpdir(),'sugar-read-image-'));
main(imageHome).catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  if (imageHome) fs.rmSync(imageHome,{recursive:true,force:true});
});
