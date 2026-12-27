'use strict';
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const project = { id: 'preview-test', root: '/workspace/preview-test', title: 'Preview' };
const url = process.env.PROBE_URL;
const key = process.env.PROBE_KEY;
delete process.env.PROBE_KEY;
delete process.env.PROBE_URL;

// Simulate only the DSH session. Use the real project lease, CLI and preview process.
async function management(body, signal) {
  const response = await fetch(url, { method: 'POST', signal, redirect: 'error',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  const envelope = await response.json();
  if (!envelope.ok) throw Error(envelope.error?.message || 'Preview test setup failed');
  return envelope.result;
}

async function test() {
  await management({ op: 'registry', items: [project] });
  const sessions = require('./adb-cli-sessions.cjs').create(management, (_, record, device) => {
    if (record !== project || device) throw Error('Unexpected device request');
  });
  await sessions.start();
  const lease = sessions.issue({ agent: { id: 'test' } }, project);
  if (!lease) throw Error('Missing test lease');
  try {
    const options = { env: { ...process.env, ...lease.env }, timeout: 28000 };
    const command = '/usr/bin/sugar-playwright';
    const start = Date.now();
    const result = await run(command, ['test.cjs', 'scene.html', 'motion.js'], options);
    process.stdout.write(result.stdout);
    console.log('End-to-end CLI time', Date.now() - start, 'ms');
    const storage = mode => run(command, ['--online', 'storage.cjs', 'scene.html', 'motion.js'],
      { ...options, env: { ...options.env, PROBE_STORAGE: mode } });
    process.stdout.write((await storage('write')).stdout);
    process.stdout.write((await storage('verify')).stdout);
    const failure = await storage('error').then(() => null, error => error);
    if (!failure?.stderr.includes('Intentional preview failure')) throw failure || Error('Missing failure');
    process.stdout.write((await storage('verify')).stdout);
    const abort = await storage('abort').then(() => null, error => error);
    if (abort?.code !== 47) throw abort || Error('Missing abort');
    process.stdout.write((await storage('verify')).stdout);
    console.log('PASS cookies, localStorage, IndexedDB and Cache Storage cleared after success, error and exit');
    if (process.env.PROBE_PUBLIC_SITE === 'true') {
      process.stdout.write((await run(command, ['--online', 'public.cjs'], options)).stdout);
    }
    process.stdout.write((await run(command, ['offline.cjs'], options)).stdout);
  } finally { lease.revoke(); }
}
test().catch(error => { console.error(error.message); process.exitCode = 1; });
