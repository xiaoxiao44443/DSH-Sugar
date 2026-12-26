const assert = require('node:assert/strict');

module.exports = async page => {
  const url = 'https://example.com/';
  await page.route('**/*', route => route.request().url() === url ? route.continue() : route.abort());
  const response = await page.goto(url, { waitUntil: 'load', timeout: 12000 });
  assert.equal(response.status(), 200);
  assert.equal(await page.title(), 'Example Domain');
  const body = await page.locator('body').innerText({ timeout: 5000 });
  assert.match(body, /documentation\s+examples/i);
  const png = await page.screenshot({timeout: 5000});
  assert.equal(png.readUInt32BE(16), 960);
  assert.equal(png.readUInt32BE(20), 640);
  console.log('PASS public HTTPS status, title, body text and viewport screenshot', response.status());
};
