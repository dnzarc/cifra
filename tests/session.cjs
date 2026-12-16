const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
test('session ownership, fixed deadline and disconnect', () => {
  let now = 0, listen, disconnected = false, receive;
  const runtime = {
    onMessage:{addListener:f=>listen=f},
    getURL:file=>'chrome-extension://fixture/'+file,
    connectNative:()=>({
      onDisconnect:{addListener(){}}, onMessage:{addListener:f=>receive=f},
      disconnect(){ disconnected=true; },
      postMessage(){ receive([]); }
    })
  };
  vm.runInNewContext(fs.readFileSync('extension/session.js','utf8'), {
    chrome:{runtime}, Date:{now:()=>now},setTimeout(){},clearTimeout(){}
  });
  const call=(type,documentId='first',file='popup.html')=>{
    let result;
    listen({type,origin:'https://login.test'}, {documentId,url:runtime.getURL(file)}, r=>result=r);
    return result;
  };
  assert.equal(call('open','x','other.html'),undefined);
  assert.equal(call('open').until,300000);
  now=299999;
  assert.equal(call('lookup','second').until,300000);
  assert.ok(call('pick').error);
  now=300000;
  assert.ok(call('pick','second').error);
  assert.ok(disconnected);
  assert.equal(call('status').until,0);
});

test('keep-alive heartbeat runs every 20s, never extends until, and clears on lock/disconnect/expiry', () => {
  let now = 1000, listen, nextId = 1, platformCalls = 0, onDisconnect;
  const timers = new Map();
  let receive;
  const runtime = {
    lastError: null,
    onMessage: { addListener: f => listen = f },
    getURL: file => 'chrome-extension://fixture/' + file,
    getPlatformInfo: cb => { platformCalls++; cb?.({}); },
    connectNative: () => ({
      onDisconnect: { addListener: f => onDisconnect = f },
      onMessage: { addListener: f => receive = f },
      disconnect() {},
      postMessage() { receive([]); }
    })
  };
  vm.runInNewContext(fs.readFileSync('extension/session.js', 'utf8'), {
    chrome: { runtime },
    Date: { now: () => now },
    setTimeout: (fn, ms) => { const id = nextId++; timers.set(id, { id, fn, ms }); return id; },
    clearTimeout: id => { timers.delete(id); }
  });
  const call = (type, documentId = 'first') => {
    let result;
    listen({ type, origin: 'https://login.test' }, { documentId, url: runtime.getURL('popup.html') }, r => result = r);
    return result;
  };
  const opened = call('open');
  assert.equal(opened.until, 301000);
  const findHeartbeat = () => [...timers.values()].find(t => t.ms === 20000);
  const hb1 = findHeartbeat();
  assert.ok(hb1);

  now = 21000;
  timers.delete(hb1.id);
  hb1.fn();
  assert.equal(platformCalls, 1);
  assert.equal(call('lookup').until, 301000);
  assert.ok(findHeartbeat());

  call('lock');
  assert.equal(timers.size, 0);

  // Reopen and test port disconnect with host not found
  runtime.connectNative = () => ({
    onDisconnect: { addListener: f => onDisconnect = f },
    onMessage: { addListener: f => receive = f },
    disconnect() {},
    postMessage() {}
  });
  let openReply;
  listen({ type: 'open', origin: 'https://login.test' }, { documentId: 'first', url: runtime.getURL('popup.html') }, r => openReply = r);
  assert.ok(findHeartbeat());
  runtime.lastError = { message: 'Specified native messaging host not found.' };
  onDisconnect();
  assert.equal(openReply.error, 'host_not_found');
  assert.equal(timers.size, 0);
});

test('structured host error frame forwards code and locks session', () => {
  let listen, disconnected = false, receive;
  const runtime = {
    onMessage: { addListener: f => listen = f },
    getURL: file => 'chrome-extension://fixture/' + file,
    connectNative: () => ({
      onDisconnect: { addListener() {} },
      onMessage: { addListener: f => receive = f },
      disconnect() { disconnected = true; },
      postMessage() { receive({ error: 'bad_password' }); }
    })
  };
  vm.runInNewContext(fs.readFileSync('extension/session.js', 'utf8'), {
    chrome: { runtime }, Date: { now: () => 0 }, setTimeout() {}, clearTimeout() {}
  });
  let result;
  listen({ type: 'open', origin: 'https://login.test' }, { documentId: 'first', url: runtime.getURL('popup.html') }, r => result = r);
  assert.equal(result.error, 'bad_password');
  assert.ok(disconnected);
  let status;
  listen({ type: 'status' }, { documentId: 'first', url: runtime.getURL('popup.html') }, r => status = r);
  assert.equal(status.until, 0);
});
