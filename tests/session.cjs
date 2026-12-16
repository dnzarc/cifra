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

test('inline-pick requires armed origin/documentId and save forwards to host', () => {
  let listen, receive, posted = [];
  const runtime = {
    onMessage: { addListener: f => listen = f },
    getURL: file => 'chrome-extension://fixture/' + file,
    connectNative: () => ({
      onDisconnect: { addListener() {} },
      onMessage: { addListener: f => receive = f },
      disconnect() {},
      postMessage(msg) {
        posted.push(msg);
        if (msg && msg.save) receive({ saved: 'created' });
        else if (typeof msg === 'number') receive(['alice', 'pw']);
        else receive([]);
      }
    })
  };
  vm.runInNewContext(fs.readFileSync('extension/session.js', 'utf8'), {
    chrome: { runtime }, URL, Date: { now: () => 1000 }, setTimeout() {}, clearTimeout() {}
  });
  const callPopup = (msg, documentId = 'pop1') => {
    let result;
    listen(msg, { documentId, url: runtime.getURL('popup.html') }, r => result = r);
    return result;
  };
  const callTab = (msg, documentId = 'tab-doc', url = 'https://login.test/signin') => {
    let result;
    listen(msg, { documentId, url, tab: { id: 1 } }, r => result = r);
    return result;
  };

  assert.equal(callPopup({ type: 'open', origin: 'https://login.test', password: 'pw' }).until, 301000);
  // Unarmed inline-pick is rejected
  assert.equal(callTab({ type: 'inline-pick', index: 0, origin: 'https://login.test' }).error, true);

  // Arm inline for tab-doc + https://login.test
  assert.equal(callPopup({ type: 'inline', origin: 'https://login.test', documentId: 'tab-doc' }).until, 301000);
  // Wrong origin or wrong documentId is rejected
  assert.equal(callTab({ type: 'inline-pick', index: 0, origin: 'https://other.test' }).error, true);
  assert.equal(callTab({ type: 'inline-pick', index: 0, origin: 'https://login.test' }, 'other-doc').error, true);

  // Valid inline-pick succeeds and consumes the armed state
  const picked = callTab({ type: 'inline-pick', index: 0, origin: 'https://login.test' });
  assert.deepEqual(picked.data, ['alice', 'pw']);
  assert.equal(callTab({ type: 'inline-pick', index: 0, origin: 'https://login.test' }).error, true);

  // Save forwards payload to host
  const saved = callPopup({ type: 'save', save: { title: 'Login', username: 'alice', password: 'new' } });
  assert.deepEqual(structuredClone(saved.data), { saved: 'created' });
  assert.deepEqual(structuredClone(posted.at(-1)), { save: { title: 'Login', username: 'alice', password: 'new' } });
});

test('hello open forwards hello flag and handles hello_unavailable / hello_failed', () => {
  let listen, receive, disconnected = false;
  const posted = [];
  let nextReply = [];
  const runtime = {
    onMessage: { addListener: f => listen = f },
    getURL: file => 'chrome-extension://fixture/' + file,
    connectNative: () => ({
      onDisconnect: { addListener() {} },
      onMessage: { addListener: f => receive = f },
      disconnect() { disconnected = true; },
      postMessage(msg) {
        posted.push(msg);
        receive(nextReply);
      }
    })
  };
  vm.runInNewContext(fs.readFileSync('extension/session.js', 'utf8'), {
    chrome: { runtime }, Date: { now: () => 1000 }, setTimeout() {}, clearTimeout() {}
  });
  const callPopup = msg => {
    let result;
    listen(msg, { documentId: 'pop1', url: runtime.getURL('popup.html') }, r => result = r);
    return result;
  };

  nextReply = [['Example', 'alice']];
  const ok = callPopup({ type: 'open', origin: 'https://login.test', hello: true });
  assert.equal(ok.until, 301000);
  assert.deepEqual(structuredClone(posted.at(-1)), { origin: 'https://login.test', hello: true, keep: true });

  for (const code of ['hello_unavailable', 'hello_failed']) {
    disconnected = false;
    nextReply = { error: code };
    const err = callPopup({ type: 'open', origin: 'https://login.test', hello: true });
    assert.equal(err.error, code);
    assert.ok(disconnected);
    assert.equal(callPopup({ type: 'status' }).until, 0);
  }
});
