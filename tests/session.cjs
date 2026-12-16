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
