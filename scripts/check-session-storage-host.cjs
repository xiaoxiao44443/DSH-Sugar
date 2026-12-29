'use strict';

// node scripts/check-session-storage-host.cjs <unpacked-opt-dsh>
// Use the same Cordis plugin and storage providers as the Android web host.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {createRequire,registerHooks} = require('node:module');
const {pathToFileURL} = require('node:url');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');

test('DSH session inventory, archived details and retained attachments', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'sugar-session-host-'));
  const router = Symbol.for('dsh.sugar.projects');
  let ctx, manage;
  t.after(async () => {
    try { await ctx?.fiber.dispose(); }
    finally {
      delete globalThis[router];
      await fs.rm(home, {recursive:true, force:true, maxRetries:3});
    }
  });
  process.env.DSH_HOME = home;
  process.env.NARB_DISABLE_NATIVE_CACHE = '1';
  const adapter = require('../app/src/main/assets/guest/project-hooks.json')['dsh-workspace/lib/index.js'];
  const workspaceModule = pathToFileURL(path.resolve(process.argv[2],
    'node_modules/@deepseek-ai/dsh-workspace/lib/index.js')).href;
  const hook = registerHooks({load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (url !== workspaceModule) return result;
    let source = Buffer.from(result.source).toString('utf8');
    for (const [before,after] of adapter.edits) {
      assert.equal(source.split(before).length,2);
      source = source.replace(before,()=>after.replaceAll('SUGAR_HOOK',"globalThis[Symbol.for('dsh.sugar.projects')]"));
    }
    return {...result,source};
  }});
  t.after(()=>hook.deregister());
  let registry;
  globalThis[router] = {
    setRegistry(value) { registry = value; },
    isWorkspaceRoot: root => root === cwd,
    pin() {},
    syncRegistry() {},
    touchActiveWorkspace() {},
    attachSessionStorage(handler) { manage = handler; return () => { manage = undefined; }; }
  };
  const start = async host => {
    const from = createRequire(path.resolve(host, 'package.json'));
    const pkg = name => from('@deepseek-ai/' + name);
    ctx = new (pkg('cordis').Context)();
    const install = async (name, config = {}) => {
      const plugin = pkg('dsh-' + name);
      await ctx.plugin(plugin.default ?? plugin, config).await();
    };
    ctx.provide('llm', {}); // No inference or account needed.
    await install('storage');
    await install('storage-json', {root:path.join(home, 'storages')});
    await install('storage-domain', {backend:'json'});
    await install('session-persistence-jsonl', {root:path.join(home, 'sessions')});
    await install('attachment-local', {dshHome:home});
    for (const name of ['session-data-persisted', 'session-store', 'session-projection', 'agent',
      'system-prompt', 'tools', 'tool-registry-native']) await install(name);
    // Profiles created before 0.3 may still contain this deprecated option.
    await install('agent-loop', {agents:[]});
    return {install,pkg};
  };
  const openRegistry = async (install, includeWorkspace = true) => {
    if (includeWorkspace) await install('workspace');
    await install('session-projection-cache', {writeEveryEvents:200, writeIntervalMs:5000});
    await install('session-query-sqlite', {path:':memory:', openAt:'never'});
    await install('session-title', {fallbackMaxWords:5, fallbackMaxBytes:40, maxTitleBytes:80});
  };
  // Use a previous v2 or v3 workspace host when available. CI only needs the current host
  // and an exact v2 registry fixture alongside a real persisted conversation.
  const legacyHost = process.env.DSH_LEGACY_HOST;
  const {install,pkg} = await start(legacyHost || process.argv[2]);
  const cwd = await fs.realpath(home);
  let legacy, environmentId;
  await openRegistry(install, Boolean(legacyHost));
  if (legacyHost) {
    legacy = await ctx.workspaceRegistry.create(cwd, 'Fixture');
    environmentId = legacy.defaultEnvironmentId;
    assert.equal(environmentId == null ? legacy.path : ctx.workspaceRegistry.environments.mainDirectory(environmentId), cwd);
  }
  const id = 'sugar-test';
  const handle = await ctx.agents.create({sessionId:id, meta:{cwd},
    agentOptions:{provider:'fixture', model:'offline'}});
  const session = handle.agent.session;
  const data = Buffer.from('test attachment');
  const attachment = await ctx.attachments.saveFile({data, name:'note.txt'});
  const content = [{type:'text', text:'Example'}, {type:'file', attachment}];
  session.append('user/message', pkg('dsh-llm').createUserMessage({source:{kind:'user'}, content}), {surfaceOp:'append'});
  await ctx.sessions.flush(session);

  await handle.dispose();
  const workspaceId = legacy?.id ?? require('node:crypto').randomUUID();
  const registryFile = path.join(home, 'storages', 'workspace.json');
  if (legacy) {
    await legacy.attachSession(id);
    await ctx.workspaceRegistry.archiveSession(id);
  } else {
    const now = new Date().toISOString();
    await fs.mkdir(path.dirname(registryFile), {recursive:true});
    await fs.writeFile(registryFile, JSON.stringify({unit:{name:'workspace',version:2},
      global:{initialized:true,workspaceIds:[workspaceId],archivedSessionIds:[id],pinnedSessionIds:[]},
      tables:{workspaces:{[workspaceId]:{path:cwd,title:'Fixture',sessionIds:[id],createdAt:now,updatedAt:now}}}}));
  }
  await ctx.fiber.dispose();
  const version = async () => JSON.parse(await fs.readFile(registryFile, 'utf8')).unit.version;
  assert.equal(await version(), environmentId == null ? 2 : 3);
  const scheduleFile = path.join(home, 'storages', 'schedule.json');
  const record = {id:'fixture', kind:'after', title:'Reminder', prompt:'Offline',
    afterSeconds:3600, scheduledAt:new Date(Date.now() + 3600000).toISOString()};
  await fs.writeFile(scheduleFile, JSON.stringify({unit:{name:'schedule',version:2},
    tables:{tasks:{fixture:{record,status:'paused',target:{kind:'new',create:{cwd}}}}}}));
  const list = async () => {
    const {rows, partial} = await manage({op:'list'});
    assert.equal(partial, false);
    return rows;
  };
  let workspace;
  for (let boot = 0; boot < 2; ++boot) {
    const current = await start(process.argv[2]);
    await openRegistry(current.install);
    ctx.provide('fs', fs);
    await current.install('sandbox-policy', {mode:'workspace-write',workspaceRoot:cwd});
    await current.install('session-environment');
    assert.equal(registry.resolveBySession(id).id,workspaceId);
    await current.install('schedule');
    // The first delivery pass adopts directory targets asynchronously.
    let scheduled;
    for (let n = 0; n < 100; ++n) {
      scheduled = JSON.parse(await fs.readFile(scheduleFile, 'utf8')).tables.tasks.fixture;
      if (scheduled.target.create.destination) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(scheduled.status, 'paused');
    assert.deepEqual(scheduled.target.create.destination, {kind:'workspace', workspaceId});
    await ctx.plugin(require('../app/src/main/assets/guest/dsh-sugar-workspace/index.js')).await();
    assert.equal(await version(), 3);
    workspace = ctx.workspaceRegistry.resolveBySession(id);
    assert.equal(workspace.id, workspaceId);
    assert.equal((await ctx.workspaceRegistry.create(cwd, 'Other title')).id, workspaceId);
    assert.equal(ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId), cwd);
    environmentId ??= workspace.defaultEnvironmentId;
    assert.equal(workspace.defaultEnvironmentId, environmentId);
    const [migrated] = await list();
    assert.equal(migrated.workspaceKey, 'workspace:' + workspaceId);
    assert.equal(migrated.archived, boot === 0);
    if (!boot) await ctx.workspaceRegistry.unarchiveSession(id);
    const resumed = await ctx.agents.resume({resumeSessionId:id, agentOptions:{provider:'fixture',model:'offline'}});
    const agent = resumed.agent;
    const environment = () => agent.session.readonlyView().getState('environment')?.value;
    if (boot) assert.equal(environment()?.id, environmentId, 'environment replays after restart');
    await ctx.waterfall('agent/pre-step',{agent,step:1,messages:[],signal:new AbortController().signal},async()=>{});
    assert.equal(environment()?.id, environmentId, 'first step follows the migrated project');
    await ctx.sessions.flush(agent.session);
    await ctx.sessionProjectionCache.write(agent.session);
    await resumed.dispose();
    if (!boot) await ctx.fiber.dispose();
  }
  const [row] = await list();
  assert.equal(row.id, id);
  assert.equal(row.title, 'Example');
  assert.equal(row.workspace, 'Fixture');
  assert.equal(row.canDelete, true);
  assert.equal(row.archived, false);
  assert(row.transcriptBytes > 0);

  await ctx.workspaceRegistry.archiveSession(id);
  const [archived] = await list();
  assert.equal(archived.archived, true);
  assert.equal(archived.title, row.title);
  const detail = await manage({op:'detail', id});
  assert.equal(detail.totalFiles, 1);
  const {fileId} = detail.files[0];
  const file = await manage({op:'resolveAttachment', id, fileId});
  assert.equal(file.name, 'note.txt');
  assert.equal(file.bytes, data.length);
  assert.equal(ctx.agents.get(id), undefined);

  await manage({op:'delete', id, mode:'conversation'});
  assert.equal(await ctx.sessionPersistence.stat(id), undefined);
  assert.equal((await list())[0].attachmentsOnly, true);
  assert.equal((await manage({op:'resolveAttachment', id, fileId})).name, file.name);
  await manage({op:'delete', id, mode:'attachments'});
  assert.deepEqual(await list(), []);

  const ids = ['batch-one','batch-two','both-one','both-two','clean-one','clean-two','kept'];
  const shared = await ctx.attachments.saveFile({data:Buffer.from('shared attachment'), name:'shared.txt'});
  const batchContent = [{type:'text', text:'Bulk example'}, {type:'file', attachment:shared}];
  for (const sessionId of ids) {
    const agent = await ctx.agents.create({sessionId, meta:{cwd},
      agentOptions:{provider:'fixture', model:'offline'}});
    const current = agent.agent.session;
    current.append('user/message', pkg('dsh-llm').createUserMessage({source:{kind:'user'}, content:batchContent}), {surfaceOp:'append'});
    await ctx.sessions.flush(current);
    await workspace.attachSession(sessionId);
    await agent.dispose();
  }
  await ctx.workspaceRegistry.archiveSession(ids[1]);
  await ctx.workspaceRegistry.archiveSession('clean-two');
  const batch = ids.slice(0,2);
  await ctx.workspaceRegistry.archiveSession(ids[0]);
  const before = await list();
  for (const id of batch) {
    assert.equal(before.find(row => row.id === id).archived, true);
    await ctx.workspaceRegistry.unarchiveSession(id);
  }
  const restored = await list();
  assert.equal(restored.find(row => row.id === 'clean-two').archived, true);
  for (const id of batch) {
    const row = restored.find(row => row.id === id);
    assert.equal(row.archived, false);
    assert.equal(row.workspaceKey, 'workspace:' + workspaceId);
    assert.equal(row.transcriptBytes, before.find(row => row.id === id).transcriptBytes);
    const detail = await manage({op:'detail',id});
    assert.equal(detail.row.archived, false);
    assert.equal(detail.totalFiles, 1);
  }
  await ctx.workspaceRegistry.archiveSession(ids[1]);
  const act = (mode,ids) => manage({op:'deleteConversations',ids,mode});
  assert.deepEqual(await act('conversation',batch), {success:true,removed:batch,completed:batch});
  const remaining = await list();
  assert.deepEqual(remaining.filter(r => !r.attachmentsOnly).map(r => r.id).sort(), ids.slice(2).sort());
  for (const id of batch) {
    assert.equal(await ctx.sessionPersistence.stat(id), undefined);
    assert.equal(remaining.find(row => row.id === id)?.attachmentsOnly,true);
    assert.equal((await manage({op:'detail',id})).totalFiles,1);
  }
  const clear = ids.slice(4,6);
  assert.deepEqual(await act('attachments',clear), {success:true,removed:[],completed:clear});
  for (const id of clear) {
    assert(await ctx.sessionPersistence.stat(id));
    assert.equal((await manage({op:'detail',id})).totalFiles,0);
  }
  assert(ctx.workspaceRegistry.archivedSessionIds.includes('clean-two'));
  const both = ids.slice(2,4);
  assert.deepEqual(await act('both',both), {success:true,removed:both,completed:both});
  assert(!(await list()).some(row => both.includes(row.id)));
  assert.deepEqual(await act('attachments',batch), {success:true,removed:[],completed:batch});
  assert(!(await list()).some(row => row.attachmentsOnly));
  const kept = await manage({op:'detail',id:'kept'});
  assert.equal(kept.totalFiles,1);
  assert.equal((await manage({op:'resolveAttachment',id:'kept',fileId:kept.files[0].fileId})).name,'shared.txt');
});
