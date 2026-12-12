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
    'system-prompt', 'tools', 'tool-registry-native', 'agent-loop', 'workspace']) await install(name);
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
});
