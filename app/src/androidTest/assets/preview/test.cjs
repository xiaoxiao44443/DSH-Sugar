const assert = require('node:assert/strict');
const fs = require('node:fs');
module.exports = async page => {
    console.log('Runtime', process.platform, process.arch, process.version,
      'Playwright', require('/opt/sugar/node_modules/playwright-core/package.json').version);
    console.log('Connected', page.context().browser().version());
    page.setDefaultTimeout(6000);
    const messages = [];
    page.on('console', message => messages.push(message.text()));
    await page.goto('https://preview.invalid/scene.html');
    console.log('Viewport', await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio,
      document.visibilityState, document.hasFocus()]));
    await page.waitForFunction(() => typeof drawFrame === 'function');
    const start = Date.now();
    await page.screenshot({ path: 'before.png' });
    const button = page.getByRole('button', { name: 'Switch scene' });
    const clip = await button.screenshot();
    assert.ok(clip.readUInt32BE(16) < 300 && clip.readUInt32BE(20) < 100);
    await button.click();
    await page.getByText('Evening', { exact: true }).waitFor();
    await page.waitForFunction(() => ctx.getImageData(104, 20, 1, 1).data[3] === 255);
    console.log('Relative script, animation frame & canvas OK');
    assert.ok(messages.includes('scene changed'));
    console.log('Click, locator, JavaScript and console OK');
    await page.screenshot({ path: 'after.png' });
    assert.notDeepEqual(fs.readFileSync('before.png'), fs.readFileSync('after.png'));
    console.log('PASS page and locator screenshots, including interaction, in', Date.now() - start, 'ms');
};
