const assert = require('node:assert/strict');

module.exports = async page => {
  page.setDefaultTimeout(5000);
  const mode = process.env.PROBE_STORAGE;
  const origin = 'https://preview.invalid';
  const errors = [];
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto(origin + '/scene.html');
  assert.equal(await page.evaluate(async () => (await fetch('/favicon.ico')).status), 204);
  const state = () => page.evaluate(async () => ({
    cookie: document.cookie.includes('sugarprobe=yes'),
    local: localStorage.getItem('sugarprobe') === 'yes',
    indexed: (await indexedDB.databases()).some(db => db.name === 'sugarprobe'),
    cached: Boolean(await caches.match('/cached'))
  }));
  assert.deepEqual(await state(), {cookie:false, local:false, indexed:false, cached:false});
  if (mode !== 'verify') {
    await page.evaluate(async () => {
      document.cookie = 'sugarprobe=yes; Max-Age=3600; Secure; SameSite=Strict';
      localStorage.setItem('sugarprobe', 'yes');
      const request = indexedDB.open('sugarprobe', 1);
      await new Promise((resolve, reject) => {
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
      const cache = await caches.open('sugarprobe');
      await cache.put('/cached', new Response('yes'));
    });
    await page.reload();
    assert.deepEqual(await state(), {cookie:true, local:true, indexed:true, cached:true});
  }
  assert.deepEqual(errors, []);
  if (mode === 'error') throw Error('Intentional preview failure');
  if (mode === 'abort') process.exit(47);
  console.log('PASS storage', mode, 'and local favicon');
};
