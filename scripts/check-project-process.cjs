'use strict';

// Exercise both halves of Sugar's project bridge with the bundled DSH runner.
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {PassThrough, Readable} = require('node:stream');
const {text} = require('node:stream/consumers');
const {generate, resolveRunner} = require('./prepare-process-runner.cjs');
const guest = path.resolve(__dirname, '../app/src/main/assets/guest');

function checkImports() {
  const entry = 'import { f1 as bindManagedProcess, V as validateSubprocessSpec, a as spawnSubprocess } from "./runner-launch-rotated_X.js";';
  assert.deepEqual(resolveRunner(entry), {
    file: 'runner-launch-rotated_X.js',
    bindings: {bindManagedProcess:'f1', validateSubprocessSpec:'V', spawnSubprocess:'a'}
  });
  assert.throws(() => resolveRunner(''), /single DSH runner/);
  assert.throws(() => resolveRunner(entry + '\n' + entry), /single DSH runner/);
  assert.throws(() => resolveRunner(entry.replace('./runner', '../runner')), /single DSH runner/);
  assert.throws(() => resolveRunner(entry.replace('spawnSubprocess', 'other')), /Missing.*spawnSubprocess/);
  assert.throws(() => resolveRunner(entry.replace('a as', 'spawnSubprocess, a as')), /duplicate/);
}

async function checkPackageHome() {
  const launcher = '/fixture/landlock-run';
  const env = {HOME:'/home/sugar', npm_config_cache:'/tmp/custom'};
  let seen;
  const worker = require(path.join(guest, 'project-process-worker.cjs')).create({
    sandboxLauncher: launcher,
    launch(spec) {
      seen = spec;
      return {pid:1, done:Promise.resolve({exitCode:0})};
    }
  });
  const command = ['bash', '-c', 'npm install', '--rw', '/tmp'];
  const readOnly = [launcher, '--ro', '/', '--rw', '/dev/null'];
  const write = [...readOnly, '--rw', '/tmp', '--rw', '/workspace'];
  for (const [args, writable] of [[readOnly,false], [write,true], [[],false]]) {
    const argv = args.length ? [...args, '--', ...command] : command;
    const spec = {argv, cwd:'/workspace', env, stdio:{stdin:'ignore'}};
    const req = Readable.from([Buffer.from(JSON.stringify({id:randomUUID(), spec}))]);
    req.method = 'POST';
    const res = new PassThrough();
    res.writeHead = () => {};
    await worker.handle(req, res, '/process/start');
    assert.deepEqual(seen.argv, argv);
    assert.deepEqual(seen.env, writable ? {...env, SUGAR_PACKAGE_HOME:'/tmp/sugar-packages'} : env);
  }
}

async function checkBridge(host) {
  const lib = path.resolve(host, 'node_modules/@deepseek-ai/dsh-subprocess-local/lib');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sugar-process-check-'));
  const token = randomUUID();
  let server;
  try {
    fs.writeFileSync(path.join(dir, 'project-runner.cjs'), generate(lib));
    fs.copyFileSync(path.join(guest, 'plugin-process-wire.cjs'), path.join(dir, 'plugin-process-wire.cjs'));
    // Relocate guest paths only. Keep both real launch functions and the entire transport.
    function load(file, original) {
      const body = fs.readFileSync(path.join(guest, file), 'utf8');
      assert.ok(body.includes(original), file);
      fs.writeFileSync(path.join(dir, file), body.replace(original, () => JSON.stringify(lib)));
      return require(path.join(dir, file));
    }
    const project = load('project-process.cjs', "'/opt/dsh/node_modules/@deepseek-ai/dsh-subprocess-local/lib'");
    const worker = load('project-process-worker.cjs', "path.join(__dirname, 'node_modules/@deepseek-ai/dsh-subprocess-local/lib')");
    server = http.createServer((req, res) => {
      if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end();
      worker.handle(req, res, req.url).catch(error => res.writeHead(500).end(JSON.stringify({error:{message:error.message}})));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const child = project.spawn({url:'http://127.0.0.1:' + server.address().port, token}, {
      argv: [process.execPath, '-e', 'process.stdout.write("ready");process.stderr.write("done");'],
      cwd: process.platform === 'win32' ? '/' : dir,
      stdio: {stdin:'ignore', stdout:'pipe', stderr:'pipe'}, graceMs: 2000
    });
    const [out, err, status] = await Promise.all([text(child.stdout), text(child.stderr), child.done]);
    await child.waitForExit();
    assert.equal(status.exitCode, 0);
    assert.equal(out, 'ready');
    assert.equal(err, 'done');
    assert.equal(worker.hasActive(), false);
  } finally {
    server?.close();
    server?.closeAllConnections();
    fs.rmSync(dir, {recursive:true, force:true, maxRetries:3});
  }
}

async function main() {
  checkImports();
  await checkPackageHome();
  console.log('Project runner imports and sandbox package home checks OK');
  if (process.argv[2]) {
    await checkBridge(process.argv[2]);
    console.log('Real DSH project process bridge OK (stdout, stderr, exit)');
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
