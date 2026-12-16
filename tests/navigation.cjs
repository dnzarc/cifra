const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve("target/browsers");
const {chromium} = require("../target/browser-test/node_modules/playwright");

async function run() {
  delete process.env.CIFRA_PASSWORD;
  delete process.env.CIFRA_VAULT;
  const ext = fs.mkdtempSync(path.resolve("target/nav-"));
  let context;
  try {
    fs.cpSync("extension",ext,{recursive:true});
    const manifest = JSON.parse(fs.readFileSync(path.join(ext,"manifest.json")));
    manifest.host_permissions = ["https://*.example.test/*","https://github.com/*"];
    fs.writeFileSync(path.join(ext,"manifest.json"),JSON.stringify(manifest));
    context = await chromium.launchPersistentContext("",{channel:"chromium",headless:true,
      args:["--host-resolver-rules=MAP * ~NOTFOUND","--no-proxy-server","--disable-extensions-except="+ext,"--load-extension="+ext]});
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker",{timeout:30000});
    const popup = await context.newPage(), page = await context.newPage();
    popup.setDefaultTimeout(30000);
    let body;
    await context.route(/^https?:/,route=>route.fulfill({contentType:"text/html; charset=utf-8",body:"<!doctype html><meta charset=utf-8>"+body}));
    async function check(host, html, expected) {
      body = html;
      await page.goto("https://"+host+"/home?ignored=1");
      await page.bringToFront();
      await popup.goto(worker.url().replace("session.js","popup.html"));
      await popup.locator("#settings").waitFor();
      if (host === "github.com") {
        await popup.waitForSelector("form:not([hidden])");
        await popup.locator("body").screenshot({path:"target/popup.png"});
      }
      assert.ok((await popup.textContent("#destination")).startsWith(expected));
      await worker.evaluate(()=>{
        globalThis.created = new Promise(resolve => {
          const handler = tab => {
            chrome.tabs.onCreated.removeListener(handler);
            resolve(tab.pendingUrl || tab.url);
          };
          chrome.tabs.onCreated.addListener(handler);
        });
      });
      const opened = context.waitForEvent("page",{timeout:30000});
      await popup.locator("#settings").evaluate(el=>el.click());
      const tab = await opened;
      // The provider may redirect to sign-in. Assert the browser's initial target.
      assert.equal(await worker.evaluate(()=>globalThis.created),expected);
      console.log("Passed",expected); await tab.close();
    }
    await check("github.com","", "https://github.com/settings/security");
    await check("example.test",'<a href="/security">Account security</a><a href="/hesap/sifre">Şifremi değiştir</a>',"https://example.test/hesap/sifre");
    await check("example.test",'<a href="/account/security">Hesap güvenliği</a>',"https://example.test/account/security");
    await check("github.com.example.test",[
      '<a href="https://other.example.test/password">Change password</a>',
      '<a href="/reset-password">Change password</a>',
      '<a href="/password?redirect=external">Change password</a>',
      '<a hidden href="/account/password">Change password</a>'
    ].join(""),"https://github.com.example.test/.well-known/change-password");
    console.log("Navigation passed: known route, Turkish password and security links, unsafe-link fallback");
  } finally {
    await context?.close();
    fs.rmSync(ext,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
