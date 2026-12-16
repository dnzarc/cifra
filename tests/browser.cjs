const fs = require('node:fs'), path = require('node:path'), {spawn} = require('node:child_process');
const {once} = require('node:events'), assert = require('node:assert/strict');
const random = () => require('node:crypto').randomBytes(24).toString('hex');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve('target/browsers');
const {chromium} = require('../target/browser-test/node_modules/playwright');
delete process.env.CIFRA_PASSWORD;
delete process.env.CIFRA_VAULT;
const native = process.argv.includes('--native');
const withTimeout=(promise,ms,label)=>{
  let id;
  return Promise.race([
    promise,
    new Promise((_,reject)=>{id=setTimeout(()=>reject(new Error(`Timed out after ${ms}ms at: ${label}`)),ms);})
  ]).finally(()=>clearTimeout(id));
};
async function run(){
  let step='spawn fixture';
  const key=random(), value=random();
  const fixture=spawn('target/debug/examples/fixture.exe',[],{windowsHide:true,env:{...process.env,CIFRA_TEST_KEY:key,CIFRA_TEST_VALUE:value}});
  let ctx, host;
  const ext=fs.mkdtempSync(path.resolve('target/ext-'));
  try {
    const vault=(await withTimeout(once(fixture.stdout,'data'),15000,'fixture stdout'))[0].toString().trim();
    assert.ok(path.isAbsolute(vault));
    fs.cpSync('extension',ext,{recursive:true});
    const manifest=JSON.parse(fs.readFileSync(path.join(ext,'manifest.json')));
    manifest.background={service_worker:'worker.js'};
    manifest.host_permissions=['https://login.test/*'];
    fs.writeFileSync(path.join(ext,'manifest.json'),JSON.stringify(manifest));
    fs.writeFileSync(path.join(ext,'worker.js'),"importScripts('session.js');");
    step='launch chromium';
    ctx=await withTimeout(chromium.launchPersistentContext('',{channel:'chromium',env:{...process.env,CIFRA_VAULT:vault},headless:true,args:['--disable-extensions-except='+ext,'--load-extension='+ext]}),20000,step);
    step='wait for serviceworker';
    const worker=ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:10000});
    step='open pages';
    const popup=await ctx.newPage(), page=await ctx.newPage();
    popup.setDefaultTimeout(15000);
    page.setDefaultTimeout(15000);
    await page.route('https://login.test/**',route=>route.fulfill({contentType:'text/html',body:'<form method="post"><input name="user"><input type="password"></form>'}));
    await page.goto('https://login.test/');
    await page.bringToFront();
    const preview=JSON.parse(fs.readFileSync('target/host-preview.json'));
    assert.deepEqual(preview.allowed_origins,[worker.url().replace('worker.js','')]);
    assert.equal(preview.path,path.resolve('target/debug/cifra-host.exe'));
    console.log('Chromium ID matches generated host manifest');
    if(native){
      step='native connectNative';
      const connected=await withTimeout(worker.evaluate(()=>new Promise(resolve=>{
        const port=chrome.runtime.connectNative('dev.cifra.host');
        port.onDisconnect.addListener(()=>resolve(chrome.runtime.lastError?.message || 'Disconnected'));
        port.onMessage.addListener(()=>{port.disconnect();resolve('ok')});
        port.postMessage({origin:'https://login.test', password:''});
      })),15000,step);
      if(connected!=='ok' && !connected.includes('exited')) throw Error(connected);
    } else {
      step='exposeFunction sendFrame';
      await withTimeout(popup.exposeFunction('sendFrame',async msg=>{
        if(msg===null){host?.stdin.end();return;}
        if(typeof msg==='object' && 'password' in msg){
          host=spawn('target/debug/cifra-host.exe',[],{windowsHide:true,env:{...process.env,CIFRA_VAULT:vault}});
        }
        if(!host || host.killed || host.exitCode!==null) return null;
        const body=Buffer.from(JSON.stringify(msg)), header=Buffer.alloc(4);
        header.writeUInt32LE(body.length);
        host.stdin.write(Buffer.concat([header,body]));
        let bytes=Buffer.alloc(0);
        while(bytes.length<4 || bytes.length<4+bytes.readUInt32LE()){
          const chunk=await withTimeout(new Promise((resolve,reject)=>{
            const stream=host.stdout;
            function done(data){cleanup();resolve(data);}
            function onErr(err){cleanup();reject(err);}
            function cleanup(){
              stream.off('data',done);stream.off('end',done);stream.off('close',done);
              host.off('error',onErr);
            }
            stream.once('data',done);stream.once('end',done);stream.once('close',done);
            host.once('error',onErr);
          }),15000,`host stdout (${step})`);
          if(!chunk)return null;
          bytes=Buffer.concat([bytes,chunk]);
        }
        const len=bytes.readUInt32LE();
        return JSON.parse(bytes.subarray(4,4+len).toString());
      }),15000,step);
      step='worker.evaluate connectNative shim';
      await withTimeout(worker.evaluate(()=>{
        chrome.runtime.connectNative=()=>{
          let receive,close;
          const forward=frame=>chrome.runtime.sendMessage({testFrame:frame});
          return {onMessage:{addListener:f=>receive=f},onDisconnect:{addListener:f=>close=f},
            disconnect:()=>forward(null).catch(()=>{}),
            postMessage:async msg=>{
              const result=await forward(msg);
              result===null?close():receive(result);
            }};
        };
      }),15000,step);
      step='popup.addInitScript';
      await withTimeout(popup.addInitScript(()=>{
        chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
          if (!Object.hasOwn(msg,'testFrame')) return;
          window.sendFrame(msg.testFrame).then(data=>respond(data ?? null));
          return true;
        });
        chrome.runtime.connectNative=name=>{
          if(name!=='dev.cifra.host')throw Error();
          let receive,close;
          return {onMessage:{addListener:f=>receive=f},onDisconnect:{addListener:f=>close=f},
            disconnect:()=>window.sendFrame(null),
            postMessage:async msg=>{const result=await window.sendFrame(msg);result===null?close():receive(result)}};
        };
      }),15000,step);
    }
    const open=async password=>{
      await popup.goto(worker.url().replace('worker.js','popup.html'));
      await popup.locator('input[type=password]').fill(password);
      await popup.locator('form button:not([type="button"])').click();
    };
    step='wrong key rejected';
    await open(random());
    await popup.getByText(/Check the host/).waitFor();
    console.log('Wrong key rejected');
    step='exact account and fill';
    await open(key);
    await popup.locator('#choices button').waitFor();
    assert.equal(await popup.locator('#choices button').count(),1);
    await popup.locator('#choices button').click();
    await popup.getByText(/Filled\./).waitFor();
    assert.ok(await page.locator('input[type=password]').inputValue()===value);
    assert.equal(await page.locator('input[name=user]').inputValue(),'tester');
    console.log('Exact account and fill passed');
    step='navigation rejected';
    await open(key);
    await popup.locator('#choices button').waitFor();
    await page.reload();
    await popup.locator('#choices button').click();
    await popup.getByText(/Page changed|No supported/).waitFor();
    assert.ok(!(await page.locator('input[type=password]').inputValue()));
    console.log('Navigation rejected');
    step='session reuse and change form';
    await popup.reload();
    await popup.fill('input[type=password]',key);
    await popup.check('#keep');
    await popup.click('form button');
    await popup.locator('#choices button').waitFor();
    await popup.reload();
    await popup.locator('#choices button').click();
    await popup.getByText(/Filled\./).waitFor();
    assert.ok(await page.locator('input[type=password]').inputValue()===value);
    await page.setContent('<form method="post"><input type="password" autocomplete="current-password"><input type="password" autocomplete="new-password"><input type="password" autocomplete="new-password"></form>');
    await popup.reload();
    await popup.getByText(/Fill change form/).click();
    await popup.getByText(/Change form filled/).waitFor();
    assert.ok(await page.locator('input').first().inputValue()===value);
    assert.ok(await page.evaluate(()=>{
      const [a,b,c]=document.querySelectorAll("input");
      return b.value.length===24 && b.value===c.value && a.value!==b.value;
    }));
    assert.equal(page.url(),'https://login.test/');
    await popup.locator('#cancel-change').click();
    await popup.getByText(/Canceled/).waitFor();
    assert.ok(await page.evaluate(()=>[...document.querySelectorAll("input")].every(el=>!el.value)));
    await popup.reload();
    await popup.getByText(/Fill change form/).click();
    await popup.getByText(/Change form filled/).waitFor();
    await popup.locator('#submit-change').click();
    await popup.getByText(/Submitted\./).waitFor();
    console.log('Prepared change filled, canceled and explicitly submitted');
    step='manual lock';
    await page.reload();
    await popup.click('#lock');
    await popup.getByText('Locked.').waitFor();
    await popup.reload();
    await popup.locator('input[type=password]').waitFor();
    console.log('Session reuse and manual lock passed');
    step='expiration';
    await popup.clock.install();
    await open(key);
    await popup.locator('#choices button').waitFor();
    await popup.clock.fastForward(61000);
    await popup.getByText(/Selection expired/).waitFor();
    assert.equal(await popup.locator('#choices button').count(),0);
    console.log('Expiration passed');
  }finally{
    try{host?.stdin.end();host?.kill();}catch{}
    try{fixture.stdin.end();fixture.kill();}catch{}
    try{if(ctx)await withTimeout(ctx.close(),10000,'ctx.close');}catch{}
    fs.rmSync(ext,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e.name,e.message.split('\n')[0].replace(/[a-f0-9]{48}/g,'[redacted]'),e.stack.split('\n').find(l=>l.includes('browser.cjs:')));process.exitCode=1});
