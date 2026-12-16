const path = require('node:path');
const {pathToFileURL} = require('node:url');
const assert = require('node:assert/strict');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve('target/browsers');
const {chromium} = require('../target/browser-test/node_modules/playwright');
(async () => {
  const browser = await chromium.launch({channel:'chromium'});
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(6000);
    await p.goto(pathToFileURL(path.resolve('crates/app/ui/index.html')).href);
    await p.fill('#master-password','demo');
    await p.click('#unlock-btn');
    await p.locator('.item').first().click();
    const reveal = async () => {
      await p.click('#btn-reveal');
      await p.waitForSelector('#detail-password:not(.masked)');
      return p.textContent('#detail-password');
    };
    const original = await reveal();
    await p.click('#btn-generate');
    await p.click('#btn-save-generated');
    await p.click('#history summary');
    await p.click('#btn-restore');
    await p.click('#btn-restore');
    await p.waitForSelector('#history:not([open])');
    assert.ok(await reveal() === original);
    console.log('History restore passed');
    await p.click('#prepare-change');
    await p.waitForSelector('#pending-actions');
    await p.click('#discard-change');
    await p.click('#discard-change');
    await p.waitForSelector('#prepare-controls');
    assert.ok(await reveal()===original);
    await p.click('#prepare-change');
    await p.click('#confirm-change');
    await p.click('#confirm-change');
    await p.waitForSelector('#prepare-controls');
    assert.ok(await reveal()!==original);
    console.log('Prepare, discard and confirm passed');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e.message.slice(0,280));process.exitCode=1});
