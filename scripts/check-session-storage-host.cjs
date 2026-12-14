'use strict';

// node scripts/check-session-storage-host.cjs <unpacked-opt-dsh>
// Use the same Cordis plugin and storage providers as the Android web host.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {createRequire} = require('node:module');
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
  const from = createRequire(path.resolve(process.argv[2], 'package.json'));
  const pkg = name => from('@deepseek-ai/' + name);
  ctx = new (pkg('cordis').Context)();
  const install = async (name, config = {}) => {
    const plugin = pkg('dsh-' + name);
    await ctx.plugin(plugin.default ?? plugin, config).await();
  };
  globalThis[router] = {
    touchActiveWorkspace() {},
    attachSessionStorage(handler) { manage = handler; return () => { manage = undefined; }; }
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
  await install('workspace');
  await install('session-projection-cache', {writeEveryEvents:200, writeIntervalMs:5000});
  await install('session-query-sqlite', {path:':memory:', openAt:'never'});
  await install('session-title', {fallbackMaxWords:5, fallbackMaxBytes:40, maxTitleBytes:80});
  await ctx.plugin(require('../app/src/main/assets/guest/dsh-sugar-workspace/index.js')).await();

  const list = async () => {
    const {rows, partial} = await manage({op:'list'});
    assert.equal(partial, false);
    return rows;
  };
  assert.deepEqual(await list(), []);
  const workspace = await ctx.workspaceRegistry.create(home, 'Fixture');
  const id = 'sugar-test';
  const handle = await ctx.agents.create({sessionId:id, meta:{cwd:workspace.path},
    agentOptions:{provider:'fixture', model:'offline'}});
  const session = handle.agent.session;
  const data = Buffer.from('test attachment');
  const attachment = await ctx.attachments.saveFile({data, name:'note.txt'});
  const content = [{type:'text', text:'Example'}, {type:'file', attachment}];
  session.append('user/message', pkg('dsh-llm').createUserMessage({source:{kind:'user'}, content}), {surfaceOp:'append'});
  await ctx.sessions.flush(session);
  await workspace.attachSession(id);
  const [row] = await list();
  assert.equal(row.id, id);
  assert.equal(row.title, 'Example');
  assert.equal(row.workspace, 'Fixture');
  assert.equal(row.canDelete, true);
  assert.equal(row.archived, false);
  assert(row.transcriptBytes > 0);

  await ctx.sessionProjectionCache.write(session);
  await handle.dispose();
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
    const agent = await ctx.agents.create({sessionId, meta:{cwd:workspace.path},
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
