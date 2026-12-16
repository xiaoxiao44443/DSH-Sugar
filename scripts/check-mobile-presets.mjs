// Node 24+. Run with the unpacked opt/dsh and a fresh profile, without a model or phone.
import assert from 'node:assert/strict';
import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

if (process.argv.length !== 3) throw new Error('Usage: node scripts/check-mobile-presets.mjs <unpacked-opt-dsh>');
const guest = fileURLToPath(new URL('../app/src/main/assets/guest/', import.meta.url));
const packages = pathToFileURL(path.resolve(process.argv[2], 'node_modules/@deepseek-ai') + path.sep);
const previous = process.cwd();
const scratch = await mkdtemp(path.join(tmpdir(), 'sugar-mobile-presets-'));
const bridge = Symbol.for('dsh.sugar.projects');
let ctx;
try {
  process.chdir(scratch);
  process.env.DSH_HOME = path.join(scratch, 'home');
  process.env.DSH_TELEMETRY_DISABLED = '1';
  process.env.NARB_DISABLE_NATIVE_CACHE = '1';
  // Only register the two Android policy callbacks. Never authorize or run a command.
  globalThis[bridge] = {registerAdbGuide: () => () => {}, registerRootPolicy: () => () => {}};
  for (const name of ['dsh-sugar-adb', 'dsh-sugar-mobile-use']) {
    await cp(path.join(guest, name), name, {recursive: true});
    const file = path.join(name, 'index.js');
    const source = await readFile(file, 'utf8');
    await writeFile(file, source.replace('/opt/dsh/node_modules/@deepseek-ai/', () => packages.href));
  }
  await cp(path.join(guest, 'mobile-use-guide.md'), 'dsh-sugar-mobile-use/guide.md');
  const overlay = path.join(scratch, 'phone.patch.yml');
  // Match the Linux guest's desktop provider setting even when testing on Windows or macOS.
  const desktop = ['win32', 'darwin'].includes(process.platform);
  await writeFile(overlay, (desktop ? '- id: ui-cua\n  disabled: true\n' : '') + `- insert:
    - id: sugar-mobile-adb
      name: '${pathToFileURL('dsh-sugar-adb/index.js').href}'
    - id: sugar-mobile-use
      name: '${pathToFileURL('dsh-sugar-mobile-use/index.js').href}'
`);
  const {runProfile} = await import(new URL('dsh/lib/profile-boot.js', packages));
  const {createLaunchEnvironmentSnapshot} = await import(new URL('dsh-launch-environment/lib/index.js', packages));
  ({ctx} = await runProfile({profile: 'web', patchFiles: [overlay],
    environment: createLaunchEnvironmentSnapshot([]), args: ['--no-open', '--host', '127.0.0.1', '--port', '0']}));

  // Web tools normally appear only for a live Agent with a ready provider.
  // Give the registry two inert names so an empty allowlist cannot pass offline.
  const web = ['web_fetch', 'web_search'];
  const {defineTool} = await import(new URL('dsh-tools/lib/index.js', packages));
  for (const name of web) {
    ctx.tools.register(defineTool({
      name, description: 'Offline registry probe', parameters: {},
      output: {schema: {type:'string'}, render: () => []},
      execute: () => assert.fail('Registry probes must never run')
    }));
  }
  const phone = ['mobile_use', 'adb_status', 'adb_shell'];
  for (const preset of ['standard', 'chat']) {
    await using scope = await ctx.agentPresets.acquireScope(preset);
    const names = ctx.tools.getAll(scope.key).map(tool => tool.name);
    if (preset === 'chat') {
      assert.deepEqual(names.sort(), web);
      for (const name of web) assert.equal(ctx.tools.get(name, scope.key)?.name, name);
    }
    for (const name of phone) {
      assert.equal(names.includes(name), preset === 'standard', `${preset} listing ${name}`);
      assert.equal(Boolean(ctx.tools.get(name, scope.key)), preset === 'standard', `${preset} lookup ${name}`);
    }
  }
  console.log('PASS mobile presets: standard exposes phone tools, chat only exposes web search and fetch.');
} finally {
  try {
    await ctx?.fiber.dispose();
  } finally {
    delete globalThis[bridge];
    process.chdir(previous);
    await rm(scratch, {recursive:true, force:true, maxRetries:3});
  }
}
