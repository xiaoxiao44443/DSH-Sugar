// node scripts/check-workspace-picker.mjs <unpacked-opt-dsh>
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, rmdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';

if (!process.argv[2]) throw new Error('Pass the unpacked DSH installation containing node_modules');
const installation = resolve(process.argv[2]);
const modules = join(installation, 'node_modules/@deepseek-ai');
const scratch = await mkdtemp(join(tmpdir(), 'sugar-picker-'));
const workspace = join(scratch, 'workspace');
const home = join(scratch, 'home/sugar/aaaa');
let ctx;
try {
  for (const directory of [join(workspace, 'aaa'), join(workspace, 'default-workspace'), join(home, 'home-only')]) {
    await mkdir(directory, {recursive:true});
  }
  // Use the published browse backend and apply only Sugar’s default-path policy.
  const source = await readFile(new URL('../app/src/main/assets/guest/workspace-directory-picker.mjs', import.meta.url), 'utf8');
  const plugin = join(scratch, 'picker.mjs');
  await writeFile(plugin, source
    .replace("'/workspace'", () => JSON.stringify(workspace)));
  const {Context} = await import(pathToFileURL(join(modules, 'cordis/lib/index.js')));
  const {default:Picker} = await import(pathToFileURL(join(modules, 'dsh-host-directory-picker-browse/lib/index.js')));
  const sugar = await import(pathToFileURL(plugin));
  ctx = new Context();
  await ctx.plugin(Picker, {maxEntries:1000}).await();
  await ctx.plugin(sugar).await();
  const api = ctx.directoryPicker.capability();
  assert.equal(api.kind, 'browse');
  assert.equal(api, ctx.directoryPicker.capability());

  // Capture the two packaged UI contributions and forward their listing requests directly to Cordis.
  let ui;
  const bundlePath = 'dsh-client-ui-directory-picker-browse/lib/client.js';
  let client = await readFile(join(modules, bundlePath), 'utf8');
  const hooks = JSON.parse(await readFile(new URL('../app/src/main/assets/guest/project-hooks.json', import.meta.url)));
  const recipe = hooks[bundlePath];
  assert.equal(createHash('sha256').update(client).digest('hex'), recipe.hash);
  for (const [before, after] of recipe.edits) {
    assert.equal(client.split(before).length, 2, 'DSH picker adapter source has changed');
    client = client.replace(before, () => after);
  }
  const factories = new Map(), slots = new Map();
  const environment = {
    window:{__ModuleLoader__:{load:({factory}) => { ui = factory(() => ({createElement:(type, props) => ({type, props})})); }}},
    __DSH_DIRECTORY_PICKER_BACKEND__:{kind:'browse'}
  };
  const context = {
    effect(){}, locale:{bind:() => String}, uiWorkspace:{listDirectory:api.list, createDirectory:api.createDirectory},
    slots:{
      inject(name, callback) { return callback(); },
      registerFactory({name, inject}, flow) { factories.set(name, {...inject(), flow}); },
      register({name}, flow) { slots.set(name, flow); }
    }
  };
  runInNewContext(client, environment);
  ui.apply(context);
  runInNewContext(await readFile(join(modules,'dsh-host-directory-picker-auto/lib/client.js'),'utf8'), environment);
  ui.apply(context);
  function renderFactorySlot(name, props) {
    const {flow, ...injected} = factories.get(name);
    return flow({...injected, ...props, renderFactorySlot});
  }
  const entry = name => ({...factories.get('directory.browser.web'),
    flow: props => slots.get(name)({...props, renderFactorySlot})});
  const hero = entry('conversation.hero.workspace.directoryFlow');
  const sidebar = entry('sidebar.workspaces.directoryFlow');
  const picker = entry('workspace.picker.directoryFlow');
  assert.equal(picker.flow({open:false}), null);
  for (const [round, entry] of [hero, sidebar, picker, hero, sidebar, picker].entries()) {
    if (round === 2) await mkdir(join(workspace, 'bbb'));
    if (round === 4) await rmdir(join(workspace, 'bbb'));
    assert.equal(entry.flow({open:false}), null, 'closing must unmount the previous browser');
    assert.equal(entry.flow({open:true}).props.open, true);
    const list = await entry.listDirectory();
    assert.equal(list.path, workspace);
    const expected = round === 2 || round === 3 ? ['aaa', 'bbb', 'default-workspace'] : ['aaa', 'default-workspace'];
    assert.deepEqual(list.entries.map(row => row.name), expected);
    const explicit = await entry.listDirectory(home);
    assert.equal(explicit.path, home);
    assert.deepEqual(explicit.entries.map(row => row.name), ['home-only']);
  }
  for (const parent of [join(scratch, 'home'), join(scratch, 'home/sugar')]) {
    const created = await hero.createDirectory(parent, 'new project');
    assert.equal(created, join(parent, 'new project'));
    const listing = await sidebar.listDirectory(created);
    assert.equal(listing.path, created);
    assert.equal(listing.crumbs.at(-2).path, parent);
    assert.deepEqual(listing.entries, []);
  }
  await assert.rejects(hero.listDirectory(undefined, AbortSignal.abort()), {name:'AbortError'});

  // The Android bridge gives each independent registration a fresh slug, even
  // though both grants may point to the same directory on the phone.
  const items = [];
  const clientWindow = {__ModuleLoader__:{load:entry=>{ui = entry.factory();}}};
  runInNewContext(await readFile(new URL('../app/src/main/assets/guest/dsh-sugar-workspace/client.js',import.meta.url),'utf8'), {
    window:clientWindow, installSugarDirectoryPicker(){}, installWorkspaceUiExtras(){}
  });
  ui.apply({
    effect:fn=>fn(),
    remoteAccess:{whenAccess:(_,fn)=>fn(),source:()=>({getSnapshot:()=>true})},
    uiWorkspace:{async createDirectory(parent){assert.equal(parent,'/workspace');}},
    workspaces:{
      list:{getSnapshot:()=>({items})},
      async create({path}) {
        const row = {workspaceId:'w' + items.length,path,title:path.slice('/workspace/'.length)};
        items.push(row);
        return row;
      },
      async rename(id,name) { items.find(row=>row.workspaceId===id).title=name; }
    }
  });
  const register = clientWindow.__dshSugarRegisterLocal;
  const slugA = 'local-' + 'a'.repeat(64), slugB = 'local-' + 'b'.repeat(64);
  assert.equal(await register(slugA,'Photos'), 'w0');
  assert.equal(await register(slugB,'Photos'), 'w1');
  assert.deepEqual(items.map(row=>row.title),['Photos','Photos (2)']);
  assert.equal(await register(slugB,'Photos','w1'), 'w1');
  await assert.rejects(register(slugB,'Photos','w0'));
  await assert.rejects(register('../escape','Photos'));
  assert.equal(items.length,2);
  console.log('PASS: six picker openings, refreshed folders, explicit paths and independent Android registrations');
} finally {
  try { await ctx?.fiber.dispose(); } finally { await rm(scratch, {recursive:true, force:true}); }
}
