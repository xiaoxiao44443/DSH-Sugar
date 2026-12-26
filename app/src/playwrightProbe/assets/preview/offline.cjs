const assert = require('node:assert/strict');

module.exports = async page => {
  page.setDefaultTimeout(6000);
  for (const url of ['https://preview.invalid/scene.html', 'https://outside.invalid/']) {
    await page.goto(url);
    assert.equal((await page.locator('body').innerText()).trim(), 'Offline');
  }
  console.log('PASS new session has no previous files, other origin blocked');
};
